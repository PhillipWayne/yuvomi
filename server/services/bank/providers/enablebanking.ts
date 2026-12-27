/**
 * Module: bank - B1, the adapter for the Enable Banking API
 * Purpose: The ONLY code in Yuvomi that knows the API of the bank-data service:
 *          the JWT, the endpoints, the paging of transactions, the mapping of
 *          its answers onto the neutral format of ./types.ts and of its failures
 *          onto BankProviderError (Pflichtenheft "Äußere Schnittstelle").
 *
 * TRANSPORT (TE-007, NFA-014): the fetch built into Node, one AbortSignal.timeout
 * of 30 s per request (it covers the body as well), no automatic retry, no
 * redirects followed. The base URL is ENABLEBANKING_API_URL (default
 * https://api.enablebanking.com) and must be https:// - plain http only on a
 * loopback address, for the test double. With NODE_TLS_REJECT_UNAUTHORIZED=0 in
 * the process an https base URL is refused as well, so certificate checking
 * cannot be switched off for the bank. A refused base URL makes every call fail
 * with `unreachable` (the rest of Yuvomi keeps working, NFA-021) and is logged.
 *
 * SIGN-IN (TE-008): every request carries `Authorization: Bearer <JWT>`, RS256
 * over node:crypto, header kid = application id, claims iss enablebanking.com,
 * aud api.enablebanking.com, iat, exp = iat + 3600.
 *
 * TRANSACTIONS: only status BOOK is kept; the sign comes from
 * credit_debit_indicator (DBIT negative, CRDT positive, otherwise the sign the
 * amount carries); the counterparty is the creditor of a debit and the debtor of
 * a credit; pages are followed through continuation_key until the last one, and
 * the list is returned only when every page arrived (no half result, NFA-023).
 *
 * ERRORS, in this order: no answer (network, timeout, refused redirect) ->
 * unreachable; HTTP 429 or a rate-limit code -> rate_limited (with Retry-After);
 * a session code (expired, revoked, closed, unknown, wrong status) ->
 * consent_expired; an ASPSP code -> institution_unavailable; 401/403 ->
 * access_invalid; other 5xx -> unreachable; other 4xx -> rejected. A 2xx body
 * that is not the expected JSON -> unreachable.
 *
 * LOG (NFA-017, NFA-009): endpoint as a template (never an account or session id
 * of the service), HTTP status, reason, counts and duration. No amounts, names,
 * IBANs, remittance lines, service messages or secrets.
 *
 * Dependencies: node:crypto, server/logger.js, ./types.ts. Erasable TS syntax only.
 */

import { createPrivateKey, sign as cryptoSign } from 'node:crypto';
import type { KeyObject } from 'node:crypto';
import { createLogger } from '../../../logger.js';
import { BankProviderError } from './types.ts';
import type {
  BankCredentials, BankProvider, BankProviderErrorCode, Institution, ProviderAccount,
  ProviderSession, ProviderSessionState, ProviderTxn,
} from './types.ts';

export const DEFAULT_API_URL = 'https://api.enablebanking.com';
const REQUEST_TIMEOUT_MS = 30_000;
const JWT_LIFETIME_S = 3600;
const MAX_PAGES = 1000;
const REMITTANCE_MAX = 500;
const BALANCE_PRIORITY = ['CLBD', 'ITBD', 'XPCD'];

type Logger = {
  info: (msg: string, extra?: unknown) => void;
  warn: (msg: string, extra?: unknown) => void;
};
type Json = Record<string, unknown>;

type ProviderOptions = {
  /** Base URL; default ENABLEBANKING_API_URL, else the public API. */
  baseUrl?: string;
  /** Per-request limit in ms (30 s; tests shorten it). */
  timeoutMs?: number;
  logger?: Logger;
  /** Clock for the JWT, seconds since the epoch (tests). */
  nowSeconds?: () => number;
};

/* ------------------------------------------------------------------ base URL */

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host === '::1') return true;
  return /^127(\.\d{1,3}){3}$/.test(host);
}

/**
 * Checks a base URL against NFA-014 and returns it without trailing slash.
 * Throws an Error naming the rule when it is refused.
 */
export function checkApiBaseUrl(raw: string, env: NodeJS.ProcessEnv = process.env): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('ENABLEBANKING_API_URL is not a valid URL');
  }
  if (url.username || url.password) throw new Error('ENABLEBANKING_API_URL must not contain credentials');
  if (url.search || url.hash) throw new Error('ENABLEBANKING_API_URL must not contain a query or fragment');
  if (url.protocol === 'https:') {
    if (env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
      throw new Error('certificate checking is switched off (NODE_TLS_REJECT_UNAUTHORIZED=0)');
    }
  } else if (url.protocol !== 'http:' || !isLoopbackHost(url.hostname)) {
    throw new Error('ENABLEBANKING_API_URL must use https:// (plain http only on a loopback address)');
  }
  return url.href.replace(/\/+$/, '');
}

/* ----------------------------------------------------------------------- JWT */

function b64url(value: string | Buffer): string {
  return Buffer.from(value).toString('base64url');
}

function privateKeyOf(creds: BankCredentials): KeyObject {
  let key: KeyObject;
  try {
    key = createPrivateKey(String(creds.privateKeyPem ?? ''));
  } catch (cause) {
    throw new BankProviderError('access_invalid', { field: 'private_key', cause });
  }
  if (key.asymmetricKeyType !== 'rsa') throw new BankProviderError('access_invalid', { field: 'private_key' });
  return key;
}

/** RS256 JWT for one request (exported for the tests of the claims). */
export function buildJwt(creds: BankCredentials, nowSeconds: number): string {
  const applicationId = String(creds.applicationId ?? '').trim();
  if (!applicationId) throw new BankProviderError('access_invalid', { field: 'application_id' });
  const key = privateKeyOf(creds);
  const header = { typ: 'JWT', alg: 'RS256', kid: applicationId };
  const iat = Math.floor(nowSeconds);
  const payload = { iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat, exp: iat + JWT_LIFETIME_S };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = cryptoSign('RSA-SHA256', Buffer.from(input), key);
  return `${input}.${b64url(signature)}`;
}

/* -------------------------------------------------------------- error table */

const SESSION_ERRORS = new Set([
  'EXPIRED_SESSION', 'REVOKED_SESSION', 'CLOSED_SESSION', 'SESSION_DOES_NOT_EXIST',
  'WRONG_SESSION_STATUS', 'INVALID_SESSION',
]);
const RATE_ERRORS = new Set(['ASPSP_RATE_LIMIT_EXCEEDED', 'RATE_LIMIT_EXCEEDED', 'TOO_MANY_REQUESTS']);

function retryAfterOf(res: Response): string | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const value = raw.trim();
  if (/^\d{1,9}$/.test(value)) return value;
  if (value.length <= 64 && !Number.isNaN(Date.parse(value))) return value;
  return undefined;
}

/** Maps an HTTP status and the service's error code onto the table of the Pflichtenheft. */
export function classifyFailure(status: number, errorCode: string | null): BankProviderErrorCode {
  const code = (errorCode ?? '').toUpperCase();
  if (status === 429 || RATE_ERRORS.has(code)) return 'rate_limited';
  if (SESSION_ERRORS.has(code)) return 'consent_expired';
  if (code.startsWith('ASPSP_')) return 'institution_unavailable';
  if (status === 401 || status === 403) return 'access_invalid';
  if (status >= 500) return 'unreachable';
  return 'rejected';
}

/* ------------------------------------------------------------------- mapping */

function str(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function obj(value: unknown): Json | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Json : null;
}

function dateOf(value: unknown): string | null {
  const s = str(value);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
}

function cents(amount: unknown): number | null {
  const s = typeof amount === 'number' ? String(amount) : str(amount);
  if (s === null || !/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

function normaliseIban(value: unknown): string | null {
  const s = str(value);
  return s ? s.replace(/\s+/g, '').toUpperCase() : null;
}

function nameOf(party: unknown): string | null {
  return str(obj(party)?.name);
}

function remittanceOf(value: unknown): string | null {
  const lines = Array.isArray(value) ? value : [value];
  const joined = str(lines.filter((l) => typeof l === 'string').join(' '));
  return joined === null ? null : joined.slice(0, REMITTANCE_MAX);
}

/** One raw transaction -> ProviderTxn, or null when it is not booked or not usable. */
export function mapTransaction(raw: unknown): ProviderTxn | null {
  const t = obj(raw);
  if (!t || t.status !== 'BOOK') return null;
  const money = obj(t.transaction_amount);
  const amount = cents(money?.amount);
  const currency = str(money?.currency);
  const bookingDate = dateOf(t.booking_date) ?? dateOf(t.value_date);
  if (amount === null || !currency || !bookingDate) return null;
  const indicator = t.credit_debit_indicator;
  let amountCents = amount;
  if (indicator === 'DBIT') amountCents = -Math.abs(amount);
  else if (indicator === 'CRDT') amountCents = Math.abs(amount);
  const counterparty = indicator === 'CRDT' ? nameOf(t.debtor) : nameOf(t.creditor);
  return {
    entryReference: str(t.entry_reference),
    bookingDate,
    valueDate: dateOf(t.value_date),
    amountCents: amountCents === 0 ? 0 : amountCents,
    currency,
    counterparty,
    remittance: remittanceOf(t.remittance_information),
  };
}

function mapAccount(raw: unknown): ProviderAccount | null {
  const a = obj(raw);
  const accountRef = str(a?.uid);
  if (!a || !accountRef) return null;
  return {
    accountRef,
    iban: normaliseIban(obj(a.account_id)?.iban),
    name: str(a.name) ?? str(a.product) ?? str(a.details),
    currency: str(a.currency),
    cashAccountType: str(a.cash_account_type),
  };
}

function mapInstitution(raw: unknown): Institution | null {
  const a = obj(raw);
  const name = str(a?.name);
  if (!a || !name) return null;
  const validity = typeof a.maximum_consent_validity === 'number' ? a.maximum_consent_validity : null;
  return {
    name,
    country: str(a.country) ?? '',
    maxConsentDays: validity !== null && validity > 0 ? Math.floor(validity / 86_400) : null,
    sandbox: a.sandbox !== undefined && a.sandbox !== null && a.sandbox !== false,
  };
}

const SESSION_STATES: Record<string, ProviderSessionState> = {
  AUTHORIZED: 'active',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
  CLOSED: 'revoked',
  CANCELLED: 'revoked',
  INVALID: 'revoked',
};

function pickBalance(list: unknown[]): { amount: number; date: string | null } | null {
  for (const type of BALANCE_PRIORITY) {
    for (const item of list) {
      const b = obj(item);
      if (!b || b.balance_type !== type) continue;
      const amount = cents(obj(b.balance_amount)?.amount);
      if (amount === null) continue;
      return { amount: amount / 100, date: dateOf(b.reference_date) ?? dateOf(b.last_change_date_time) };
    }
  }
  return null;
}

/* ------------------------------------------------------------------- adapter */

type Call = {
  method: 'GET' | 'POST' | 'DELETE';
  /** Template for the log, e.g. `/accounts/{uid}/balances`. */
  endpoint: string;
  path: string;
  query?: Record<string, string>;
  body?: unknown;
};

/** Builds the Enable Banking adapter. */
export function createEnableBankingProvider(options: ProviderOptions = {}): BankProvider {
  const log: Logger = options.logger ?? createLogger('bank-provider');
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const nowSeconds = options.nowSeconds ?? (() => Date.now() / 1000);
  let baseUrl: string | null = null;
  try {
    baseUrl = checkApiBaseUrl(options.baseUrl ?? process.env.ENABLEBANKING_API_URL ?? DEFAULT_API_URL);
  } catch (err) {
    log.warn('base URL refused', {
      reason: 'unreachable', config: 'ENABLEBANKING_API_URL', detail: err instanceof Error ? err.message : null,
    });
  }

  function fail(call: Call, code: BankProviderErrorCode, started: number,
    extra: { status?: number; retryAfter?: string; cause?: unknown } = {}): never {
    log.warn('request failed', {
      method: call.method, endpoint: call.endpoint, status: extra.status ?? null,
      reason: code, ms: Date.now() - started,
    });
    throw new BankProviderError(code, extra);
  }

  async function request(creds: BankCredentials, call: Call): Promise<Json> {
    const started = Date.now();
    if (baseUrl === null) fail(call, 'unreachable', started);
    const jwt = buildJwt(creds, nowSeconds());
    const url = new URL(`${baseUrl}${call.path}`);
    for (const [k, v] of Object.entries(call.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Authorization: `Bearer ${jwt}`, Accept: 'application/json' };
    if (call.body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, {
        method: call.method,
        headers,
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (cause) {
      return fail(call, 'unreachable', started, { cause });
    }
    let parsed: unknown = null;
    try {
      parsed = text === '' ? {} : JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      const errorCode = typeof obj(parsed)?.error === 'string' ? String(obj(parsed)?.error) : null;
      const code = classifyFailure(res.status, errorCode);
      fail(call, code, started, {
        status: res.status, retryAfter: code === 'rate_limited' ? retryAfterOf(res) : undefined,
      });
    }
    const body = obj(parsed);
    if (!body) fail(call, 'unreachable', started, { status: res.status });
    return body;
  }

  const provider: BankProvider = {
    async verifyAccess(creds) {
      const app = await request(creds, { method: 'GET', endpoint: '/application', path: '/application' });
      const redirectUrls = Array.isArray(app.redirect_urls)
        ? app.redirect_urls.filter((u): u is string => typeof u === 'string') : [];
      return { environment: str(app.environment) ?? '', redirectUrls };
    },

    async listInstitutions(creds, country) {
      const body = await request(creds, {
        method: 'GET', endpoint: '/aspsps', path: '/aspsps', query: { country, psu_type: 'personal' },
      });
      const list = Array.isArray(body.aspsps) ? body.aspsps : [];
      const institutions = list.map(mapInstitution).filter((i): i is Institution => i !== null);
      log.info('institutions listed', { endpoint: '/aspsps', count: institutions.length });
      return institutions;
    },

    async startAuthorization(creds, a) {
      const body = await request(creds, {
        method: 'POST', endpoint: '/auth', path: '/auth',
        body: {
          access: { valid_until: a.validUntil },
          aspsp: { name: a.institution, country: 'DE' },
          state: a.state,
          redirect_url: a.redirectUrl,
          psu_type: 'personal',
        },
      });
      const url = str(body.url);
      if (!url) return fail({ method: 'POST', endpoint: '/auth', path: '/auth' }, 'unreachable', Date.now());
      return { url };
    },

    async createSession(creds, code) {
      const call: Call = { method: 'POST', endpoint: '/sessions', path: '/sessions', body: { code } };
      const body = await request(creds, call);
      const sessionRef = str(body.session_id);
      const validUntil = str(obj(body.access)?.valid_until);
      if (!sessionRef || !validUntil) return fail(call, 'unreachable', Date.now());
      const list = Array.isArray(body.accounts) ? body.accounts : [];
      const accounts = list.map(mapAccount).filter((a): a is ProviderAccount => a !== null);
      log.info('session created', { endpoint: '/sessions', accounts: accounts.length });
      return { sessionRef, validUntil, accounts };
    },

    async getSession(creds, sessionRef) {
      const body = await request(creds, {
        method: 'GET', endpoint: '/sessions/{id}', path: `/sessions/${encodeURIComponent(sessionRef)}`,
      });
      const status = str(body.status)?.toUpperCase() ?? '';
      const accountRefs = Array.isArray(body.accounts)
        ? body.accounts.filter((u): u is string => typeof u === 'string') : [];
      const session: ProviderSession = {
        state: SESSION_STATES[status] ?? 'pending',
        validUntil: str(obj(body.access)?.valid_until),
        accountRefs,
      };
      return session;
    },

    async getBookedBalance(creds, accountRef) {
      const body = await request(creds, {
        method: 'GET', endpoint: '/accounts/{uid}/balances',
        path: `/accounts/${encodeURIComponent(accountRef)}/balances`,
      });
      return pickBalance(Array.isArray(body.balances) ? body.balances : []);
    },

    async listBookedTransactions(creds, accountRef, q) {
      const endpoint = '/accounts/{uid}/transactions';
      const path = `/accounts/${encodeURIComponent(accountRef)}/transactions`;
      const query: Record<string, string> = {};
      if (q.longest) query.strategy = 'longest';
      else if (q.dateFrom) query.date_from = q.dateFrom;
      const out: ProviderTxn[] = [];
      const seenKeys = new Set<string>();
      let skipped = 0;
      let pages = 0;
      let continuationKey: string | null = null;
      do {
        if (pages >= MAX_PAGES) return fail({ method: 'GET', endpoint, path }, 'unreachable', Date.now());
        const pageQuery: Record<string, string> = continuationKey
          ? { ...query, continuation_key: continuationKey } : query;
        const body = await request(creds, { method: 'GET', endpoint, path, query: pageQuery });
        pages += 1;
        for (const raw of Array.isArray(body.transactions) ? body.transactions : []) {
          const txn = mapTransaction(raw);
          if (txn) out.push(txn);
          else skipped += 1;
        }
        continuationKey = str(body.continuation_key);
        if (continuationKey !== null) {
          if (seenKeys.has(continuationKey)) return fail({ method: 'GET', endpoint, path }, 'unreachable', Date.now());
          seenKeys.add(continuationKey);
        }
      } while (continuationKey !== null);
      log.info('transactions listed', { endpoint, pages, booked: out.length, skipped });
      return out;
    },

    async revokeSession(creds, sessionRef) {
      try {
        await request(creds, {
          method: 'DELETE', endpoint: '/sessions/{id}', path: `/sessions/${encodeURIComponent(sessionRef)}`,
        });
      } catch (err) {
        // A session that is already gone is what revoking wants.
        if (err instanceof BankProviderError && err.code === 'consent_expired') return;
        throw err;
      }
    },
  };
  return provider;
}
