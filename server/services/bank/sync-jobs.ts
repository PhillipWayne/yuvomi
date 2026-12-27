/**
 * Module: bank - B8, fetch jobs on request
 * Purpose: Starts a fetch ONLY when the owner asks for it (POST /bank/sync);
 *          there is no schedule and no tick (FA-009). One job per person runs at
 *          a time - a second start returns the running one. Per account the
 *          balance and ALL pages of booked transactions are fetched
 *          asynchronously (first fetch: longest period, later: `last_sync_at`
 *          minus 7 days, FA-008); only then B7 runs in ONE synchronous step, with
 *          no `await` between reading the answer and writing (NFA-008, NFA-023).
 *          A failure of one account is the result of that account; the others
 *          go on (FA-025). Jobs live in memory: after a restart a running job
 *          is gone and nothing half-written is left, because B7 writes an
 *          account in one transaction or not at all.
 *          A consent the service reports as expired sets `revoked_at` of the
 *          connection. Nothing here logs amounts, merchants or references.
 *          After the last account B10 computes the limit notices of the person
 *          who started the job, with their own state (FA-021); nobody else reads
 *          the job, so nobody else sees them.
 * Dependencies: ./access.ts, ./import.ts, ./normalize.ts, ./secret-box.ts,
 *          ./providers/*, ../budget-limits.ts, utils/db-job.ts. Erasable TS
 *          syntax only.
 */

import { randomUUID } from 'node:crypto';
import { runDbJob } from '../../utils/db-job.ts';
import { todayKey } from '../../utils/timezone.js';
import { createLogger } from '../../logger.js';
import { loadCredentials } from './access.ts';
import { importAccountTransactions } from './import.ts';
import type { ImportDb } from './import.ts';
import { shiftDay } from './normalize.ts';
import { openSecret } from './secret-box.ts';
import { createEnableBankingProvider } from './providers/enablebanking.ts';
import { limitNotices } from '../budget-limits.ts';
import type { LimitNotice, LimitsDb } from '../budget-limits.ts';
import { BankProviderError } from './providers/types.ts';
import type { BankCredentials, BankProvider } from './providers/types.ts';

const log = createLogger('bank-sync');

/** Days a later fetch reaches back before `last_sync_at` (late bookings). */
const OVERLAP_DAYS = 7;
/** Finished jobs are kept this long for the polling UI. */
const KEEP_FINISHED_MS = 60 * 60 * 1000;

type SyncReason =
  | 'bank_consent_expired' | 'bank_account_not_granted' | 'bank_service_unreachable' | 'bank_access_invalid'
  | 'bank_service_rate_limited' | 'bank_institution_unavailable' | 'bank_service_error' | 'bank_account_missing'
  | 'bank_import_failed' | 'bank_restore_in_progress';

type SyncAccountResult = {
  /** budget_bank_accounts.id */
  account_id: number;
  /** The budget account the bookings go to, and its name (the page names the account). */
  budget_account_id: number;
  name: string;
  status: 'waiting' | 'running' | 'done' | 'error';
  created: number;
  matched: number;
  unassigned: number;
  from: string | null;
  to: string | null;
  /**
   * Bank balance minus the balance in Yuvomi after the import (FA-004), in
   * euros; null without a balance from the bank or when the starting balance
   * was just set from it. The page offers to align a gap that is not 0.
   */
  balance_gap: number | null;
  error: { reason: SyncReason; retryAfter?: string } | null;
};

type SyncJobView = {
  job_id: string;
  status: 'running' | 'done';
  started_at: string;
  finished_at: string | null;
  accounts: SyncAccountResult[];
  summary: { created: number; matched: number; unassigned: number; failed: number };
  /** Limit notices of the starter after the import (FA-021); empty while running. */
  notices: LimitNotice[];
};

type Job = {
  id: string;
  userId: number;
  startedAt: number;
  finishedAt: number | null;
  accounts: SyncAccountResult[];
  notices: LimitNotice[];
};

/** Why a start was refused; the route turns it into an HTTP answer. */
export class BankSyncStartError extends Error {
  status: 403 | 404 | 409;
  reason: string;
  constructor(status: 403 | 404 | 409, reason: string) {
    super('The bank fetch was not started.');
    this.name = 'BankSyncStartError';
    this.status = status;
    this.reason = reason;
  }
}

type StartOptions = {
  /** Only this linked account (budget_bank_accounts.id), else all accounts of the person. */
  accountId?: number;
  /** Only these linked accounts of the person (first import after connecting, B5). */
  accountIds?: readonly number[];
  /** Linked accounts whose first fetch sets the starting balance (FA-004). */
  alignStartingBalanceFor?: readonly number[];
  provider?: BankProvider;
  now?: Date;
};

type AccountRow = {
  id: number;
  budget_account_id: number;
  name: string;
  account_ref_enc: string | null;
  last_sync_at: string | null;
  connection_id: number;
  owner_id: number;
  session_ref_enc: string | null;
  consent_valid_until: string;
  revoked_at: string | null;
};

type Db = ImportDb & { prepare: ImportDb['prepare'] };

const jobs = new Map<string, Job>();

function listAccounts(db: Db, userId: number, accountId?: number): AccountRow[] {
  const rows = db.prepare(`
    SELECT ba.id, ba.budget_account_id, a.name, ba.account_ref_enc, ba.last_sync_at, ba.connection_id, c.owner_id,
           c.session_ref_enc, c.consent_valid_until, c.revoked_at
      FROM budget_bank_accounts ba
      JOIN budget_bank_connections c ON c.id = ba.connection_id
      JOIN budget_accounts a ON a.id = ba.budget_account_id
     WHERE (? IS NULL OR ba.id = ?)
     ORDER BY ba.id
  `).all(accountId ?? null, accountId ?? null) as AccountRow[];
  if (accountId !== undefined) {
    if (rows.length === 0) throw new BankSyncStartError(404, 'bank_account_not_found');
    if (rows[0].owner_id !== userId) throw new BankSyncStartError(403, 'bank_not_owner');
    return rows;
  }
  return rows.filter((row) => row.owner_id === userId);
}

/** A stored identifier that cannot be read any more (restore on another key, NFA-022). */
function unreadableRef(sealed: string | null): boolean {
  return sealed !== null && !openSecret(sealed).ok;
}

/** Lapsed, revoked, or unreadable session/account identifiers: the consent must be renewed (NFA-022). */
function consentLapsed(db: Db, row: AccountRow, now: Date): boolean {
  return row.revoked_at !== null || row.consent_valid_until.slice(0, 10) < todayKey(db, now)
    || unreadableRef(row.session_ref_enc) || unreadableRef(row.account_ref_enc);
}

function emptyResult(row: AccountRow): SyncAccountResult {
  return {
    account_id: row.id, budget_account_id: row.budget_account_id, name: row.name, status: 'waiting',
    created: 0, matched: 0, unassigned: 0, from: null, to: null, balance_gap: null, error: null,
  };
}

/**
 * FA-004: bank balance minus the balance in Yuvomi (starting balance plus the
 * booked bookings up to today, as the starting balance is aligned), in cents
 * precision.
 */
function balanceGap(db: Db, budgetAccountId: number, bankBalance: number, now: Date): number | null {
  const row = db.prepare(`
    SELECT a.starting_balance + COALESCE((
             SELECT SUM(e.amount) FROM budget_entries e WHERE e.account_id = a.id AND e.date <= ? AND e.is_pending = 0
           ), 0) AS balance
      FROM budget_accounts a WHERE a.id = ?
  `).get(todayKey(db, now), budgetAccountId) as { balance: number } | undefined;
  if (!row) return null;
  return Math.round((bankBalance - Number(row.balance)) * 100) / 100;
}

function view(job: Job): SyncJobView {
  const done = job.finishedAt !== null;
  const sum = { created: 0, matched: 0, unassigned: 0, failed: 0 };
  for (const a of job.accounts) {
    sum.created += a.created;
    sum.matched += a.matched;
    sum.unassigned += a.unassigned;
    if (a.status === 'error') sum.failed += 1;
  }
  return {
    job_id: job.id,
    status: done ? 'done' : 'running',
    started_at: new Date(job.startedAt).toISOString(),
    finished_at: job.finishedAt === null ? null : new Date(job.finishedAt).toISOString(),
    accounts: job.accounts.map((a) => ({ ...a, error: a.error ? { ...a.error } : null })),
    summary: sum,
    notices: job.notices.map((n) => ({ ...n })),
  };
}

function reasonOf(err: unknown): { reason: SyncReason; retryAfter?: string } {
  if (!(err instanceof BankProviderError)) return { reason: 'bank_import_failed' };
  switch (err.code) {
    case 'consent_expired': return { reason: 'bank_consent_expired' };
    case 'unreachable': return { reason: 'bank_service_unreachable' };
    case 'access_invalid': return { reason: 'bank_access_invalid' };
    case 'rate_limited': return err.retryAfter === undefined
      ? { reason: 'bank_service_rate_limited' } : { reason: 'bank_service_rate_limited', retryAfter: err.retryAfter };
    case 'institution_unavailable': return { reason: 'bank_institution_unavailable' };
    default: return { reason: 'bank_service_error' };
  }
}

function markRevoked(db: Db, connectionId: number): void {
  db.prepare(`
    UPDATE budget_bank_connections
       SET revoked_at = COALESCE(revoked_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
           updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
     WHERE id = ?
  `).run(connectionId);
}

function fail(result: SyncAccountResult, error: { reason: SyncReason; retryAfter?: string }): void {
  result.status = 'error';
  result.error = error;
}

/** One account: fetch (async), then write (sync). Throws what went wrong. */
async function fetchAndImport(
  db: Db, row: AccountRow, creds: BankCredentials, result: SyncAccountResult, opts: StartOptions,
): Promise<void> {
  const ref = row.account_ref_enc === null ? null : openSecret(row.account_ref_enc);
  if (!ref || !ref.ok) throw new BankProviderError('access_invalid');
  const provider = opts.provider ?? createEnableBankingProvider();
  const balance = await provider.getBookedBalance(creds, ref.value);
  const transactions = await provider.listBookedTransactions(creds, ref.value, row.last_sync_at === null
    ? { longest: true } : { dateFrom: shiftDay(row.last_sync_at.slice(0, 10), -OVERLAP_DAYS) });
  // No await from here to the end of the import: read and write are one step.
  const imported = importAccountTransactions(db, {
    bankAccountId: row.id,
    transactions,
    balance,
    alignStartingBalance: opts.alignStartingBalanceFor?.includes(row.id) ?? false,
    ...(opts.now ? { now: opts.now } : {}),
  });
  result.created = imported.created;
  result.matched = imported.matched;
  result.unassigned = imported.unassigned;
  result.from = imported.from;
  result.to = imported.to;
  result.balance_gap = balance && !imported.startingBalanceAligned
    ? balanceGap(db, row.budget_account_id, balance.amount, opts.now ?? new Date()) : null;
}

async function runAccount(db: Db, row: AccountRow, creds: BankCredentials | null, result: SyncAccountResult, opts: StartOptions) {
  result.status = 'running';
  try {
    const current = listAccounts(db, row.owner_id, row.id)[0];
    if (!current) return fail(result, { reason: 'bank_account_missing' });
    if (current.account_ref_enc === null) return fail(result, { reason: 'bank_account_not_granted' });
    if (consentLapsed(db, current, opts.now ?? new Date())) return fail(result, { reason: 'bank_consent_expired' });
    if (!creds) return fail(result, { reason: 'bank_access_invalid' });
    await fetchAndImport(db, current, creds, result, opts);
    result.status = 'done';
  } catch (err) {
    const error = reasonOf(err);
    if (err instanceof BankProviderError && err.code === 'consent_expired') markRevoked(db, row.connection_id);
    if (!(err instanceof BankProviderError)) log.warn('bank import of one account failed', { account: row.id });
    fail(result, error);
  }
}

/**
 * FA-021: the limit notices of the starter, with their own state, for the summary.
 * A failure here must not turn a finished import into an error.
 */
function starterNotices(db: Db, job: Job, opts: StartOptions): void {
  try {
    job.notices = limitNotices(db as unknown as LimitsDb, job.userId, opts.now ? { now: opts.now } : {});
  } catch {
    log.warn('limit notices for the fetch summary failed', { job: job.id });
  }
}

async function runJob(db: Db, job: Job, rows: AccountRow[], opts: StartOptions): Promise<void> {
  try {
    const creds = loadCredentials(db);
    for (let i = 0; i < rows.length; i += 1) {
      await runAccount(db, rows[i], creds, job.accounts[i], opts);
    }
    starterNotices(db, job, opts);
  } finally {
    job.finishedAt = Date.now();
  }
}

function prune(): void {
  const limit = Date.now() - KEEP_FINISHED_MS;
  for (const [id, job] of jobs) {
    if (job.finishedAt !== null && job.finishedAt < limit) jobs.delete(id);
  }
}

/**
 * Starts a fetch for the person and returns the job id at once. A running job
 * of the same person is returned instead of a second one. A single named
 * account that cannot be fetched is refused (409); with "all accounts" the
 * same cases become the result of that account.
 */
export function startSync(db: Db, userId: number, opts: StartOptions = {}): { jobId: string; reused: boolean } {
  prune();
  for (const job of jobs.values()) {
    if (job.userId === userId && job.finishedAt === null) return { jobId: job.id, reused: true };
  }
  const wanted = opts.accountIds ? new Set(opts.accountIds) : null;
  const rows = listAccounts(db, userId, opts.accountId).filter((row) => wanted === null || wanted.has(row.id));
  if (rows.length === 0) {
    const any = db.prepare('SELECT 1 FROM budget_bank_accounts LIMIT 1').get();
    throw new BankSyncStartError(any ? 403 : 404, any ? 'bank_not_owner' : 'bank_no_accounts');
  }
  if (opts.accountId !== undefined) {
    if (rows[0].account_ref_enc === null) throw new BankSyncStartError(409, 'bank_account_not_granted');
    if (consentLapsed(db, rows[0], opts.now ?? new Date())) throw new BankSyncStartError(409, 'bank_consent_expired');
  }
  const job: Job = {
    id: randomUUID(), userId, startedAt: Date.now(), finishedAt: null, accounts: rows.map((r) => emptyResult(r)), notices: [],
  };
  jobs.set(job.id, job);
  runDbJob((database) => runJob(database as Db, job, rows, opts)).then((outcome) => {
    if (job.finishedAt === null || (outcome && typeof outcome === 'object' && 'skipped' in outcome)) {
      for (const a of job.accounts) if (a.status === 'waiting') fail(a, { reason: 'bank_restore_in_progress' });
      job.finishedAt = job.finishedAt ?? Date.now();
    }
  }, (err: unknown) => {
    log.error('bank fetch job failed', { message: err instanceof Error ? err.message : 'unknown' });
    for (const a of job.accounts) if (a.status === 'waiting' || a.status === 'running') fail(a, { reason: 'bank_import_failed' });
    job.finishedAt = Date.now();
  });
  return { jobId: job.id, reused: false };
}

/** The job, only for the person who started it. */
export function getSyncJob(jobId: string, userId: number): SyncJobView | null {
  const job = jobs.get(jobId);
  return job && job.userId === userId ? view(job) : null;
}

/** Waits until the job of the person has finished (tests, shutdown). */
export async function waitForSync(jobId: string, timeoutMs = 20000): Promise<SyncJobView | null> {
  const started = Date.now();
  for (;;) {
    const job = jobs.get(jobId);
    if (!job) return null;
    if (job.finishedAt !== null) return view(job);
    if (Date.now() - started > timeoutMs) return view(job);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
}
