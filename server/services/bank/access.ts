/**
 * Module: bank - B4, the household's access to the bank data service
 * Purpose: Stores, checks, replaces and removes the access (application id and
 *          private key) of the household (FA-001, FA-024). The access is checked
 *          with the service FIRST (`verifyAccess()`); only a working access is
 *          sealed with the secret box (B3) and written to `budget_bank_access`.
 *          Removing it revokes every session at the service (best effort) and
 *          deletes all connections; booked entries and the register of imported
 *          transactions stay (no double bookings after a new connection).
 *          Nothing here returns or logs the access in plain text (NFA-009).
 * Dependencies: ./secret-box.ts, ./providers/*. Erasable TS syntax only.
 */

import { openSecret, sealSecret } from './secret-box.ts';
import { createEnableBankingProvider } from './providers/enablebanking.ts';
import { BankProviderError } from './providers/types.ts';
import type { BankCredentials, BankProvider } from './providers/types.ts';
import { withTx } from '../../db/tx.ts';
import type { TxDatabase } from '../../db/tx.ts';

type AccessDb = TxDatabase & {
  prepare: (sql: string) => {
    get: (...args: unknown[]) => unknown;
    all: (...args: unknown[]) => unknown[];
    run: (...args: unknown[]) => unknown;
  };
};

const BANK_PROVIDER_KEY = 'enablebanking';

/** Longest accepted input, far above any real application id or PEM key. */
const MAX_APPLICATION_ID = 200;
const MAX_PRIVATE_KEY = 20000;

/** What a caller may see of the stored access. Never the credentials. */
type AccessMeta = {
  configured: boolean;
  provider: string | null;
  environment: string | null;
  created_by: number | null;
  created_at: string | null;
  last_verified_at: string | null;
  /** The access is stored but cannot be read with the current key (NFA-022). */
  unreadable: boolean;
};

/** The household's access was refused; `field` names the part that is unusable. */
export class BankAccessRejectedError extends Error {
  field: 'application_id' | 'private_key';
  constructor(field: 'application_id' | 'private_key') {
    super('The bank data service access was rejected.');
    this.name = 'BankAccessRejectedError';
    this.field = field;
  }
}

/** The service could not be asked (not an answer about the access). */
export class BankAccessServiceError extends Error {
  reason: 'bank_service_unreachable' | 'bank_service_rate_limited' | 'bank_service_error';
  constructor(reason: BankAccessServiceError['reason']) {
    super('The bank data service could not check the access.');
    this.name = 'BankAccessServiceError';
    this.reason = reason;
  }
}

type AccessRow = {
  provider: string;
  credentials_enc: string;
  environment: string | null;
  created_by: number | null;
  created_at: string;
  last_verified_at: string | null;
};

function readRow(db: AccessDb): AccessRow | undefined {
  return db.prepare('SELECT provider, credentials_enc, environment, created_by, created_at, last_verified_at FROM budget_bank_access WHERE id = 1')
    .get() as AccessRow | undefined;
}

/** Metadata of the stored access; no secret. */
export function getAccessMeta(db: AccessDb): AccessMeta {
  const row = readRow(db);
  if (!row) {
    return { configured: false, provider: null, environment: null, created_by: null, created_at: null, last_verified_at: null, unreadable: false };
  }
  return {
    configured: true,
    provider: row.provider,
    environment: row.environment,
    created_by: row.created_by,
    created_at: row.created_at,
    last_verified_at: row.last_verified_at,
    unreadable: !openSecret(row.credentials_enc).ok,
  };
}

/** Whether a household access is stored. */
export function hasAccess(db: AccessDb): boolean {
  return readRow(db) !== undefined;
}

/** The decrypted access for one call to the service, or `null` (none, or unreadable). */
export function loadCredentials(db: AccessDb): BankCredentials | null {
  const row = readRow(db);
  if (!row) return null;
  const opened = openSecret(row.credentials_enc);
  if (!opened.ok) return null;
  try {
    const parsed = JSON.parse(opened.value) as { applicationId?: unknown; privateKeyPem?: unknown };
    if (typeof parsed.applicationId !== 'string' || typeof parsed.privateKeyPem !== 'string') return null;
    return { applicationId: parsed.applicationId, privateKeyPem: parsed.privateKeyPem };
  } catch {
    return null;
  }
}

function cleanInput(input: { application_id?: unknown; private_key?: unknown }): BankCredentials {
  const applicationId = typeof input.application_id === 'string' ? input.application_id.trim() : '';
  const privateKeyPem = typeof input.private_key === 'string' ? input.private_key.trim() : '';
  if (!applicationId || applicationId.length > MAX_APPLICATION_ID) throw new BankAccessRejectedError('application_id');
  if (!privateKeyPem || privateKeyPem.length > MAX_PRIVATE_KEY) throw new BankAccessRejectedError('private_key');
  return { applicationId, privateKeyPem };
}

/**
 * Checks the access with the service and, only if it works, stores it sealed
 * (replacing a stored one). Returns the metadata plus the redirect addresses the
 * service has registered for the application.
 */
export async function saveAccess(db: AccessDb, input: { application_id?: unknown; private_key?: unknown },
  userId: number | null, provider: BankProvider = createEnableBankingProvider()): Promise<{ meta: AccessMeta; redirectUrls: string[] }> {
  const creds = cleanInput(input);
  let verified: { environment: string; redirectUrls: string[] };
  try {
    verified = await provider.verifyAccess(creds);
  } catch (err) {
    if (err instanceof BankProviderError) {
      if (err.code === 'access_invalid') throw new BankAccessRejectedError(err.field ?? 'application_id');
      if (err.code === 'unreachable') throw new BankAccessServiceError('bank_service_unreachable');
      if (err.code === 'rate_limited') throw new BankAccessServiceError('bank_service_rate_limited');
    }
    throw new BankAccessServiceError('bank_service_error');
  }
  const sealed = sealSecret(JSON.stringify({ applicationId: creds.applicationId, privateKeyPem: creds.privateKeyPem }));
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO budget_bank_access (id, provider, credentials_enc, environment, created_by, created_at, last_verified_at)
    VALUES (1, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, credentials_enc = excluded.credentials_enc,
      environment = excluded.environment, created_by = excluded.created_by, created_at = excluded.created_at,
      last_verified_at = excluded.last_verified_at
  `).run(BANK_PROVIDER_KEY, sealed, verified.environment || null, userId, now, now);
  return { meta: getAccessMeta(db), redirectUrls: verified.redirectUrls };
}

/**
 * Removes the access: revokes every open session at the service (best effort;
 * a failure never stops the removal) and deletes all connections with their
 * accounts. Returns how many connections were deleted and revoked.
 */
export async function removeAccess(db: AccessDb,
  provider: BankProvider = createEnableBankingProvider()): Promise<{ removed: boolean; connections: number; revoked: number }> {
  if (!hasAccess(db)) return { removed: false, connections: 0, revoked: 0 };
  const creds = loadCredentials(db);
  const rows = db.prepare('SELECT session_ref_enc FROM budget_bank_connections WHERE revoked_at IS NULL AND session_ref_enc IS NOT NULL')
    .all() as { session_ref_enc: string }[];
  let revoked = 0;
  if (creds) {
    for (const row of rows) {
      const ref = openSecret(row.session_ref_enc);
      if (!ref.ok) continue;
      try {
        await provider.revokeSession(creds, ref.value);
        revoked += 1;
      } catch {
        // best effort (FA-024): the consent may already be gone at the service
      }
    }
  }
  const connections = withTx(db, () => {
    const count = (db.prepare('SELECT COUNT(*) AS n FROM budget_bank_connections').get() as { n: number }).n;
    db.prepare('DELETE FROM budget_bank_link_flows').run();
    db.prepare('DELETE FROM budget_bank_connections').run();
    db.prepare('DELETE FROM budget_bank_access WHERE id = 1').run();
    return count;
  });
  return { removed: true, connections, revoked };
}

/** How many connected accounts are private (warning before switching to shared, OP-09). */
export function countPrivateAccounts(db: AccessDb): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM budget_bank_accounts WHERE visibility = ?').get('private') as { n: number }).n;
}
