/**
 * Module: budget - B10, limits and notices
 * Purpose: Personal spending limits, the notices of one person and hiding a
 *          notice for the current month (FA-019, FA-020, FA-021), plus the
 *          notices about consents that run out (FA-022).
 *
 *   - Household limits are the existing monthly plan. Whether a category is
 *     over is decided by computePlanProgress() with the filter of the person
 *     in the area "household" - whatever the plan shows at the moment
 *     ("my budget" or the household). With a shared budget everyone sees the
 *     same; with separate budgets the shared bookings of all count plus the
 *     person's own private ones, never the private bookings of others: theirs run under
 *     `__private__`, a bucket without a plan (NFA-011). A notice only exists
 *     when `over === true`, i.e. in the current month of the household's time
 *     zone, one per category.
 *   - Personal limits exist only with separate budgets. Their state is the sum
 *     of the expenses of the current month on the person's own PRIVATE linked
 *     accounts (`owner_id` of the connection and of the booking), so the
 *     person's bookings on shared accounts do not count. Only the person
 *     sees them.
 *   - Notices are computed when read and never stored. Hiding one stores
 *     (person, kind, category, month) in `budget_limit_dismissals`; rows of
 *     earlier months are deleted on every write. A hidden notice stays hidden
 *     for that person in that month only; in the next month the check starts
 *     again, and other people keep seeing their own notice.
 *   - Consent notices: every own connection whose consent ends within 7 days,
 *     has ended or was revoked (the state of GET /bank/connections). They
 *     cannot be hidden - they go once the consent is renewed.
 *
 * All amounts are euros rounded to cents. Nothing here returns another
 * person's limits or the category of another person's private booking.
 *
 * Dependencies: ./budget-plan-progress.ts, ./bank/connections.ts,
 * authorize/index.ts, db/tx.ts, utils/timezone.js. Erasable TS syntax only.
 */

import { withTx } from '../db/tx.ts';
import type { TxDatabase } from '../db/tx.ts';
import {
  BUDGET_MASKED_CATEGORY, bankAccountIsPrivate, budgetDetailsHiddenWhere, budgetScopeWhere, resolveBudgetMode, visibleWhere,
} from '../authorize/index.ts';
import { todayKey } from '../utils/timezone.js';
import { computePlanProgress } from './budget-plan-progress.ts';
import { listConnections } from './bank/connections.ts';
import type { ConnectionsDb } from './bank/connections.ts';

type Statement = {
  all: (...args: unknown[]) => unknown[];
  get: (...args: unknown[]) => unknown;
  run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
};
export type LimitsDb = TxDatabase & { prepare: (sql: string) => Statement };

export type NoticeKind = 'household' | 'personal';
const KINDS: ReadonlySet<unknown> = new Set(['household', 'personal']);
/** Upper bound of a limit; far above any monthly budget, keeps REAL exact to the cent. */
const AMOUNT_MAX = 1_000_000_000;

type Options = { now?: Date };

type LimitReason =
  | 'budget_limit_personal_mode_required' | 'budget_limit_category_invalid' | 'budget_limit_amount_invalid'
  | 'budget_limit_not_found' | 'budget_notice_kind_invalid' | 'budget_notice_category_invalid';

/** Why a step was refused; the route answers with the status, `reason` and `params.field`. */
export class BudgetLimitError extends Error {
  status = 400;
  reason = '';
  field: string | null = null;
  constructor(status: 400 | 404 | 409, why: LimitReason, field: string | null = null) {
    super('The budget limit step was refused.');
    this.name = 'BudgetLimitError';
    this.status = status;
    this.reason = why;
    this.field = field;
  }
}

/** One notice about a limit that is exceeded in the current month. */
export type LimitNotice = {
  kind: NoticeKind;
  category: string;
  month: string;
  /** The limit (planned amount or personal limit). */
  limit: number;
  /** The state from the person's point of view. */
  spent: number;
  /** spent - limit, always > 0. */
  over_by: number;
};

/** A consent of an own connection that ends soon, ended or was revoked (FA-022). */
export type ConsentNotice = {
  kind: 'consent';
  connection_id: number;
  institution: string;
  state: 'expiring' | 'expired' | 'revoked';
  /** Last day of the consent in the household's time zone (YYYY-MM-DD). */
  valid_until_date: string;
  accounts: { id: number; name: string }[];
};

export type PersonalLimitView = {
  category: string;
  amount: number;
  spent: number;
  remaining: number;
  ratio: number;
  over: boolean;
  dismissed: boolean;
};

function cents(value: unknown): number {
  return Math.round(Number(value || 0) * 100) / 100;
}

/** The current month (YYYY-MM) in the household's time zone. */
export function currentMonthKey(db: LimitsDb, now: Date = new Date()): string {
  return todayKey(db, now).slice(0, 7);
}

function isPersonalMode(db: LimitsDb): boolean {
  return resolveBudgetMode(db) === 'personal';
}

function requirePersonalMode(db: LimitsDb): void {
  if (!isPersonalMode(db)) throw new BudgetLimitError(409, 'budget_limit_personal_mode_required');
}

function isExpenseCategory(db: LimitsDb, key: unknown): key is string {
  return typeof key === 'string' && key !== ''
    && Boolean(db.prepare("SELECT 1 FROM budget_categories WHERE key = ? AND type = 'expense'").get(key));
}

/** The categories (of one kind) the person hid in the month. */
function dismissedIn(db: LimitsDb, userId: number, kind: NoticeKind, month: string): Set<string> {
  const rows = db.prepare(
    'SELECT category FROM budget_limit_dismissals WHERE user_id = ? AND kind = ? AND month = ?',
  ).all(userId, kind, month) as { category: string }[];
  return new Set(rows.map((r) => r.category));
}

/**
 * The filter of the person in the area "household" (budgetFilter() with
 * `scope=household`) and the category expression of budgetCategoryExpr(),
 * built for a person instead of a request. Shared budget: everything counts.
 */
function householdView(db: LimitsDb, userId: number) {
  const mode = resolveBudgetMode(db);
  if (mode !== 'personal') {
    return { filter: { clause: '', params: [] }, categoryExpr: { expr: 'category', params: [] } };
  }
  const alias = 'budget_entries';
  return {
    filter: {
      clause: ` AND ${visibleWhere('budget', alias, '?', { mode })} AND ${budgetScopeWhere('household', alias, '?')}`,
      params: [userId],
    },
    categoryExpr: {
      expr: `CASE WHEN ${budgetDetailsHiddenWhere(alias, '?', { mode })} THEN '${BUDGET_MASKED_CATEGORY}' ELSE ${alias}.category END`,
      params: [userId],
    },
  };
}

/** FA-019: the exceeded household limits of the person in the month, hidden ones included. */
function householdOverruns(db: LimitsDb, userId: number, month: string): LimitNotice[] {
  const progress = computePlanProgress(db, month, householdView(db, userId), { currentMonth: month });
  return progress.plans
    .filter((p) => p.over === true)
    .map((p) => ({
      kind: 'household' as const, category: p.category, month, limit: p.planned, spent: p.actual, over_by: cents(p.actual - p.planned),
    }));
}

/**
 * FA-020: the expenses of the month on the person's own private linked
 * accounts, per category. Only the own bookings: after a switch from shared
 * to private, matched bookings of others may still sit on the account.
 */
function privateSpending(db: LimitsDb, userId: number, month: string): Map<string, number> {
  const linked = db.prepare(`
    SELECT ba.budget_account_id, ba.visibility
      FROM budget_bank_accounts ba
      JOIN budget_bank_connections c ON c.id = ba.connection_id
     WHERE c.owner_id = ?
  `).all(userId) as { budget_account_id: number; visibility: string }[];
  const spendOn = db.prepare(`
    SELECT category, SUM(-amount) AS spent
      FROM budget_entries
     WHERE account_id = ? AND owner_id = ?
       AND amount < 0 AND date BETWEEN ? AND ? AND is_pending = 0 AND transfer_entry_id IS NULL
     GROUP BY category
  `);
  const total = new Map<string, number>();
  for (const account of linked) {
    if (!bankAccountIsPrivate(account.visibility)) continue;
    const rows = spendOn.all(account.budget_account_id, userId, `${month}-01`, `${month}-31`) as { category: string; spent: number | null }[];
    for (const r of rows) total.set(r.category, cents((total.get(r.category) ?? 0) + Number(r.spent || 0)));
  }
  return total;
}

function personalStates(db: LimitsDb, userId: number, month: string): PersonalLimitView[] {
  const limits = db.prepare(
    'SELECT category, amount FROM budget_personal_limits WHERE user_id = ? ORDER BY category',
  ).all(userId) as { category: string; amount: number }[];
  if (limits.length === 0) return [];
  const spentBy = privateSpending(db, userId, month);
  const hidden = dismissedIn(db, userId, 'personal', month);
  return limits.map((row) => {
    const amount = cents(row.amount);
    const spent = spentBy.get(row.category) ?? 0;
    return {
      category: row.category,
      amount,
      spent,
      remaining: cents(amount - spent),
      ratio: amount > 0 ? spent / amount : 0,
      over: spent > amount + 0.005,
      dismissed: hidden.has(row.category),
    };
  });
}

/** GET /limits/personal: the own limits with their state in the current month. */
export function listPersonalLimits(db: LimitsDb, userId: number, opts: Options = {}): { month: string; limits: PersonalLimitView[] } {
  requirePersonalMode(db);
  const month = currentMonthKey(db, opts.now);
  return { month, limits: personalStates(db, userId, month) };
}

/** PUT /limits/personal/:category: sets (or replaces) one own limit. */
export function setPersonalLimit(db: LimitsDb, userId: number, category: unknown, body: Record<string, unknown>): { category: string; amount: number } {
  requirePersonalMode(db);
  if (!isExpenseCategory(db, category)) throw new BudgetLimitError(400, 'budget_limit_category_invalid', 'category');
  const value = typeof body.amount === 'number' ? body.amount : Number.NaN;
  const amount = cents(value);
  if (!Number.isFinite(value) || !(amount > 0) || amount > AMOUNT_MAX) {
    throw new BudgetLimitError(400, 'budget_limit_amount_invalid', 'amount');
  }
  db.prepare(`
    INSERT INTO budget_personal_limits (user_id, category, amount) VALUES (?, ?, ?)
    ON CONFLICT(user_id, category) DO UPDATE SET amount = excluded.amount
  `).run(userId, category, amount);
  return { category, amount };
}

/** DELETE /limits/personal/:category: removes one own limit. */
export function deletePersonalLimit(db: LimitsDb, userId: number, category: unknown): { deleted: true } {
  requirePersonalMode(db);
  const key = typeof category === 'string' ? category : '';
  const result = db.prepare('DELETE FROM budget_personal_limits WHERE user_id = ? AND category = ?').run(userId, key);
  if (Number(result.changes) === 0) throw new BudgetLimitError(404, 'budget_limit_not_found');
  return { deleted: true };
}

/**
 * The limit notices of the person in the current month: household limits
 * from the person's own point of view and, with separate budgets, the own personal limits.
 * Hidden notices are left out. This is also what the summary of a fetch
 * carries for the person who started it (B8).
 */
export function limitNotices(db: LimitsDb, userId: number, opts: Options = {}): LimitNotice[] {
  const month = currentMonthKey(db, opts.now);
  const hiddenHousehold = dismissedIn(db, userId, 'household', month);
  const notices = householdOverruns(db, userId, month).filter((n) => !hiddenHousehold.has(n.category));
  if (isPersonalMode(db)) {
    for (const p of personalStates(db, userId, month)) {
      if (!p.over || p.dismissed) continue;
      notices.push({ kind: 'personal', category: p.category, month, limit: p.amount, spent: p.spent, over_by: cents(p.spent - p.amount) });
    }
  }
  return notices;
}

/** FA-022: own consents that end within 7 days, ended or were revoked. */
export function consentNotices(db: LimitsDb, userId: number, opts: Options = {}): ConsentNotice[] {
  const notices: ConsentNotice[] = [];
  const connections = listConnections(db as unknown as ConnectionsDb, userId, opts.now ? { now: opts.now } : {});
  for (const c of connections) {
    const state = c.state;
    if (state !== 'expiring' && state !== 'expired' && state !== 'revoked') continue;
    const accounts = (c.accounts as { id: number; name: string | null; budget_account_name: string }[])
      .map((a) => ({ id: a.id, name: a.name || a.budget_account_name }));
    notices.push({
      kind: 'consent',
      connection_id: Number(c.id),
      institution: String(c.institution),
      state,
      valid_until_date: String(c.valid_until_date),
      accounts,
    });
  }
  return notices;
}

/** GET /limits/notices: everything the person is to be told in the budget now. */
export function noticesFor(db: LimitsDb, userId: number, opts: Options = {}): {
  month: string; limits: LimitNotice[]; consents: ConsentNotice[];
} {
  return {
    month: currentMonthKey(db, opts.now),
    limits: limitNotices(db, userId, opts),
    consents: consentNotices(db, userId, opts),
  };
}

/**
 * POST /limits/notices/dismiss: hides a limit notice for the person in the
 * current month. Rows of earlier months (of everyone) go in the same step.
 * Hiding a category that is not over now is allowed and has no effect
 * beyond this month.
 */
export function dismissNotice(db: LimitsDb, userId: number, body: Record<string, unknown>, opts: Options = {}): {
  kind: NoticeKind; category: string; month: string;
} {
  const kind = body.kind;
  if (!KINDS.has(kind)) throw new BudgetLimitError(400, 'budget_notice_kind_invalid', 'kind');
  if (kind === 'personal') requirePersonalMode(db);
  const category = body.category;
  if (!isExpenseCategory(db, category)) throw new BudgetLimitError(400, 'budget_notice_category_invalid', 'category');
  const month = currentMonthKey(db, opts.now);
  withTx(db, () => {
    db.prepare('DELETE FROM budget_limit_dismissals WHERE month < ?').run(month);
    db.prepare(`
      INSERT OR IGNORE INTO budget_limit_dismissals (user_id, kind, category, month) VALUES (?, ?, ?, ?)
    `).run(userId, kind, category, month);
  });
  return { kind: kind as NoticeKind, category, month };
}
