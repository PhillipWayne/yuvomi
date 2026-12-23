/**
 * Module: bank - B5, the consent flow: connecting and renewing
 * Purpose: Connect (FA-002, FA-003, FA-005, FA-006) and renew (FA-023) a bank
 *          consent, in the order of the Pflichtenheft ("Zusammenspiel"):
 *   1. `createFlow()` writes a flow row in `budget_bank_link_flows`. Its id is
 *      32 random bytes (hex) and at the same time the `state` of the
 *      authorization; it is bound to the person and the SHA-256 of the session
 *      id and lives 15 minutes (NFA-013). The provider hands out the address
 *      the browser is sent to (`startAuthorization`).
 *   2. `handleCallback()` takes the return of the browser. A foreign, expired
 *      or already used `state` changes nothing (single use: the flow is claimed
 *      before the code is exchanged). The code becomes a session; session id,
 *      validity and account list are stored sealed on the flow (B3). A
 *      cancellation at the bank deletes the flow.
 *   3. `getFlow()` shows the accounts of the consent. Connecting: only euro
 *      current accounts with an IBAN that are not linked yet are selectable,
 *      the IBAN only as its last four characters. Renewing: per linked account
 *      of the connection whether the new consent grants it again (by
 *      `account_key`, the SHA-256 of the IBAN; account ids live only inside
 *      one session).
 *   4. `completeFlow()` writes in ONE withTx(): connecting - connection, the
 *      chosen linked accounts and, where asked, a new current account; private
 *      is refused in the shared budget mode; then the first import starts
 *      through B8. Renewing - new session, validity and per account the new id
 *      or NULL ("not granted"); no account found again: nothing changes, the
 *      new session is revoked, `bank_renew_no_accounts`. Afterwards the old
 *      session is revoked (best effort). Bookings, `last_sync_at`, target and
 *      visibility stay as they are.
 *   5. `cancelFlow()` deletes the flow and revokes its session at the service.
 *
 * There is no input for bank credentials anywhere (NFA-010): the person signs
 * in at the bank only. Only the chosen accounts and the fields of the data
 * model are stored (NFA-015). Nothing here returns or logs an IBAN, a session
 * or account id of the service (NFA-009, NFA-017).
 *
 * Dependencies: ./access.ts, ./institutions.ts, ./normalize.ts,
 * ./secret-box.ts, ./sync-jobs.ts, ./providers/*, db/tx.ts,
 * authorize/index.ts. Erasable TS syntax only.
 */

import { createHash, randomBytes } from 'node:crypto';
import { withTx } from '../../db/tx.ts';
import type { TxDatabase } from '../../db/tx.ts';
import { bankAccountIsPrivate, resolveBudgetMode } from '../../authorize/index.ts';
import { createLogger } from '../../logger.js';
import { loadCredentials } from './access.ts';
import { filterInstitutions } from './institutions.ts';
import { accountKeyForIban } from './normalize.ts';
import { openSecret, sealSecret } from './secret-box.ts';
import { startSync } from './sync-jobs.ts';
import { createEnableBankingProvider } from './providers/enablebanking.ts';
import { BankProviderError } from './providers/types.ts';
import type { BankCredentials, BankProvider, Institution, ProviderAccount } from './providers/types.ts';

const log = createLogger('bank-flow');

/** A flow lives this long from its start, callback and choice included (NFA-013). */
const FLOW_TTL_MS = 15 * 60 * 1000;
/** Consent asked for when the institution reports no limit. */
const DEFAULT_CONSENT_DAYS = 90;
/** Never ask for more than this (the service grants about 180 days). */
const MAX_CONSENT_DAYS = 180;
/** Longest name of a new budget account (MAX_SHORT of the budget routes). */
const MAX_ACCOUNT_NAME = 100;
/** Longest institution name accepted from a request. */
const MAX_INSTITUTION = 200;
const PROVIDER_KEY = 'enablebanking';
const FLOW_ID_RE = /^[0-9a-f]{64}$/;
/** The visibilities a linked account may be connected with (FA-005). */
const LINK_VISIBILITIES: ReadonlySet<unknown> = new Set(['shared', 'private']);

type Statement = {
  get: (...args: unknown[]) => unknown;
  all: (...args: unknown[]) => unknown[];
  run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
};

export type LinkFlowDb = TxDatabase & { prepare: (sql: string) => Statement };

type FlowKind = 'connect' | 'renew';

/** Why a step of the flow was refused; the route turns it into an HTTP answer. */
export class BankFlowError extends Error {
  status: number;
  reason: string;
  params?: Record<string, string>;
  constructor(status: number, reason: string, params?: Record<string, string>) {
    super('The bank consent flow refused the step.');
    this.name = 'BankFlowError';
    this.status = status;
    this.reason = reason;
    if (params) this.params = params;
  }
}

type FlowRow = {
  id: string;
  user_id: number;
  session_hash: string;
  kind: FlowKind;
  connection_id: number | null;
  institution_name: string;
  result_enc: string | null;
  created_at: string;
  expires_at: string;
};

/** What the callback stores sealed on the flow. */
type FlowResult = {
  sessionRef: string;
  validUntil: string;
  accounts: ProviderAccount[];
};

/** The sealed marker of a flow whose code is being exchanged right now. */
const CLAIMED = 'claimed';

type Options = { provider?: BankProvider; now?: Date };

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The hash a flow stores instead of the session id. */
function sessionHash(sessionId: string): string {
  return sha256(`bank-flow|${sessionId}`);
}

function providerOf(opts: Options): BankProvider {
  return opts.provider ?? createEnableBankingProvider();
}

function nowOf(opts: Options): Date {
  return opts.now ?? new Date();
}

/** A failure of the service as the reason the routes send (same codes as B8). */
function serviceError(err: unknown): BankFlowError {
  if (!(err instanceof BankProviderError)) return new BankFlowError(502, 'bank_service_error');
  switch (err.code) {
    case 'unreachable': return new BankFlowError(502, 'bank_service_unreachable');
    case 'access_invalid': return new BankFlowError(502, 'bank_access_invalid');
    case 'rate_limited': return new BankFlowError(429, 'bank_service_rate_limited',
      err.retryAfter === undefined ? undefined : { retryAfter: err.retryAfter });
    case 'institution_unavailable': return new BankFlowError(502, 'bank_institution_unavailable');
    default: return new BankFlowError(502, 'bank_service_error');
  }
}

function credentials(db: LinkFlowDb): BankCredentials {
  const creds = loadCredentials(db);
  if (!creds) throw new BankFlowError(409, 'bank_not_available');
  return creds;
}

async function revokeQuietly(provider: BankProvider, creds: BankCredentials | null, sessionRef: string | null): Promise<boolean> {
  if (!creds || !sessionRef) return false;
  try {
    await provider.revokeSession(creds, sessionRef);
    return true;
  } catch {
    // best effort: the consent may be gone at the service already
    return false;
  }
}

function readFlow(db: LinkFlowDb, flowId: string): FlowRow | undefined {
  if (!FLOW_ID_RE.test(flowId)) return undefined;
  return db.prepare('SELECT * FROM budget_bank_link_flows WHERE id = ?').get(flowId) as FlowRow | undefined;
}

function deleteFlow(db: LinkFlowDb, flowId: string): void {
  db.prepare('DELETE FROM budget_bank_link_flows WHERE id = ?').run(flowId);
}

/** The stored result of a flow, `null` before the callback or when unreadable. */
function readResult(row: FlowRow): FlowResult | null {
  if (row.result_enc === null) return null;
  const opened = openSecret(row.result_enc);
  if (!opened.ok) return null;
  try {
    const parsed = JSON.parse(opened.value) as Partial<FlowResult> & { state?: string };
    if (parsed.state === CLAIMED || typeof parsed.sessionRef !== 'string' || typeof parsed.validUntil !== 'string'
      || !Array.isArray(parsed.accounts)) return null;
    return { sessionRef: parsed.sessionRef, validUntil: parsed.validUntil, accounts: parsed.accounts };
  } catch {
    return null;
  }
}

function expired(row: FlowRow, now: Date): boolean {
  return Date.parse(row.expires_at) <= now.getTime();
}

/**
 * Deletes the flows that ran out and revokes the sessions some of them still
 * hold (best effort). Runs before a new flow starts; a flow never outlives its
 * 15 minutes by more than the next start.
 */
async function dropExpiredFlows(db: LinkFlowDb, provider: BankProvider, creds: BankCredentials, now: Date): Promise<void> {
  const rows = db.prepare('SELECT * FROM budget_bank_link_flows WHERE expires_at <= ?').all(now.toISOString()) as FlowRow[];
  if (rows.length === 0) return;
  const results = rows.map(readResult);
  withTx(db, () => { for (const row of rows) deleteFlow(db, row.id); });
  for (const result of results) await revokeQuietly(provider, creds, result?.sessionRef ?? null);
}

/** The offered institutions of the service, optionally searched (B2). */
export async function listInstitutions(db: LinkFlowDb, q: string, opts: Options = {}): Promise<Institution[]> {
  const creds = credentials(db);
  try {
    return filterInstitutions(await providerOf(opts).listInstitutions(creds, 'DE'), { q });
  } catch (err) {
    throw serviceError(err);
  }
}

type ConnectionRow = {
  id: number;
  owner_id: number;
  institution_name: string;
  session_ref_enc: string | null;
};

function ownConnection(db: LinkFlowDb, connectionId: unknown, userId: number): ConnectionRow {
  const id = Number(connectionId);
  if (!Number.isInteger(id) || id < 1) throw new BankFlowError(400, 'bank_connection_invalid');
  const row = db.prepare('SELECT id, owner_id, institution_name, session_ref_enc FROM budget_bank_connections WHERE id = ?')
    .get(id) as ConnectionRow | undefined;
  if (!row) throw new BankFlowError(404, 'bank_connection_not_found');
  if (row.owner_id !== userId) throw new BankFlowError(403, 'bank_not_owner');
  return row;
}

/** Days of consent to ask the institution for. */
function consentDays(list: readonly Institution[], name: string): number {
  const days = list.find((i) => i.name === name)?.maxConsentDays;
  if (typeof days !== 'number' || !Number.isFinite(days) || days < 1) return DEFAULT_CONSENT_DAYS;
  return Math.min(Math.floor(days), MAX_CONSENT_DAYS);
}

type CreateInput = {
  userId: number;
  sessionId: string;
  kind?: unknown;
  institution?: unknown;
  connectionId?: unknown;
  redirectUrl: string;
};

/**
 * Starts connecting or renewing: checks the input, asks the service for the
 * address of the bank and writes the flow only when that worked.
 */
export async function createFlow(db: LinkFlowDb, input: CreateInput, opts: Options = {}): Promise<{ flowId: string; redirectTo: string }> {
  const rawKind = input.kind ?? 'connect';
  if (rawKind !== 'connect' && rawKind !== 'renew') throw new BankFlowError(400, 'bank_flow_kind_invalid');
  const kind: FlowKind = rawKind;
  if (!input.sessionId) throw new BankFlowError(403, 'bank_session_required');
  let institution = '';
  let connectionId: number | null = null;
  if (kind === 'renew') {
    const connection = ownConnection(db, input.connectionId, input.userId);
    institution = connection.institution_name;
    connectionId = connection.id;
  } else {
    institution = typeof input.institution === 'string' ? input.institution.trim() : '';
    if (!institution || institution.length > MAX_INSTITUTION) throw new BankFlowError(400, 'bank_institution_invalid');
  }
  const creds = credentials(db);
  const provider = providerOf(opts);
  const now = nowOf(opts);
  await dropExpiredFlows(db, provider, creds, now);
  const flowId = randomBytes(32).toString('hex');
  let url: string;
  try {
    const all = await provider.listInstitutions(creds, 'DE');
    if (kind === 'connect' && !filterInstitutions(all).some((i) => i.name === institution)) {
      throw new BankFlowError(400, 'bank_institution_invalid');
    }
    const validUntil = new Date(now.getTime() + consentDays(all, institution) * 86_400_000).toISOString();
    ({ url } = await provider.startAuthorization(creds, { institution, redirectUrl: input.redirectUrl, state: flowId, validUntil }));
  } catch (err) {
    if (err instanceof BankFlowError) throw err;
    throw serviceError(err);
  }
  db.prepare(`
    INSERT INTO budget_bank_link_flows (id, user_id, session_hash, kind, connection_id, institution_name, result_enc, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(flowId, input.userId, sessionHash(input.sessionId), kind, connectionId, institution,
    now.toISOString(), new Date(now.getTime() + FLOW_TTL_MS).toISOString());
  log.info('bank flow started', { kind });
  return { flowId, redirectTo: url };
}

type CallbackInput = {
  state?: unknown;
  code?: unknown;
  error?: unknown;
  userId: number;
  sessionId: string | null | undefined;
};

/**
 * The return from the bank. Returns the flow id for the next page or throws a
 * BankFlowError whose reason the route hands to the page. A foreign, expired
 * or used `state` changes nothing that belongs to someone else and never
 * creates a connection (NFA-013).
 */
export async function handleCallback(db: LinkFlowDb, input: CallbackInput, opts: Options = {}): Promise<{ flowId: string }> {
  const state = typeof input.state === 'string' ? input.state : '';
  const row = readFlow(db, state);
  const now = nowOf(opts);
  if (!row || !input.sessionId || row.user_id !== input.userId || row.session_hash !== sessionHash(input.sessionId)) {
    log.warn('bank callback refused', { reason: 'bank_flow_invalid' });
    throw new BankFlowError(400, 'bank_flow_invalid');
  }
  if (row.result_enc !== null) throw new BankFlowError(409, 'bank_flow_used');
  if (expired(row, now)) {
    deleteFlow(db, row.id);
    throw new BankFlowError(410, 'bank_flow_expired');
  }
  const code = typeof input.code === 'string' ? input.code : '';
  if (input.error !== undefined && input.error !== null && input.error !== '') {
    deleteFlow(db, row.id);
    log.info('bank flow cancelled at the bank', { kind: row.kind });
    throw new BankFlowError(400, 'bank_authorization_cancelled');
  }
  if (!code) {
    deleteFlow(db, row.id);
    throw new BankFlowError(400, 'bank_callback_invalid');
  }
  // Single use: claim the flow before the first await.
  const claimed = db.prepare('UPDATE budget_bank_link_flows SET result_enc = ? WHERE id = ? AND result_enc IS NULL')
    .run(sealSecret(JSON.stringify({ state: CLAIMED })), row.id);
  if (Number(claimed.changes) !== 1) throw new BankFlowError(409, 'bank_flow_used');
  const creds = loadCredentials(db);
  const provider = providerOf(opts);
  let session: FlowResult;
  try {
    if (!creds) throw new BankFlowError(409, 'bank_not_available');
    session = await provider.createSession(creds, code);
  } catch (err) {
    deleteFlow(db, row.id);
    if (err instanceof BankFlowError) throw err;
    throw serviceError(err);
  }
  const result: FlowResult = {
    sessionRef: session.sessionRef,
    validUntil: session.validUntil,
    accounts: session.accounts.map((a) => ({
      accountRef: a.accountRef, iban: a.iban, name: a.name, currency: a.currency, cashAccountType: a.cashAccountType,
    })),
  };
  const stored = db.prepare('UPDATE budget_bank_link_flows SET result_enc = ? WHERE id = ?').run(sealSecret(JSON.stringify(result)), row.id);
  if (Number(stored.changes) !== 1) {
    // cancelled while the code was exchanged: the new session must not stay
    await revokeQuietly(provider, creds, session.sessionRef);
    throw new BankFlowError(410, 'bank_flow_expired');
  }
  log.info('bank flow authorized', { kind: row.kind, accounts: result.accounts.length });
  return { flowId: row.id };
}

/** The flow of the person with its result; refuses unknown, foreign, expired and unfinished flows. */
function ownFlow(db: LinkFlowDb, flowId: string, userId: number, now: Date): { row: FlowRow; result: FlowResult } {
  const row = readFlow(db, flowId);
  if (!row || row.user_id !== userId) throw new BankFlowError(404, 'bank_flow_not_found');
  if (expired(row, now)) throw new BankFlowError(410, 'bank_flow_expired');
  const result = readResult(row);
  if (!result) throw new BankFlowError(409, 'bank_flow_pending');
  return { row, result };
}

function last4(iban: string | null): string | null {
  return iban ? iban.slice(-4) : null;
}

type ConnectAccountView = {
  ref: string;
  name: string | null;
  iban_last4: string | null;
  currency: string | null;
  selectable: boolean;
  reason?: 'bank_account_no_iban' | 'bank_account_currency' | 'bank_account_not_current' | 'bank_account_already_linked';
};

function linkedKeys(db: LinkFlowDb): Set<string> {
  return new Set((db.prepare('SELECT account_key FROM budget_bank_accounts').all() as { account_key: string }[]).map((r) => r.account_key));
}

/** Selectable: euro current account with an IBAN that is not linked yet (FA-002, OP-10, R-19). */
function connectAccounts(db: LinkFlowDb, result: FlowResult): ConnectAccountView[] {
  const linked = linkedKeys(db);
  return result.accounts.map((a, i) => {
    const view: ConnectAccountView = {
      ref: String(i), name: a.name, iban_last4: last4(a.iban), currency: a.currency, selectable: false,
    };
    if (!a.iban) view.reason = 'bank_account_no_iban';
    else if (a.currency !== 'EUR') view.reason = 'bank_account_currency';
    else if (a.cashAccountType !== 'CACC') view.reason = 'bank_account_not_current';
    else if (linked.has(accountKeyForIban(a.iban))) view.reason = 'bank_account_already_linked';
    else view.selectable = true;
    return view;
  });
}

type TargetRow = { id: number; name: string; type: string; currency: string | null };

/** Own, not archived budget accounts in euro (or the budget currency) without a link (FA-003). */
function targetAccounts(db: LinkFlowDb, userId: number): TargetRow[] {
  return db.prepare(`
    SELECT a.id, a.name, a.type, a.currency
      FROM budget_accounts a
     WHERE a.created_by = ? AND a.archived = 0 AND (a.currency IS NULL OR a.currency = 'EUR')
       AND NOT EXISTS (SELECT 1 FROM budget_bank_accounts ba WHERE ba.budget_account_id = a.id)
     ORDER BY a.sort_order, a.id
  `).all(userId) as TargetRow[];
}

type RenewAccountRow = { id: number; account_key: string; iban: string; bank_name: string | null; name: string };

function connectionAccounts(db: LinkFlowDb, connectionId: number): RenewAccountRow[] {
  return db.prepare(`
    SELECT ba.id, ba.account_key, ba.iban, ba.bank_name, a.name
      FROM budget_bank_accounts ba JOIN budget_accounts a ON a.id = ba.budget_account_id
     WHERE ba.connection_id = ?
     ORDER BY ba.id
  `).all(connectionId) as RenewAccountRow[];
}

/** account_key -> account id inside the new session, for the accounts with an IBAN. */
function grantedByKey(result: FlowResult): Map<string, string> {
  const map = new Map<string, string>();
  for (const a of result.accounts) if (a.iban) map.set(accountKeyForIban(a.iban), a.accountRef);
  return map;
}

/** What the page of a flow shows (GET /bank/flows/:id). */
export function getFlow(db: LinkFlowDb, flowId: string, userId: number, opts: Options = {}): Record<string, unknown> {
  const { row, result } = ownFlow(db, flowId, userId, nowOf(opts));
  const base = { flow_id: row.id, kind: row.kind, institution: row.institution_name, expires_at: row.expires_at, valid_until: result.validUntil };
  if (row.kind === 'renew') {
    const granted = grantedByKey(result);
    return {
      ...base,
      connection_id: row.connection_id,
      accounts: connectionAccounts(db, Number(row.connection_id)).map((a) => ({
        account_id: a.id, name: a.name, iban_last4: last4(a.iban), granted: granted.has(a.account_key),
      })),
    };
  }
  const mode = resolveBudgetMode(db);
  return {
    ...base,
    budget_mode: mode,
    private_allowed: mode === 'personal',
    accounts: connectAccounts(db, result),
    budget_accounts: targetAccounts(db, userId).map((a) => ({ id: a.id, name: a.name, type: a.type })),
  };
}

type Choice = {
  account: ProviderAccount & { iban: string };
  accountKey: string;
  visibility: 'shared' | 'private';
  newName: string | null;
  budgetAccountId: number | null;
};

/** Checks the body of POST /bank/flows/:id/complete for connecting. */
function readChoices(db: LinkFlowDb, userId: number, result: FlowResult, body: unknown): Choice[] {
  const raw = (body && typeof body === 'object' ? (body as { accounts?: unknown }).accounts : undefined);
  if (!Array.isArray(raw) || raw.length === 0) throw new BankFlowError(400, 'bank_accounts_required');
  const views = connectAccounts(db, result);
  const targets = new Set(targetAccounts(db, userId).map((t) => t.id));
  const personal = resolveBudgetMode(db) === 'personal';
  const refs = new Set<string>();
  const usedTargets = new Set<number>();
  return raw.map((item) => {
    const entry = (item && typeof item === 'object' ? item : {}) as { ref?: unknown; target?: unknown; visibility?: unknown };
    const ref = typeof entry.ref === 'string' ? entry.ref : '';
    const view = views.find((v) => v.ref === ref);
    if (!view || refs.has(ref)) throw new BankFlowError(400, 'bank_account_ref_invalid');
    refs.add(ref);
    if (!view.selectable) {
      if (view.reason === 'bank_account_already_linked') throw new BankFlowError(409, 'bank_account_already_linked');
      throw new BankFlowError(400, 'bank_account_not_selectable', { reason: String(view.reason) });
    }
    const visibility = (entry.visibility ?? 'shared') as Choice['visibility'];
    if (!LINK_VISIBILITIES.has(visibility)) throw new BankFlowError(400, 'bank_visibility_invalid');
    if (bankAccountIsPrivate(visibility) && !personal) throw new BankFlowError(400, 'bank_private_requires_personal_mode');
    const target = (entry.target && typeof entry.target === 'object' ? entry.target : {}) as { new_name?: unknown; budget_account_id?: unknown };
    let newName: string | null = null;
    let budgetAccountId: number | null = null;
    if (target.budget_account_id !== undefined) {
      budgetAccountId = Number(target.budget_account_id);
      if (!targets.has(budgetAccountId) || usedTargets.has(budgetAccountId)) throw new BankFlowError(400, 'bank_target_invalid');
      usedTargets.add(budgetAccountId);
    } else {
      newName = typeof target.new_name === 'string' ? target.new_name.trim() : '';
      if (!newName || newName.length > MAX_ACCOUNT_NAME) throw new BankFlowError(400, 'bank_target_invalid');
    }
    const account = result.accounts[Number(ref)] as ProviderAccount & { iban: string };
    return { account, accountKey: accountKeyForIban(account.iban), visibility, newName, budgetAccountId };
  });
}

/** Connecting: one transaction for connection, accounts and new budget accounts. */
function writeConnection(db: LinkFlowDb, row: FlowRow, result: FlowResult, userId: number, choices: Choice[], now: Date) {
  return withTx(db, () => {
    const linked = linkedKeys(db);
    if (choices.some((c) => linked.has(c.accountKey))) throw new BankFlowError(409, 'bank_account_already_linked');
    const stamp = now.toISOString();
    const connectionId = Number(db.prepare(`
      INSERT INTO budget_bank_connections (owner_id, provider, institution_name, institution_country, session_ref_enc,
        consent_granted_at, consent_valid_until, revoked_at, created_at, updated_at)
      VALUES (?, ?, ?, 'DE', ?, ?, ?, NULL, ?, ?)
    `).run(userId, PROVIDER_KEY, row.institution_name, sealSecret(result.sessionRef), stamp, result.validUntil, stamp, stamp).lastInsertRowid);
    const created: number[] = [];
    const linkedIds: number[] = [];
    for (const choice of choices) {
      let budgetAccountId = choice.budgetAccountId;
      if (budgetAccountId === null) {
        const next = (db.prepare('SELECT COALESCE(MAX(sort_order), -1) + 1 AS next FROM budget_accounts WHERE archived <> 2').get() as { next: number }).next;
        budgetAccountId = Number(db.prepare(`
          INSERT INTO budget_accounts (name, type, starting_balance, currency, sort_order, created_by)
          VALUES (?, 'checking', 0, 'EUR', ?, ?)
        `).run(choice.newName, next, userId).lastInsertRowid);
      }
      db.prepare("UPDATE budget_accounts SET bank_account_key = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?")
        .run(choice.accountKey, budgetAccountId);
      const bankAccountId = Number(db.prepare(`
        INSERT INTO budget_bank_accounts (connection_id, budget_account_id, account_ref_enc, iban, account_key, bank_name, currency, visibility)
        VALUES (?, ?, ?, ?, ?, ?, 'EUR', ?)
      `).run(connectionId, budgetAccountId, sealSecret(choice.account.accountRef), choice.account.iban, choice.accountKey,
        choice.account.name, choice.visibility).lastInsertRowid);
      linkedIds.push(bankAccountId);
      if (choice.budgetAccountId === null) created.push(bankAccountId);
    }
    deleteFlow(db, row.id);
    return { connectionId, linkedIds, created };
  });
}

/** Renewing: the new session and per account its new id or NULL, in one transaction. */
function writeRenewal(db: LinkFlowDb, row: FlowRow, result: FlowResult, accounts: RenewAccountRow[],
  granted: Map<string, string>, now: Date) {
  return withTx(db, () => {
    const stamp = now.toISOString();
    db.prepare(`
      UPDATE budget_bank_connections
         SET session_ref_enc = ?, consent_granted_at = ?, consent_valid_until = ?, revoked_at = NULL, updated_at = ?
       WHERE id = ?
    `).run(sealSecret(result.sessionRef), stamp, result.validUntil, stamp, row.connection_id);
    const renewed: number[] = [];
    const notGranted: number[] = [];
    const update = db.prepare('UPDATE budget_bank_accounts SET account_ref_enc = ? WHERE id = ?');
    for (const account of accounts) {
      const ref = granted.get(account.account_key);
      update.run(ref === undefined ? null : sealSecret(ref), account.id);
      (ref === undefined ? notGranted : renewed).push(account.id);
    }
    deleteFlow(db, row.id);
    return { renewed, notGranted };
  });
}

async function completeRenewal(db: LinkFlowDb, row: FlowRow, result: FlowResult, userId: number, opts: Options) {
  const provider = providerOf(opts);
  const creds = loadCredentials(db);
  const connection = ownConnection(db, row.connection_id, userId);
  const accounts = connectionAccounts(db, connection.id);
  const granted = grantedByKey(result);
  if (!accounts.some((a) => granted.has(a.account_key))) {
    deleteFlow(db, row.id);
    await revokeQuietly(provider, creds, result.sessionRef);
    log.info('bank renewal found no account', { connection: connection.id });
    throw new BankFlowError(409, 'bank_renew_no_accounts');
  }
  const oldRef = connection.session_ref_enc === null ? null : openSecret(connection.session_ref_enc);
  const { renewed, notGranted } = writeRenewal(db, row, result, accounts, granted, nowOf(opts));
  if (oldRef?.ok && oldRef.value !== result.sessionRef) await revokeQuietly(provider, creds, oldRef.value);
  log.info('bank consent renewed', { connection: connection.id, renewed: renewed.length, not_granted: notGranted.length });
  return { connection_id: connection.id, renewed, not_granted: notGranted };
}

/**
 * Finishes the flow (POST /bank/flows/:id/complete). Connecting returns the
 * new connection and the id of the first import job; renewing returns which
 * accounts are granted again and which are not.
 */
export async function completeFlow(db: LinkFlowDb, flowId: string, userId: number, body: unknown,
  opts: Options = {}): Promise<Record<string, unknown>> {
  const now = nowOf(opts);
  const { row, result } = ownFlow(db, flowId, userId, now);
  if (row.kind === 'renew') return completeRenewal(db, row, result, userId, opts);
  const choices = readChoices(db, userId, result, body);
  const written = writeConnection(db, row, result, userId, choices, now);
  log.info('bank connection created', { connection: written.connectionId, accounts: written.linkedIds.length });
  const { jobId } = startSync(db, userId, {
    accountIds: written.linkedIds,
    alignStartingBalanceFor: written.created,
    ...(opts.provider ? { provider: opts.provider } : {}),
  });
  return { connection_id: written.connectionId, account_ids: written.linkedIds, job_id: jobId };
}

/** Cancels the flow of the person: deletes it and revokes its session at the service. */
export async function cancelFlow(db: LinkFlowDb, flowId: string, userId: number, opts: Options = {}): Promise<{ cancelled: true; revoked: boolean }> {
  const row = readFlow(db, flowId);
  if (!row || row.user_id !== userId) throw new BankFlowError(404, 'bank_flow_not_found');
  const result = readResult(row);
  deleteFlow(db, row.id);
  const revoked = await revokeQuietly(providerOf(opts), loadCredentials(db), result?.sessionRef ?? null);
  log.info('bank flow cancelled', { kind: row.kind, revoked });
  return { cancelled: true, revoked };
}
