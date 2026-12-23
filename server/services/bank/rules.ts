/**
 * Module: bank - B9, managing the categorisation rules of one person
 * Purpose: Create, change, order, delete and apply the rules of FA-012 and
 *          FA-014. Every function takes the id of the caller and touches only
 *          that person's rules (NFA-012): another person's rule is "not found",
 *          administrators included.
 *
 * A rule has a term (2 to 100 characters after trimming), a field (merchant,
 * remittance or both) and an existing category with an optional subcategory
 * of that category. A refused input names the field (`BankRuleError.field`).
 * A rule whose category or subcategory is gone is listed as `valid: false`;
 * the import (rules-engine.ts) skips it.
 *
 * `unassigned_matches` counts the caller's own bank bookings in
 * `__unassigned__` with `category_manual = 0` that the rule matches; `apply`
 * sets exactly those and nothing else (FA-014, FA-015). Matching is done by
 * firstMatchingRule() of rules-engine.ts, so import and apply decide alike.
 * Deleting a rule leaves the bookings in their category (FA-012).
 *
 * Dependencies: ./rules-engine.ts, db/tx.ts. Erasable TS only.
 */
import { withTx } from '../../db/tx.ts';
import type { TxDatabase } from '../../db/tx.ts';
import { BUDGET_UNASSIGNED_CATEGORY } from '../../authorize/index.ts';
import { firstMatchingRule, loadOwnerRules } from './rules-engine.ts';

type Statement = { all: (...args: unknown[]) => unknown[]; get: (...args: unknown[]) => unknown; run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint } };
export type RulesServiceDb = TxDatabase & { prepare: (sql: string) => Statement };

const FIELDS = new Set(['merchant', 'remittance', 'both']);
const TERM_MIN = 2;
const TERM_MAX = 100;

/** Every reason a rule step is refused with; the status is 400, 404 or 409, never 403. */
type RuleReason =
  | 'bank_rule_term_invalid' | 'bank_rule_field_invalid' | 'bank_rule_category_invalid' | 'bank_rule_subcategory_invalid'
  | 'bank_rule_order_invalid' | 'bank_rule_not_found' | 'bank_rule_invalid';

/** Why a step was refused; the route turns it into an HTTP answer with `params.field`. */
export class BankRuleError extends Error {
  status = 400;
  reason = '';
  field: string | null = null;
  constructor(status: 400 | 404 | 409, why: RuleReason, field: string | null = null) {
    super('The categorisation rule step was refused.');
    this.name = 'BankRuleError';
    this.status = status;
    this.reason = why;
    this.field = field;
  }
}

type RuleRow = {
  id: number; owner_id: number; term: string; field: string; category: string; subcategory: string; sort_order: number;
  created_at: string; updated_at: string;
};

export type RuleView = {
  id: number; term: string; field: string; category: string; subcategory: string; sort_order: number;
  valid: boolean; created_at: string; updated_at: string;
};

type RuleInput = { term: string; field: string; category: string; subcategory: string };

function ruleValidity(database: RulesServiceDb, row: { category: string; subcategory: string }): boolean {
  if (!database.prepare('SELECT 1 FROM budget_categories WHERE key = ?').get(row.category)) return false;
  if (!row.subcategory) return true;
  return Boolean(database.prepare('SELECT 1 FROM budget_subcategories WHERE key = ? AND category_key = ?').get(row.subcategory, row.category));
}

function present(database: RulesServiceDb, row: RuleRow): RuleView {
  return {
    id: row.id, term: row.term, field: row.field, category: row.category, subcategory: row.subcategory || '',
    sort_order: row.sort_order, valid: ruleValidity(database, row), created_at: row.created_at, updated_at: row.updated_at,
  };
}

/** The checked input; throws a BankRuleError naming the field. */
function checkInput(database: RulesServiceDb, body: Record<string, unknown>): RuleInput {
  const term = typeof body.term === 'string' ? body.term.normalize('NFC').trim() : '';
  if (term.length < TERM_MIN || term.length > TERM_MAX) throw new BankRuleError(400, 'bank_rule_term_invalid', 'term');
  const field = typeof body.field === 'string' ? body.field : '';
  if (!FIELDS.has(field)) throw new BankRuleError(400, 'bank_rule_field_invalid', 'field');
  const category = typeof body.category === 'string' ? body.category : '';
  if (!category || !database.prepare('SELECT 1 FROM budget_categories WHERE key = ?').get(category)) {
    throw new BankRuleError(400, 'bank_rule_category_invalid', 'category');
  }
  const rawSub = body.subcategory;
  if (rawSub !== undefined && rawSub !== null && typeof rawSub !== 'string') throw new BankRuleError(400, 'bank_rule_subcategory_invalid', 'subcategory');
  const subcategory = typeof rawSub === 'string' ? rawSub : '';
  if (subcategory && !database.prepare('SELECT 1 FROM budget_subcategories WHERE key = ? AND category_key = ?').get(subcategory, category)) {
    throw new BankRuleError(400, 'bank_rule_subcategory_invalid', 'subcategory');
  }
  return { term, field, category, subcategory };
}

function ownRule(database: RulesServiceDb, ownerId: number, id: unknown): RuleRow {
  const n = Number(id);
  const row = Number.isInteger(n) && n > 0
    ? database.prepare('SELECT * FROM budget_bank_rules WHERE id = ? AND owner_id = ?').get(n, ownerId) as RuleRow | undefined
    : undefined;
  if (!row) throw new BankRuleError(404, 'bank_rule_not_found');
  return row;
}

type CandidateRow = { id: number; merchant: string | null; remittance: string | null };

/** The caller's own unassigned, not hand-chosen bank bookings the rule matches. */
function matchingEntries(database: RulesServiceDb, ownerId: number, row: RuleRow): number[] {
  const rule = loadOwnerRules(database, ownerId).find((r) => r.id === row.id);
  if (!rule) return [];
  const candidates = database.prepare(`
    SELECT id, merchant, remittance FROM budget_entries
     WHERE owner_id = ? AND origin = 'bank' AND category = ? AND category_manual = 0
  `).all(ownerId, BUDGET_UNASSIGNED_CATEGORY) as CandidateRow[];
  return candidates.filter((c) => firstMatchingRule([rule], c) !== null).map((c) => c.id);
}

/** The rules of the caller in list order. */
export function listRules(database: RulesServiceDb, ownerId: number): RuleView[] {
  const rows = database.prepare('SELECT * FROM budget_bank_rules WHERE owner_id = ? ORDER BY sort_order ASC, id ASC').all(ownerId) as RuleRow[];
  return rows.map((row) => present(database, row));
}

export function createRule(database: RulesServiceDb, ownerId: number, body: Record<string, unknown>): RuleView & { unassigned_matches: number } {
  const input = checkInput(database, body);
  return withTx(database, () => {
    const last = database.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM budget_bank_rules WHERE owner_id = ?').get(ownerId) as { m: number };
    const now = new Date().toISOString();
    const id = Number(database.prepare(`
      INSERT INTO budget_bank_rules (owner_id, term, field, category, subcategory, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(ownerId, input.term, input.field, input.category, input.subcategory, last.m + 1, now, now).lastInsertRowid);
    const row = ownRule(database, ownerId, id);
    return { ...present(database, row), unassigned_matches: matchingEntries(database, ownerId, row).length };
  });
}

export function updateRule(database: RulesServiceDb, ownerId: number, id: unknown, body: Record<string, unknown>): RuleView & { unassigned_matches: number } {
  return withTx(database, () => {
    const existing = ownRule(database, ownerId, id);
    const input = checkInput(database, body);
    database.prepare(`
      UPDATE budget_bank_rules SET term = ?, field = ?, category = ?, subcategory = ?, updated_at = ? WHERE id = ? AND owner_id = ?
    `).run(input.term, input.field, input.category, input.subcategory, new Date().toISOString(), existing.id, ownerId);
    const row = ownRule(database, ownerId, existing.id);
    return { ...present(database, row), unassigned_matches: matchingEntries(database, ownerId, row).length };
  });
}

/** Deletes the rule; bookings it set keep their category (their `rule_id` is cleared). */
export function deleteRule(database: RulesServiceDb, ownerId: number, id: unknown): { deleted: true } {
  return withTx(database, () => {
    const existing = ownRule(database, ownerId, id);
    database.prepare('DELETE FROM budget_bank_rules WHERE id = ? AND owner_id = ?').run(existing.id, ownerId);
    return { deleted: true as const };
  });
}

/** New order of ALL own rules: `ids` must name each of them exactly once. */
export function reorderRules(database: RulesServiceDb, ownerId: number, ids: unknown): RuleView[] {
  if (!Array.isArray(ids)) throw new BankRuleError(400, 'bank_rule_order_invalid', 'ids');
  return withTx(database, () => {
    const own = (database.prepare('SELECT id FROM budget_bank_rules WHERE owner_id = ?').all(ownerId) as Array<{ id: number }>).map((r) => r.id);
    const wanted = ids.map(Number);
    const valid = wanted.length === own.length && new Set(wanted).size === wanted.length && wanted.every((n) => own.includes(n));
    if (!valid) throw new BankRuleError(400, 'bank_rule_order_invalid', 'ids');
    const update = database.prepare('UPDATE budget_bank_rules SET sort_order = ? WHERE id = ? AND owner_id = ?');
    wanted.forEach((ruleId, index) => { update.run(index + 1, ruleId, ownerId); });
    return listRules(database, ownerId);
  });
}

/** Assigns the rule's category to the matching own unassigned bookings (FA-014). */
export function applyRule(database: RulesServiceDb, ownerId: number, id: unknown): { applied: number } {
  return withTx(database, () => {
    const row = ownRule(database, ownerId, id);
    if (!ruleValidity(database, row)) throw new BankRuleError(409, 'bank_rule_invalid');
    const ids = matchingEntries(database, ownerId, row);
    const update = database.prepare(`
      UPDATE budget_entries SET category = ?, subcategory = ?, rule_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ? AND owner_id = ? AND origin = 'bank' AND category = ? AND category_manual = 0
    `);
    let applied = 0;
    for (const entryId of ids) {
      applied += Number(update.run(row.category, row.subcategory || '', row.id, entryId, ownerId, BUDGET_UNASSIGNED_CATEGORY).changes);
    }
    return { applied };
  });
}
