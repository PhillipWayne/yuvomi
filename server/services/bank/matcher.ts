/**
 * Module: bank - B7, matching a bank transaction with an existing booking
 * Purpose: FA-016. Before a transaction becomes a new booking, the import asks
 *          here whether the same budget account already holds a booking that
 *          stands for it: entered by hand, an expected occurrence of a series
 *          (`is_pending = 1`) or the booking linked to an active subscription.
 *
 * CANDIDATES (Pflichtenheft, "Übernahme eines Kontos", step 3): bookings on the
 * same budget account with `origin = 'manual'`, without `bank_match_prev` (not
 * matched before), not part of a transfer, with the same amount in cents
 * (`ROUND(amount*100)`) and at most 5 calendar days between its date and the
 * booking date of the bank. A booking linked to a subscription counts only
 * while that subscription is active (enabled, not completed): only then has it
 * a payment to renew. On a PRIVATE linked account only bookings of the account
 * owner count (A-13 to A-15).
 *
 * DECISION: the smallest distance in days wins if exactly one candidate has it;
 * on a tie nothing is matched and the transaction becomes a new booking. A
 * candidate taken in this run is no candidate any more.
 *
 * The candidates of one account are loaded ONCE per import and indexed by cents
 * in memory (NFA-006); the import asks `take()` per transaction, in ascending
 * booking date.
 *
 * Dependencies: ./normalize.ts. Erasable TS only.
 */

import { dayDistance, shiftDay } from './normalize.ts';

/** Most calendar days between the date of a booking and the bank's booking date. */
const MATCH_WINDOW_DAYS = 5;

export type MatchCandidate = {
  id: number;
  date: string;
  cents: number;
  ownerId: number | null;
  isPending: number;
  visibility: string;
  /** The active subscription this booking is the next payment of, if any. */
  subscriptionId: number | null;
};

type CandidateDb = {
  prepare: (sql: string) => { all: (...args: unknown[]) => unknown[] };
};

type CandidateRow = {
  id: number; date: string; cents: number; owner_id: number | null;
  is_pending: number; visibility: string; subscription_id: number | null;
};

function toCandidate(row: CandidateRow): MatchCandidate {
  return {
    id: row.id,
    date: row.date,
    cents: Number(row.cents),
    ownerId: row.owner_id,
    isPending: row.is_pending,
    visibility: row.visibility,
    subscriptionId: row.subscription_id ?? null,
  };
}

/**
 * The candidates on `budgetAccountId` whose date lies in [from - 5, to + 5].
 * `ownerOnly` limits them to the bookings of that person (private account).
 */
export function loadMatchCandidates(database: CandidateDb, q: {
  budgetAccountId: number; from: string; to: string; ownerOnly: number | null;
}): MatchCandidate[] {
  const rows = database.prepare(`
    SELECT e.id, e.date, CAST(ROUND(e.amount * 100) AS INTEGER) AS cents, e.owner_id,
           e.is_pending, e.visibility, s.id AS subscription_id
      FROM budget_entries e
      LEFT JOIN budget_subscriptions s ON s.budget_entry_id = e.id
     WHERE e.account_id = ?
       AND e.origin = 'manual'
       AND e.bank_match_prev IS NULL
       AND e.transfer_entry_id IS NULL
       AND e.date BETWEEN ? AND ?
       AND (s.id IS NULL OR (s.enabled = 1 AND s.completed_at IS NULL))
       AND (? IS NULL OR e.owner_id = ?)
     ORDER BY e.date ASC, e.id ASC
  `).all(
    q.budgetAccountId, shiftDay(q.from, -MATCH_WINDOW_DAYS), shiftDay(q.to, MATCH_WINDOW_DAYS),
    q.ownerOnly, q.ownerOnly,
  ) as CandidateRow[];
  return rows.map(toCandidate);
}

/**
 * The booking a renewed subscription just linked as its next payment, as a
 * candidate - if it lies on the account and passes the same rules as above.
 * A fetch over a long period can hold the next payment of that subscription
 * too; without this it would become a second booking beside the linked one.
 */
export function loadRenewedCandidate(database: CandidateDb, q: {
  subscriptionId: number; budgetAccountId: number; ownerOnly: number | null;
}): MatchCandidate | null {
  const [row] = database.prepare(`
    SELECT e.id, e.date, CAST(ROUND(e.amount * 100) AS INTEGER) AS cents, e.owner_id,
           e.is_pending, e.visibility, s.id AS subscription_id
      FROM budget_subscriptions s
      JOIN budget_entries e ON e.id = s.budget_entry_id
     WHERE s.id = ? AND s.enabled = 1 AND s.completed_at IS NULL
       AND e.account_id = ? AND e.origin = 'manual' AND e.bank_match_prev IS NULL
       AND e.transfer_entry_id IS NULL
       AND (? IS NULL OR e.owner_id = ?)
  `).all(q.subscriptionId, q.budgetAccountId, q.ownerOnly, q.ownerOnly) as CandidateRow[];
  return row ? toCandidate(row) : null;
}

export type CandidatePool = {
  /** The one candidate for this transaction, now taken; or null (none or a tie). */
  take: (txn: { amountCents: number; bookingDate: string }) => MatchCandidate | null;
  /** A candidate written during the run (the next payment of a renewed subscription). */
  add: (candidate: MatchCandidate) => void;
};

/** Indexes candidates by cents; each one can be taken once. */
export function createCandidatePool(candidates: readonly MatchCandidate[]): CandidatePool {
  const byCents = new Map<number, MatchCandidate[]>();
  const add = (candidate: MatchCandidate) => {
    const list = byCents.get(candidate.cents);
    if (list) list.push(candidate); else byCents.set(candidate.cents, [candidate]);
  };
  for (const candidate of candidates) add(candidate);
  const taken = new Set<number>();
  return {
    add,
    take(txn) {
      const list = byCents.get(txn.amountCents);
      if (!list) return null;
      let best: MatchCandidate | null = null;
      let bestDistance = Infinity;
      let tie = false;
      for (const candidate of list) {
        if (taken.has(candidate.id)) continue;
        const distance = dayDistance(candidate.date, txn.bookingDate);
        if (distance > MATCH_WINDOW_DAYS) continue;
        if (distance < bestDistance) {
          best = candidate;
          bestDistance = distance;
          tie = false;
        } else if (distance === bestDistance) {
          tie = true;
        }
      }
      if (!best || tie) return null;
      taken.add(best.id);
      return best;
    },
  };
}
