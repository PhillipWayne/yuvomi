/**
 * Module: bank - B6, managing the own connections
 * Purpose: What a person does with the bank accounts she connected, in the
 *          order of the Pflichtenheft ("Zusammenspiel"):
 *   - `listConnections()`: the overview of the own connections (FA-022), each
 *     with the state of its consent - `revoked` (the service reported it),
 *     `expired` (valid-until day before today), `expiring` (at most 7 days
 *     left), else `active` - and per linked account its own state; an account
 *     the last renewal did not grant again is `not_granted` before any other
 *     state. "Today" and the valid-until day are days of the household's time
 *     zone. Per account the overview carries what FA-008 and FA-004 show: the
 *     oldest booking, the number of imported transactions, the bank's balance
 *     and the difference to the balance in Yuvomi. The IBAN only as its last
 *     four characters.
 *   - `changeVisibility()` (FA-005): ONE withTx() sets the visibility of the
 *     linked account and rewrites every booking the register
 *     `budget_bank_transactions` gives to its budget account. Bookings of the
 *     account owner (created and own matched) get `shared` or `shared_amount`;
 *     matched bookings of other people keep visibility, title, category, note
 *     and receipts, but lose merchant and remittance on "private" and get them
 *     back from `bank_match_prev.txn` on "shared" (Z6, NFA-011). The search of
 *     the budget reads `budget_entries` itself (services/budget-slices.ts and
 *     the ledger search), so the rewritten rows are what it finds from the
 *     same step on - there is no separate index to refresh.
 *   - `alignBalance()` (FA-004): for an existing budget account the person
 *     confirms the difference; the starting balance is set so the balance in
 *     Yuvomi equals the balance the bank reported with the last fetch.
 *   - `disconnectAccount()` (FA-024, NFA-016): the service revokes consents only
 *     as a whole session. With further accounts on the connection only the row
 *     of this account (account id, IBAN, balance) is deleted and the session
 *     stays; the last account first revokes the session (best effort) and then
 *     goes together with the connection. Bookings, register and the key of the
 *     IBAN at the budget account stay, so connecting the account again makes no
 *     double bookings.
 *   - `takeUserConnections()` / `revokeSessionsLater()`: removing a person
 *     (services/user-removal.js) deletes her connections in its transaction and
 *     revokes their sessions afterwards as a job the restore waits for
 *     (`runDbJob()`), best effort.
 *
 * Only the owner manages a connection (NFA-012): every function that changes
 * something refuses another person with `bank_not_owner`, an administrator
 * included. Nothing here returns or logs an IBAN, a session or account id of
 * the service (NFA-009, NFA-017).
 *
 * Dependencies: ./access.ts, ./import.ts, ./secret-box.ts, ./providers/*,
 * db/tx.ts, authorize/index.ts, utils/timezone.js. Erasable TS syntax only.
 */

import { withTx } from '../../db/tx.ts';
import type { TxDatabase } from '../../db/tx.ts';
import { bankAccountIsPrivate, bankEntryVisibility, resolveBudgetMode } from '../../authorize/index.ts';
import { createLogger } from '../../logger.js';
import { householdTimeZone, shiftDateKey, todayKey, utcToWall } from '../../utils/timezone.js';
import { runDbJob } from '../../utils/db-job.ts';
import { loadCredentials } from './access.ts';
import { alignStartingBalance } from './import.ts';
import { openSecret } from './secret-box.ts';
import { createEnableBankingProvider } from './providers/enablebanking.ts';
import type { BankCredentials, BankProvider } from './providers/types.ts';

const log = createLogger('bank-connections');

/** A consent is "expiring" from this many days before its last day (A-19, FA-022). */
const EXPIRING_DAYS = 7;
/** The visibilities a linked account may have (FA-005). */
const LINK_VISIBILITIES: ReadonlySet<unknown> = new Set(['shared', 'private']);
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

type Statement = {
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
};

export type ConnectionsDb = TxDatabase & { prepare: (sql: string) => Statement };

type Options = { provider?: BankProvider; now?: Date };

/** Why a step was refused; the route turns it into an HTTP answer. */
export class BankConnectionError extends Error {
  status: number;
  reason: string;
  constructor(status: number, reason: string) {
    super('The bank connection step was refused.');
    this.name = 'BankConnectionError';
    this.status = status;
    this.reason = reason;
  }
}

type ConsentState = 'active' | 'expiring' | 'expired' | 'revoked';
type AccountState = ConsentState | 'not_granted';

type ConnectionRow = {
  id: number;
  owner_id: number;
  institution_name: string;
  institution_country: string;
  session_ref_enc: string | null;
  consent_granted_at: string;
  consent_valid_until: string;
  revoked_at: string | null;
  created_at: string;
};

type AccountRow = {
  id: number;
  connection_id: number;
  budget_account_id: number;
  account_ref_enc: string | null;
  iban: string;
  bank_name: string | null;
  visibility: string;
  oldest_booking_date: string | null;
  imported_count: number;
  last_sync_at: string | null;
  bank_balance: number | null;
  bank_balance_at: string | null;
  budget_account_name: string;
  starting_balance: number;
};

/** A linked account together with the owner of its connection. */
type OwnedAccount = {
  id: number;
  connection_id: number;
  budget_account_id: number;
  visibility: string;
  bank_balance: number | null;
  owner_id: number;
  session_ref_enc: string | null;
};

function roundCents(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The last day of a consent in the household's time zone. */
function validUntilDay(value: string, zone: string): string {
  if (DATE_ONLY_RE.test(value)) return value;
  return utcToWall(value, zone)?.date ?? value.slice(0, 10);
}

/** The state of a consent, computed when read (Pflichtenheft, Datenmodell). */
function consentState(row: ConnectionRow, today: string, zone: string): ConsentState {
  if (row.revoked_at !== null) return 'revoked';
  // NFA-022: a session id that cannot be read (other key) needs a renewal like an expired consent.
  if (row.session_ref_enc !== null && !openSecret(row.session_ref_enc).ok) return 'expired';
  const last = validUntilDay(row.consent_valid_until, zone);
  if (last < today) return 'expired';
  if (last <= shiftDateKey(today, EXPIRING_DAYS)) return 'expiring';
  return 'active';
}

/** Balance in Yuvomi as the starting balance is aligned against: booked bookings up to today. */
function bookedBalance(db: ConnectionsDb, budgetAccountId: number, startingBalance: number, today: string): number {
  const row = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS total FROM budget_entries
     WHERE account_id = ? AND date <= ? AND is_pending = 0
  `).get(budgetAccountId, today) as { total: number };
  return roundCents(Number(startingBalance) + Number(row.total));
}

function last4(iban: string): string {
  return iban.slice(-4);
}

/**
 * The own connections of the person with their accounts (GET /bank/connections).
 * Another person's connections never appear (FA-022).
 */
export function listConnections(db: ConnectionsDb, userId: number, opts: Options = {}): Record<string, unknown>[] {
  const now = opts.now ?? new Date();
  const today = todayKey(db, now);
  const zone = householdTimeZone(db);
  const connections = db.prepare(`
    SELECT id, owner_id, institution_name, institution_country, session_ref_enc, consent_granted_at,
           consent_valid_until, revoked_at, created_at
      FROM budget_bank_connections
     WHERE owner_id = ?
     ORDER BY id
  `).all(userId) as ConnectionRow[];
  if (connections.length === 0) return [];
  const accounts = db.prepare(`
    SELECT ba.id, ba.connection_id, ba.budget_account_id, ba.account_ref_enc, ba.iban, ba.bank_name, ba.visibility,
           ba.oldest_booking_date, ba.imported_count, ba.last_sync_at, ba.bank_balance, ba.bank_balance_at,
           a.name AS budget_account_name, a.starting_balance
      FROM budget_bank_accounts ba
      JOIN budget_bank_connections c ON c.id = ba.connection_id
      JOIN budget_accounts a ON a.id = ba.budget_account_id
     WHERE c.owner_id = ?
     ORDER BY ba.id
  `).all(userId) as AccountRow[];
  return connections.map((connection) => {
    const state = consentState(connection, today, zone);
    return {
      id: connection.id,
      institution: connection.institution_name,
      country: connection.institution_country,
      consent_granted_at: connection.consent_granted_at,
      consent_valid_until: connection.consent_valid_until,
      valid_until_date: validUntilDay(connection.consent_valid_until, zone),
      revoked_at: connection.revoked_at,
      created_at: connection.created_at,
      state,
      accounts: accounts.filter((a) => a.connection_id === connection.id).map((a) => {
        const accountState: AccountState = a.account_ref_enc === null ? 'not_granted'
          : !openSecret(a.account_ref_enc).ok ? 'expired' : state;
        const balance = bookedBalance(db, a.budget_account_id, a.starting_balance, today);
        return {
          id: a.id,
          name: a.bank_name,
          iban_last4: last4(a.iban),
          budget_account_id: a.budget_account_id,
          budget_account_name: a.budget_account_name,
          visibility: a.visibility,
          state: accountState,
          last_sync_at: a.last_sync_at,
          oldest_booking_date: a.oldest_booking_date,
          imported_count: a.imported_count,
          bank_balance: a.bank_balance,
          bank_balance_at: a.bank_balance_at,
          balance,
          balance_difference: a.bank_balance === null ? null : roundCents(Number(a.bank_balance) - balance),
        };
      }),
    };
  });
}

/** The linked account, only for its owner (NFA-012). */
function ownAccount(db: ConnectionsDb, accountId: unknown, userId: number): OwnedAccount {
  const id = Number(accountId);
  if (!Number.isInteger(id) || id < 1) throw new BankConnectionError(400, 'bank_account_invalid');
  const row = db.prepare(`
    SELECT ba.id, ba.connection_id, ba.budget_account_id, ba.visibility, ba.bank_balance, c.owner_id, c.session_ref_enc
      FROM budget_bank_accounts ba
      JOIN budget_bank_connections c ON c.id = ba.connection_id
     WHERE ba.id = ?
  `).get(id) as OwnedAccount | undefined;
  if (!row) throw new BankConnectionError(404, 'bank_account_not_found');
  if (row.owner_id !== userId) throw new BankConnectionError(403, 'bank_not_owner');
  return row;
}

type RegisterEntry = {
  id: number;
  owner_id: number | null;
  bank_match_prev: string | null;
  merchant: string | null;
  remittance: string | null;
  visibility: string;
};

/** merchant and remittance of the bank transaction a matched booking keeps in `bank_match_prev.txn`. */
function matchedTxnText(raw: string | null): { merchant: string | null; remittance: string | null } | null {
  if (raw === null) return null;
  try {
    const txn = (JSON.parse(raw) as { txn?: { merchant?: unknown; remittance?: unknown } }).txn;
    if (!txn || typeof txn !== 'object') return null;
    return {
      merchant: typeof txn.merchant === 'string' ? txn.merchant : null,
      remittance: typeof txn.remittance === 'string' ? txn.remittance : null,
    };
  } catch {
    return null;
  }
}

/**
 * FA-005: sets the visibility of a linked account and rewrites the bookings of
 * the register in the same transaction. Returns how many bookings changed.
 */
export function changeVisibility(db: ConnectionsDb, userId: number, accountId: unknown, visibility: unknown): { updated_entries: number } {
  if (!LINK_VISIBILITIES.has(visibility)) throw new BankConnectionError(400, 'bank_visibility_invalid');
  const account = ownAccount(db, accountId, userId);
  const goingPrivate = bankAccountIsPrivate(visibility);
  if (goingPrivate && resolveBudgetMode(db) !== 'personal') throw new BankConnectionError(400, 'bank_private_requires_personal_mode');
  const ownVisibility = bankEntryVisibility(visibility);
  return withTx(db, () => {
    db.prepare('UPDATE budget_bank_accounts SET visibility = ? WHERE id = ?').run(visibility, account.id);
    const entries = db.prepare(`
      SELECT DISTINCT e.id, e.owner_id, e.bank_match_prev, e.merchant, e.remittance, e.visibility
        FROM budget_bank_transactions r
        JOIN budget_entries e ON e.id = r.entry_id
       WHERE r.budget_account_id = ?
    `).all(account.budget_account_id) as RegisterEntry[];
    const setVisibility = db.prepare(`
      UPDATE budget_entries SET visibility = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `);
    const setText = db.prepare(`
      UPDATE budget_entries SET merchant = ?, remittance = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?
    `);
    let updated = 0;
    for (const entry of entries) {
      if (entry.owner_id === account.owner_id) {
        if (entry.visibility === ownVisibility) continue;
        setVisibility.run(ownVisibility, entry.id);
        updated += 1;
        continue;
      }
      // Another person's booking: hers stays hers; only the bank's text follows the account.
      const text = goingPrivate ? { merchant: null, remittance: null } : matchedTxnText(entry.bank_match_prev);
      if (!text || (text.merchant === entry.merchant && text.remittance === entry.remittance)) continue;
      setText.run(text.merchant, text.remittance, entry.id);
      updated += 1;
    }
    log.info('bank account visibility changed', { account: account.id, entries: updated });
    return { updated_entries: updated };
  });
}

/**
 * FA-004 for an existing budget account: on confirmation the starting balance
 * is set so the balance in Yuvomi equals the bank's balance of the last fetch.
 * Without a balance from the bank nothing changes (R-08).
 */
export function alignBalance(db: ConnectionsDb, userId: number, accountId: unknown, opts: Options = {}): Record<string, unknown> {
  const account = ownAccount(db, accountId, userId);
  if (account.bank_balance === null) throw new BankConnectionError(409, 'bank_balance_unavailable');
  const now = opts.now ?? new Date();
  const bankBalance = Number(account.bank_balance);
  withTx(db, () => { alignStartingBalance(db, account.budget_account_id, bankBalance, now); });
  const row = db.prepare('SELECT starting_balance FROM budget_accounts WHERE id = ?').get(account.budget_account_id) as { starting_balance: number };
  log.info('bank account balance aligned', { account: account.id });
  return {
    account_id: account.id,
    budget_account_id: account.budget_account_id,
    starting_balance: roundCents(Number(row.starting_balance)),
    balance: bookedBalance(db, account.budget_account_id, row.starting_balance, todayKey(db, now)),
    bank_balance: roundCents(bankBalance),
  };
}

function providerOf(opts: Options): BankProvider {
  return opts.provider ?? createEnableBankingProvider();
}

/** The session id of a connection, or null (none stored or unreadable, NFA-022). */
function sessionRef(sealed: string | null): string | null {
  if (sealed === null) return null;
  const opened = openSecret(sealed);
  return opened.ok ? opened.value : null;
}

async function revokeQuietly(provider: BankProvider, creds: BankCredentials | null, ref: string | null): Promise<boolean> {
  if (!creds || !ref) return false;
  try {
    await provider.revokeSession(creds, ref);
    return true;
  } catch {
    // best effort (FA-024): the consent may be gone at the service already
    return false;
  }
}

function otherAccounts(db: ConnectionsDb, connectionId: number, accountId: number): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM budget_bank_accounts WHERE connection_id = ? AND id <> ?')
    .get(connectionId, accountId) as { n: number }).n;
}

/**
 * FA-024, NFA-016: disconnects one linked account. Only the last account of a
 * connection revokes the session at the service (best effort, before the
 * deletion) and deletes the connection with it.
 */
export async function disconnectAccount(db: ConnectionsDb, userId: number, accountId: unknown,
  opts: Options = {}): Promise<{ revoked_consent: boolean; connection_removed: boolean }> {
  const account = ownAccount(db, accountId, userId);
  let revoked = false;
  if (otherAccounts(db, account.connection_id, account.id) === 0) {
    revoked = await revokeQuietly(providerOf(opts), loadCredentials(db), sessionRef(account.session_ref_enc));
  }
  const removed = withTx(db, () => {
    db.prepare('DELETE FROM budget_bank_accounts WHERE id = ?').run(account.id);
    if (otherAccounts(db, account.connection_id, account.id) > 0) return false;
    db.prepare('DELETE FROM budget_bank_connections WHERE id = ?').run(account.connection_id);
    return true;
  });
  log.info('bank account disconnected', { account: account.id, connection_removed: removed, revoked });
  return { revoked_consent: revoked, connection_removed: removed };
}

/**
 * Removing a person (services/user-removal.js): deletes her connections - with
 * their linked accounts and flows - inside the caller's transaction and returns
 * the sealed session ids for `revokeSessionsLater()`. Bookings and register
 * stay.
 */
export function takeUserConnections(db: ConnectionsDb, userId: number): string[] {
  const sealed = (db.prepare(`
    SELECT session_ref_enc FROM budget_bank_connections
     WHERE owner_id = ? AND session_ref_enc IS NOT NULL AND revoked_at IS NULL
  `).all(userId) as { session_ref_enc: string }[]).map((row) => row.session_ref_enc);
  db.prepare('DELETE FROM budget_bank_link_flows WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM budget_bank_connections WHERE owner_id = ?').run(userId);
  return sealed;
}

/**
 * Revokes the given sealed sessions at the service, best effort: a failure or
 * an unreadable value is skipped. Resolves to the number revoked; never rejects.
 */
async function revokeSessionsQuietly(db: ConnectionsDb, sealed: readonly string[], opts: Options = {}): Promise<number> {
  if (sealed.length === 0) return 0;
  try {
    const creds = loadCredentials(db);
    if (!creds) return 0;
    const provider = providerOf(opts);
    let revoked = 0;
    for (const value of sealed) {
      if (await revokeQuietly(provider, creds, sessionRef(value))) revoked += 1;
    }
    log.info('bank sessions of a removed person revoked', { sessions: sealed.length, revoked });
    return revoked;
  } catch {
    return 0;
  }
}

/**
 * Starts `revokeSessionsQuietly()` as a job with its own connection after the
 * caller's transaction: the restore waits for it, and during a restore it does
 * not start (best effort, like every revocation here).
 */
export function revokeSessionsLater(sealed: readonly string[]) {
  return runDbJob((database) => revokeSessionsQuietly(database as unknown as ConnectionsDb, sealed));
}
