/**
 * Module: bank - B7, importing the transactions of ONE linked account
 * Purpose: Takes the booked transactions (ProviderTxn[]) and the balance the
 *          bank reported for one linked account and writes them in ONE
 *          synchronous withTx(), in the order of the Pflichtenheft
 *          ("Übernahme eines Kontos (B7)"):
 *   1. build `txn_key` per transaction and drop every key already in the
 *      register `budget_bank_transactions` - also those of deleted bookings
 *      (FA-010, FA-011, FA-024);
 *   2. create the occurrences of recurring series for the months of the new
 *      transactions +-5 days, so expected bookings are candidates;
 *   3. match (FA-016, ./matcher.ts), transactions in ascending booking date;
 *      a matched subscription payment renews its subscription in the same
 *      step (B11, services/subscription-renewal.js);
 *   4. every transaction left becomes a new booking with origin 'bank', its
 *      title, the visibility of the account and the category of the first
 *      matching rule of the owner, else `__unassigned__` (FA-010, FA-013);
 *   5. one register row per processed transaction; `last_sync_at`, balance,
 *      `oldest_booking_date` and `imported_count` on the linked account
 *      (FA-008); on a budget account created by this connection the starting
 *      balance so the balance in Yuvomi equals the bank's (FA-004);
 *   6. return the result (new, matched, unassigned, period).
 *
 * `unmatchEntry()` undoes a match (FA-017) from what step 3 kept in
 * `bank_match_prev`: the booking gets its state before the match back, a
 * renewed subscription is taken back through B11, and the bank transaction
 * becomes a booking of its own that the register points to.
 *
 * Nothing awaits in here: the caller (B8) fetched everything before, and a
 * failure anywhere rolls the whole account back, so an interrupted or repeated
 * fetch ends in the same state as an uninterrupted one (NFA-023). Bookings that
 * exist already are never rewritten - a known key is skipped before anything
 * else - so a category set by hand (`category_manual`) stays (FA-015).
 *
 * The search of the budget reads `budget_entries` itself (services/
 * budget-slices.ts, a table bucket of services/search.js), so a booking
 * written here is found like any other without a separate index.
 *
 * The subscription renewal of B11 writes through the same connection and
 * nests as a savepoint inside this transaction.
 *
 * The log gets nothing from here: no amounts, merchants or references (NFA-017).
 *
 * Dependencies: ./normalize.ts, ./matcher.ts, ./rules-engine.ts, db/tx.ts,
 * services/budget-occurrences.js, services/subscription-renewal.js,
 * services/subscriptions.js, utils/i18n.js, utils/timezone.js,
 * authorize/index.ts. Erasable TS only.
 */

import { withTx } from '../../db/tx.ts';
import type { TxDatabase } from '../../db/tx.ts';
import { BUDGET_UNASSIGNED_CATEGORY, bankAccountIsPrivate, bankEntryVisibility } from '../../authorize/index.ts';
import { generateRecurringInstances } from '../budget-occurrences.js';
import { loadSubscription, renewBooking, revertRenewal, syncReminder } from '../subscription-renewal.js';
import { resolveRenewal } from '../subscriptions.js';
import { resolveHouseholdLocale, translate } from '../../utils/i18n.js';
import { todayKey } from '../../utils/timezone.js';
import { bookingTitle, monthsBetween, normalizeTransactions, shiftDay } from './normalize.ts';
import type { NormalizedTxn } from './normalize.ts';
import { createCandidatePool, loadMatchCandidates, loadRenewedCandidate } from './matcher.ts';
import type { MatchCandidate } from './matcher.ts';
import { firstMatchingRule, loadOwnerRules } from './rules-engine.ts';
import type { ProviderTxn } from './providers/types.ts';

type Statement = {
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
};

export type ImportDb = TxDatabase & { prepare: (sql: string) => Statement };

export type ImportInput = {
  /** budget_bank_accounts.id */
  bankAccountId: number;
  /** Every booked transaction of the fetched period, all pages. */
  transactions: readonly ProviderTxn[];
  /** Booked balance as the bank reported it (euros), or null when it sent none. */
  balance: { amount: number; date: string | null } | null;
  /**
   * The budget account was created by this connection (FA-004): set its
   * starting balance so the current balance equals the bank's. Only with a
   * balance; without one the starting balance stays (R-08).
   */
  alignStartingBalance?: boolean;
  /** The clock, for tests. */
  now?: Date;
};

export type ImportResult = {
  /** New bookings written. */
  created: number;
  /** Transactions joined to an existing booking. */
  matched: number;
  /** New bookings without a matching rule (`__unassigned__`). */
  unassigned: number;
  /** Transactions dropped because their key was known. */
  skipped: number;
  /** Booking dates of the delivered transactions, or null when there were none. */
  from: string | null;
  to: string | null;
  /** Subscriptions renewed by a matched payment. */
  renewedSubscriptions: number[];
  /** The starting balance was set from the bank's balance (FA-004). */
  startingBalanceAligned: boolean;
};

/** The linked account is gone (disconnected or deleted) - nothing was written. */
export class BankImportAccountMissingError extends Error {
  constructor() {
    super('The linked bank account does not exist.');
    this.name = 'BankImportAccountMissingError';
  }
}

type LinkedAccount = {
  id: number;
  budget_account_id: number;
  account_key: string;
  visibility: string;
  oldest_booking_date: string | null;
  owner_id: number;
};

/** Euros from cents, without float noise. */
function euros(cents: number): number {
  return Math.round(cents) / 100;
}

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

function loadLinkedAccount(database: ImportDb, bankAccountId: number): LinkedAccount {
  const row = database.prepare(`
    SELECT ba.id, ba.budget_account_id, ba.account_key, ba.visibility, ba.oldest_booking_date, c.owner_id
      FROM budget_bank_accounts ba
      JOIN budget_bank_connections c ON c.id = ba.connection_id
     WHERE ba.id = ?
  `).get(bankAccountId) as LinkedAccount | undefined;
  if (!row) throw new BankImportAccountMissingError();
  return row;
}

/** Step 1: the transactions whose key is new, in the order of the answer. */
function newTransactions(database: ImportDb, account: LinkedAccount, txns: readonly ProviderTxn[]): NormalizedTxn[] {
  const known = database.prepare('SELECT 1 FROM budget_bank_transactions WHERE txn_key = ?');
  const seen = new Set<string>();
  return normalizeTransactions(account.account_key, txns).filter((txn) => {
    if (seen.has(txn.txnKey)) return false; // the same reference twice in one answer
    seen.add(txn.txnKey);
    return !known.get(txn.txnKey);
  });
}

/** Step 2: expected occurrences of series for the months around the new transactions. */
function materializeSeries(database: ImportDb, from: string, to: string): void {
  for (const month of monthsBetween(shiftDay(from, -5), shiftDay(to, 5))) {
    generateRecurringInstances(database, month);
  }
}

type Writers = {
  matchEntry: Statement;
  insertEntry: Statement;
  register: Statement;
};

function prepareWriters(database: ImportDb): Writers {
  return {
    // Category, title, note, responsibles and receipts stay (FA-016). The
    // visibility changes only for bookings of the account owner (bound as
    // non-null then); other people's bookings keep theirs. An occurrence of a
    // series that moves to the bank's day keeps its due day in `due_date`, as
    // keepDueDay() in routes/budget/confirmed-entries.js does for every moved
    // occurrence - otherwise opening the month would write a second one on
    // the old day (#3489). SET reads the row as it was before the UPDATE.
    matchEntry: database.prepare(`
      UPDATE budget_entries
         SET due_date = CASE WHEN recurrence_parent_id IS NOT NULL AND due_date IS NULL AND date <> ?
                             THEN date ELSE due_date END,
             date = ?, bank_booking_date = ?, merchant = ?, remittance = ?, is_pending = 0,
             bank_match_prev = ?, visibility = COALESCE(?, visibility),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?
    `),
    insertEntry: database.prepare(`
      INSERT INTO budget_entries
        (title, amount, category, subcategory, date, is_recurring, created_by, owner_id, visibility,
         is_pending, account_id, origin, merchant, remittance, bank_booking_date, rule_id)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, 'bank', ?, ?, ?, ?)
    `),
    register: database.prepare(`
      INSERT INTO budget_bank_transactions (txn_key, budget_account_id, entry_id, kind, booking_date, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `),
  };
}

/** The state of the subscription before the renewal, kept for "unmatch" (FA-017). */
function subscriptionSnapshot(database: ImportDb, subscriptionId: number): Record<string, unknown> | null {
  const current = loadSubscription(database, subscriptionId);
  if (!current) return null;
  return {
    id: current.id,
    next_payment_date: current.next_payment_date,
    occurrences_done: Number(current.occurrences_done || 0),
    budget_entry_id: current.budget_entry_id ?? null,
    enabled: current.enabled ? 1 : 0,
    completed_at: current.completed_at ?? null,
  };
}

/** Step 3 for one transaction and its candidate. Returns the renewed subscription id, if any. */
function joinMatch(
  database: ImportDb, writers: Writers, account: LinkedAccount, txn: NormalizedTxn, candidate: MatchCandidate,
): number | null {
  const prev: Record<string, unknown> = {
    date: candidate.date,
    is_pending: candidate.isPending,
    visibility: candidate.visibility,
  };
  let renewed: number | null = null;
  if (candidate.subscriptionId != null) {
    const snapshot = subscriptionSnapshot(database, candidate.subscriptionId);
    if (snapshot) {
      prev.subscription = snapshot;
      const current = loadSubscription(database, candidate.subscriptionId);
      renewBooking(database, current, resolveRenewal(current));
      syncReminder(database, loadSubscription(database, candidate.subscriptionId));
      renewed = candidate.subscriptionId;
    }
  }
  prev.txn = {
    amount: euros(txn.amountCents),
    booking_date: txn.bookingDate,
    merchant: txn.merchant,
    remittance: txn.remittance,
  };
  const ownVisibility = candidate.ownerId === account.owner_id ? bankEntryVisibility(account.visibility) : null;
  writers.matchEntry.run(
    txn.bookingDate, txn.bookingDate, txn.bookingDate, txn.merchant, txn.remittance,
    JSON.stringify(prev), ownVisibility, candidate.id,
  );
  return renewed;
}

/**
 * FA-004: starting balance = bank balance - booked bookings up to today. Runs
 * inside the caller's transaction (the import, or B6 on confirmation).
 */
export function alignStartingBalance(database: ImportDb, budgetAccountId: number, balance: number, now: Date): void {
  const today = todayKey(database, now);
  const row = database.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total FROM budget_entries
     WHERE account_id = ? AND date <= ? AND is_pending = 0
  `).get(budgetAccountId, today) as { total: number };
  database.prepare(`
    UPDATE budget_accounts SET starting_balance = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
  `).run(roundCents(balance - Number(row.total)), budgetAccountId);
}

function periodOf(txns: ReadonlyArray<{ bookingDate: string }>): { from: string | null; to: string | null } {
  let from: string | null = null;
  let to: string | null = null;
  for (const txn of txns) {
    if (from === null || txn.bookingDate < from) from = txn.bookingDate;
    if (to === null || txn.bookingDate > to) to = txn.bookingDate;
  }
  return { from, to };
}

/** Steps 3 to 5 for the new transactions; mutates `result`. */
function writeTransactions(
  database: ImportDb, account: LinkedAccount, fresh: NormalizedTxn[], nowIso: string, result: ImportResult,
): string | null {
  const { from, to } = periodOf(fresh);
  if (from === null || to === null) return null;
  materializeSeries(database, from, to);
  const ownerOnly = bankAccountIsPrivate(account.visibility) ? account.owner_id : null;
  const pool = createCandidatePool(loadMatchCandidates(database, {
    budgetAccountId: account.budget_account_id, from, to, ownerOnly,
  }));
  const rules = loadOwnerRules(database, account.owner_id);
  const visibility = bankEntryVisibility(account.visibility);
  const fallbackTitle = translate(resolveHouseholdLocale(database), 'budget.bank.default_title');
  const writers = prepareWriters(database);
  // Ascending booking date; equal dates keep the order of the answer (stable sort).
  const ordered = [...fresh].sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : a.bookingDate > b.bookingDate ? 1 : 0));
  for (const txn of ordered) {
    const candidate = pool.take(txn);
    let entryId: number;
    let kind: 'created' | 'matched';
    if (candidate) {
      const renewed = joinMatch(database, writers, account, txn, candidate);
      if (renewed != null) {
        result.renewedSubscriptions.push(renewed);
        const next = loadRenewedCandidate(database, {
          subscriptionId: renewed, budgetAccountId: account.budget_account_id, ownerOnly,
        });
        if (next) pool.add(next);
      }
      entryId = candidate.id;
      kind = 'matched';
      result.matched += 1;
    } else {
      const rule = firstMatchingRule(rules, txn);
      if (!rule) result.unassigned += 1;
      entryId = Number(writers.insertEntry.run(
        bookingTitle(txn.merchant, txn.remittance, fallbackTitle), euros(txn.amountCents),
        rule ? rule.category : BUDGET_UNASSIGNED_CATEGORY, rule ? rule.subcategory : '',
        txn.bookingDate, account.owner_id, account.owner_id, visibility, account.budget_account_id,
        txn.merchant, txn.remittance, txn.bookingDate, rule ? rule.ruleId : null,
      ).lastInsertRowid);
      kind = 'created';
      result.created += 1;
    }
    writers.register.run(txn.txnKey, account.budget_account_id, entryId, kind, txn.bookingDate, nowIso);
  }
  return from;
}

/**
 * Imports the transactions of one linked account in one transaction.
 * Throws BankImportAccountMissingError when the linked account is gone, a
 * TypeError on a malformed transaction; in both cases nothing is written.
 */
export function importAccountTransactions(database: ImportDb, input: ImportInput): ImportResult {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString().replace(/\.\d{3}Z$/, 'Z');
  return withTx(database, () => {
    const account = loadLinkedAccount(database, input.bankAccountId);
    const fresh = newTransactions(database, account, input.transactions);
    const result: ImportResult = {
      created: 0,
      matched: 0,
      unassigned: 0,
      skipped: input.transactions.length - fresh.length,
      ...periodOf(input.transactions),
      renewedSubscriptions: [],
      startingBalanceAligned: false,
    };
    const oldestNew = writeTransactions(database, account, fresh, nowIso, result);
    const oldest = oldestNew !== null && (account.oldest_booking_date === null || oldestNew < account.oldest_booking_date)
      ? oldestNew : account.oldest_booking_date;
    database.prepare(`
      UPDATE budget_bank_accounts
         SET last_sync_at = ?, bank_balance = ?, bank_balance_at = ?, oldest_booking_date = ?,
             imported_count = imported_count + ?
       WHERE id = ?
    `).run(
      nowIso, input.balance ? roundCents(input.balance.amount) : null,
      input.balance ? (input.balance.date ?? nowIso) : null,
      oldest, result.created + result.matched, account.id,
    );
    if (input.alignStartingBalance && input.balance) {
      alignStartingBalance(database, account.budget_account_id, input.balance.amount, now);
      result.startingBalanceAligned = true;
    }
    return result;
  });
}

// ---------------------------------------------------------------------------
// Unmatching (FA-017)
// ---------------------------------------------------------------------------

/** The match cannot be undone as it was stored (`bank_unmatch_stale`) or there is none (`bank_entry_not_matched`). */
export class BankUnmatchError extends Error {
  status: 409;
  reason: 'bank_unmatch_stale' | 'bank_entry_not_matched';
  constructor(reason: BankUnmatchError['reason']) {
    super('The match of this booking cannot be undone.');
    this.name = 'BankUnmatchError';
    this.status = 409;
    this.reason = reason;
  }
}

type MatchPrev = {
  date: string;
  is_pending: number;
  visibility: string;
  subscription?: {
    id: number; next_payment_date: string; occurrences_done: number;
    budget_entry_id: number | null; enabled: number; completed_at: string | null;
  };
  txn: { amount: number; booking_date: string; merchant: string | null; remittance: string | null };
};

type MatchedEntry = { id: number; bank_match_prev: string | null; recurrence_parent_id: number | null; due_date: string | null };
type RegisterRow = { txn_key: string; budget_account_id: number | null };

function readMatchPrev(raw: string | null): MatchPrev | null {
  if (raw === null) return null;
  try {
    const prev = JSON.parse(raw) as Partial<MatchPrev>;
    const txn = prev.txn;
    if (typeof prev.date !== 'string' || typeof prev.visibility !== 'string' || !txn || typeof txn !== 'object'
      || typeof txn.amount !== 'number' || typeof txn.booking_date !== 'string') return null;
    return prev as MatchPrev;
  } catch {
    return null;
  }
}

/**
 * Takes back the renewal the match made (B11). The paid booking first gets the
 * day the renewal booked it on, so revertRenewal() recognises it; a
 * subscription changed since then (paid again, edited, deleted) leaves
 * everything as it is: `bank_unmatch_stale`.
 */
function revertMatchedRenewal(database: ImportDb, entryId: number, saved: NonNullable<MatchPrev['subscription']>): void {
  const current = loadSubscription(database, saved.id);
  if (!current) throw new BankUnmatchError('bank_unmatch_stale');
  database.prepare('UPDATE budget_entries SET date = ? WHERE id = ?').run(saved.next_payment_date, entryId);
  const reverted = revertRenewal(database, current, {
    next_payment_date: saved.next_payment_date,
    occurrences_done: Number(saved.occurrences_done || 0),
    enabled: saved.enabled ? 1 : 0,
    paid_entry_id: entryId,
    next_entry_id: current.budget_entry_id ?? null,
  });
  if (!reverted) throw new BankUnmatchError('bank_unmatch_stale');
  syncReminder(database, loadSubscription(database, saved.id));
}

/** Owner and visibility of the booking the transaction becomes: those of the linked account. */
function unmatchTarget(database: ImportDb, budgetAccountId: number): { ownerId: number; visibility: string } | null {
  const linked = database.prepare(`
    SELECT ba.visibility, c.owner_id
      FROM budget_bank_accounts ba JOIN budget_bank_connections c ON c.id = ba.connection_id
     WHERE ba.budget_account_id = ?
  `).get(budgetAccountId) as { visibility: string; owner_id: number } | undefined;
  if (linked) return { ownerId: linked.owner_id, visibility: bankEntryVisibility(linked.visibility) };
  // Disconnected since: the person who connected it owns the budget account
  // (B5 only links own accounts); "amount only" is the answer that shows
  // nothing of a formerly private account.
  const account = database.prepare('SELECT created_by FROM budget_accounts WHERE id = ?').get(budgetAccountId) as { created_by: number | null } | undefined;
  if (!account || account.created_by == null) return null;
  return { ownerId: account.created_by, visibility: bankEntryVisibility('private') };
}

/**
 * FA-017: undoes the automatic match of a booking in one transaction. The
 * booking gets back its state before the match (day, booked or expected,
 * visibility) without merchant and remittance; a renewed subscription is taken
 * back (B11). The bank transaction becomes a booking of its own with the owner
 * and the current visibility of the linked account and the first matching rule
 * of the owner, and the register points to it (`kind = 'created'`), so a later
 * fetch neither creates it again nor matches it with the same booking.
 * Returns the ids of the restored and of the new booking.
 */
export function unmatchEntry(database: ImportDb, entryId: number): { entryId: number; createdId: number } {
  return withTx(database, () => {
    const entry = database.prepare('SELECT id, bank_match_prev, recurrence_parent_id, due_date FROM budget_entries WHERE id = ?')
      .get(entryId) as MatchedEntry | undefined;
    if (!entry || entry.bank_match_prev === null) throw new BankUnmatchError('bank_entry_not_matched');
    const prev = readMatchPrev(entry.bank_match_prev);
    const register = database.prepare(`
      SELECT txn_key, budget_account_id FROM budget_bank_transactions WHERE entry_id = ? AND kind = 'matched' ORDER BY created_at LIMIT 1
    `).get(entry.id) as RegisterRow | undefined;
    if (!prev || !register || register.budget_account_id == null) throw new BankUnmatchError('bank_unmatch_stale');
    const target = unmatchTarget(database, register.budget_account_id);
    if (!target) throw new BankUnmatchError('bank_unmatch_stale');
    if (prev.subscription) revertMatchedRenewal(database, entry.id, prev.subscription);
    // The due day kept for a moved occurrence of a series is the restored day again.
    const dueDate = entry.recurrence_parent_id !== null && entry.due_date === prev.date ? null : entry.due_date;
    database.prepare(`
      UPDATE budget_entries
         SET date = ?, is_pending = ?, visibility = ?, due_date = ?, merchant = NULL, remittance = NULL,
             bank_booking_date = NULL, bank_match_prev = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
       WHERE id = ?
    `).run(prev.date, prev.is_pending ? 1 : 0, prev.visibility, dueDate, entry.id);
    const { txn } = prev;
    const rule = firstMatchingRule(loadOwnerRules(database, target.ownerId), txn);
    const fallbackTitle = translate(resolveHouseholdLocale(database), 'budget.bank.default_title');
    const createdId = Number(prepareWriters(database).insertEntry.run(
      bookingTitle(txn.merchant, txn.remittance, fallbackTitle), roundCents(txn.amount),
      rule ? rule.category : BUDGET_UNASSIGNED_CATEGORY, rule ? rule.subcategory : '',
      txn.booking_date, target.ownerId, target.ownerId, target.visibility, register.budget_account_id,
      txn.merchant, txn.remittance, txn.booking_date, rule ? rule.ruleId : null,
    ).lastInsertRowid);
    database.prepare("UPDATE budget_bank_transactions SET entry_id = ?, kind = 'created' WHERE txn_key = ?").run(createdId, register.txn_key);
    return { entryId: entry.id, createdId };
  });
}
