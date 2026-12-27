/**
 * Module: bank - the neutral contract between the bank-data service adapter (B1)
 *         and every other part of the bank integration
 * Purpose: BankProvider is what the rest of Yuvomi may call; BankProviderError is
 *          the only failure it may see. Nothing here knows a URL, a field name or
 *          an error string of the service: those live in ./enablebanking.ts alone
 *          (Pflichtenheft "Dienst-Adapter (B1) <-> übrige Bausteine", NFA-025).
 *          A second service is a second adapter behind the same interface; rules,
 *          matching, limits, statistics, visibility and storage stay as they are.
 *
 * MONEY: amounts of transactions are whole cents with sign (debit negative), the
 * balance is euros as the bank reports it (rounded to cents). Dates are
 * `YYYY-MM-DD`, points in time ISO-8601 as the service sends them.
 *
 * Dependencies: none. Erasable TS syntax only.
 */

/** The household's access to the service (decrypted only for the call). */
export type BankCredentials = {
  applicationId: string;
  privateKeyPem: string;
};

export type Institution = {
  name: string;
  country: string;
  /** Longest consent the institution grants, in whole days (null: not reported). */
  maxConsentDays: number | null;
  /** True for the test banks of the service's sandbox. */
  sandbox: boolean;
};

export type ProviderAccount = {
  /** Account id inside ONE session; a new session hands out new ones. */
  accountRef: string;
  /** Normalised IBAN (upper case, no spaces) or null when the bank sends none. */
  iban: string | null;
  name: string | null;
  currency: string | null;
  /** ISO 20022 cash account type, e.g. `CACC` for a current account. */
  cashAccountType: string | null;
};

export type ProviderTxn = {
  entryReference: string | null;
  bookingDate: string;
  valueDate: string | null;
  /** Whole cents, negative for a debit. */
  amountCents: number;
  currency: string;
  /** Payee of a debit, payer of a credit. */
  counterparty: string | null;
  /** Remittance lines joined by a space, at most 500 characters. */
  remittance: string | null;
};

export type ProviderSessionState = 'active' | 'pending' | 'expired' | 'revoked';

export type ProviderSession = {
  state: ProviderSessionState;
  validUntil: string | null;
  accountRefs: string[];
};

/*
 * Written as properties with function types: the restore scanner of the lint
 * (FLOATING-JOB) reads `name(` in a type as a call.
 */
export type BankProvider = {
  verifyAccess: (creds: BankCredentials) => Promise<{ environment: string; redirectUrls: string[] }>;
  listInstitutions: (creds: BankCredentials, country: 'DE') => Promise<Institution[]>;
  startAuthorization: (creds: BankCredentials, a: {
    institution: string; redirectUrl: string; state: string; validUntil: string;
  }) => Promise<{ url: string }>;
  createSession: (creds: BankCredentials, code: string) => Promise<{
    sessionRef: string; validUntil: string; accounts: ProviderAccount[];
  }>;
  getSession: (creds: BankCredentials, sessionRef: string) => Promise<ProviderSession>;
  getBookedBalance: (creds: BankCredentials, accountRef: string) => Promise<{ amount: number; date: string | null } | null>;
  listBookedTransactions: (creds: BankCredentials, accountRef: string,
    q: { dateFrom?: string; longest?: boolean }) => Promise<ProviderTxn[]>;
  revokeSession: (creds: BankCredentials, sessionRef: string) => Promise<void>;
};

export type BankProviderErrorCode =
  | 'unreachable'
  | 'access_invalid'
  | 'consent_expired'
  | 'rate_limited'
  | 'institution_unavailable'
  | 'rejected';

export const BANK_PROVIDER_ERROR_CODES: readonly BankProviderErrorCode[] = Object.freeze([
  'unreachable', 'access_invalid', 'consent_expired', 'rate_limited', 'institution_unavailable', 'rejected',
]);

const MESSAGES: Record<BankProviderErrorCode, string> = {
  unreachable: 'The bank data service is not reachable.',
  access_invalid: 'The household access to the bank data service is invalid.',
  consent_expired: 'The bank consent has expired or was revoked.',
  rate_limited: 'The bank data service limits the number of requests.',
  institution_unavailable: 'The bank is not available at the moment.',
  rejected: 'The bank data service rejected the request.',
};

/**
 * The one failure of a BankProvider. `message` is a fixed English sentence per
 * code and never carries text of the service; `status` is the HTTP status when
 * there was an answer (for the log, NFA-017); `retryAfter` is the service's
 * Retry-After value (seconds or an HTTP date) on `rate_limited`; `field` names
 * the part of the household access that is unusable when that is known locally
 * (a private key that does not parse).
 */
export class BankProviderError extends Error {
  code: BankProviderErrorCode;
  status?: number;
  retryAfter?: string;
  field?: 'application_id' | 'private_key';

  constructor(code: BankProviderErrorCode, opts: {
    status?: number; retryAfter?: string; field?: 'application_id' | 'private_key'; cause?: unknown;
  } = {}) {
    super(MESSAGES[code], opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'BankProviderError';
    this.code = code;
    if (opts.status !== undefined) this.status = opts.status;
    if (opts.retryAfter !== undefined) this.retryAfter = opts.retryAfter;
    if (opts.field !== undefined) this.field = opts.field;
  }
}
