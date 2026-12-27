/**
 * Modul: Bank-Integration - nachgebauter Vermittlungsdienst Enable Banking (TE-012)
 * Zweck: Ein node:http-Server auf freiem Loopback-Port, der die genutzten
 *        Endpunkte von Enable Banking so beantwortet, wie der Adapter
 *        server/services/bank/providers/enablebanking.ts sie erwartet. Er hält
 *        den Vertrag mit dem Dienst fest (Pflichtenheft R-09); kein Test braucht
 *        einen Dienst außerhalb des Arbeitsordners.
 *
 * WAS ER KANN:
 * - prüft bei jeder API-Anfrage den JWT (RS256 gegen den Testschlüssel, kid =
 *   Application-ID, iss, aud, iat, exp) und antwortet sonst 401;
 * - GET /application, GET /aspsps (Sparkassen, die Nicht-Sparkasse „Testbank“,
 *   die Mock-Bank der Testumgebung, dazu Institute, die country und psu_type
 *   herausfiltern), POST /auth mit einer Bankseite /fake-bank/authorize, die den
 *   Browser sofort mit code (oder error) zur redirect_url zurückschickt,
 *   POST /sessions (jede Session vergibt neue Kontokennungen), GET und DELETE
 *   /sessions/{id}, GET /accounts/{uid}/balances, GET /accounts/{uid}/transactions
 *   seitenweise über continuation_key, mit date_from und strategy=longest;
 * - Erneuern mit allen, einem Teil oder keinem Konto: grantNext(keys) bestimmt,
 *   welche Konten die nächste Session trägt;
 * - führt Buch über widerrufene Sessions (revokedSessions) und über jede
 *   Anfrage (requests, ohne Rumpf der Bankseite);
 * - simuliert jede Zeile der Fehlertabelle, einen Abbruch mitten in der Antwort,
 *   eine hängende Antwort, eine Umleitung, 429 mit Retry-After, eine leere Seite
 *   mit continuation_key und einen Dienst, der denselben Schlüssel wiederholt
 *   (failNext).
 *
 * Benutzung:
 *   const fake = await startFakeEnableBanking();
 *   process.env.ENABLEBANKING_API_URL = fake.url;   // oder baseUrl: fake.url
 *   ... fake.credentials als Haushaltszugang ...
 *   await fake.close();
 */
import { createServer } from 'node:http';
import { createVerify, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';

/**
 * @typedef {{ name: string, country: string, bic?: string, psu_types: string[],
 *   maximum_consent_validity: number, sandbox: null | { users: { username: string, password: string }[] },
 *   beta: boolean }} FakeInstitution
 * @typedef {{ entry_reference?: string | null, status: string, credit_debit_indicator?: string,
 *   transaction_amount: { amount: string, currency: string }, booking_date?: string, value_date?: string,
 *   creditor?: { name: string } | null, debtor?: { name: string } | null,
 *   remittance_information?: string[] }} FakeTxn
 * @typedef {{ balance_type: string, balance_amount: { amount: string, currency: string },
 *   reference_date?: string, last_change_date_time?: string, name?: string }} FakeBalance
 * @typedef {{ key: string, iban: string | null, name: string, currency: string, cashAccountType: string,
 *   balances: FakeBalance[], transactions: FakeTxn[] }} FakeAccount
 * @typedef {'application' | 'aspsps' | 'auth' | 'sessions' | 'session' | 'balances' | 'transactions'
 *   | 'authorize' | '*'} FakeEndpoint
 * @typedef {'server_error' | 'unavailable' | 'aspsp_error' | 'unauthorized' | 'forbidden'
 *   | 'session_expired' | 'session_revoked' | 'session_unknown' | 'rate_limited' | 'bad_request'
 *   | 'not_found' | 'invalid_json' | 'drop' | 'hang' | 'redirect' | 'empty_page' | 'repeat_key'} FakeFailure
 * @typedef {{ endpoint: FakeEndpoint, kind: FakeFailure, page?: number, status?: number,
 *   error?: string, retryAfter?: string, times?: number }} FailRule
 * @typedef {{ method: string, path: string, endpoint: string, query: Record<string, string>,
 *   headers: string[], authorization: string | null, body: unknown }} FakeRequest
 * @typedef {{ id: string, status: string, validUntil: string, aspsp: { name: string, country: string },
 *   accounts: { uid: string, key: string }[], created: string }} FakeSession
 */

export const FAKE_APPLICATION_NAME = 'Yuvomi Testanwendung';

/** @type {FakeInstitution[]} */
export const FAKE_INSTITUTIONS = [
  { name: 'Sparkasse KölnBonn', country: 'DE', bic: 'COLSDE33XXX', psu_types: ['personal', 'business'], maximum_consent_validity: 15_552_000, sandbox: null, beta: false },
  { name: 'Stadtsparkasse München', country: 'DE', bic: 'SSKMDEMMXXX', psu_types: ['personal'], maximum_consent_validity: 7_776_000, sandbox: null, beta: false },
  { name: 'Kreissparkasse Köln', country: 'DE', bic: 'COKSDE33XXX', psu_types: ['personal'], maximum_consent_validity: 15_552_000, sandbox: null, beta: false },
  { name: 'Hamburger Sparkasse', country: 'DE', bic: 'HASPDEHHXXX', psu_types: ['personal'], maximum_consent_validity: 15_552_000, sandbox: null, beta: false },
  { name: 'Testbank', country: 'DE', bic: 'TESTDEXXXXX', psu_types: ['personal'], maximum_consent_validity: 7_776_000, sandbox: null, beta: false },
  { name: 'Mock ASPSP', country: 'DE', psu_types: ['personal'], maximum_consent_validity: 15_552_000, sandbox: { users: [{ username: 'mock-user', password: 'mock-pass' }] }, beta: false },
  { name: 'Firmenkundenbank', country: 'DE', psu_types: ['business'], maximum_consent_validity: 7_776_000, sandbox: null, beta: false },
  { name: 'Nordea', country: 'FI', psu_types: ['personal'], maximum_consent_validity: 15_552_000, sandbox: null, beta: false },
];

/** Test merchants and IBANs, so log checks know what must never appear (NFA-017). */
export const FAKE_SECRETS_IN_DATA = ['REWE Markt GmbH', 'Arbeitgeber GmbH', 'Streamingdienst', 'Bäckerei Schmidt', 'Gehalt November', 'DE89370400440532013000', 'DE02120300000000202051'];

/** @returns {FakeAccount[]} */
export function defaultFakeAccounts() {
  return [
    {
      key: 'giro', iban: 'DE89 3704 0044 0532 0130 00', name: 'Girokonto', currency: 'EUR', cashAccountType: 'CACC',
      balances: [
        { balance_type: 'XPCD', balance_amount: { amount: '1200.00', currency: 'EUR' }, reference_date: '2026-12-02' },
        { balance_type: 'ITBD', balance_amount: { amount: '1180.50', currency: 'EUR' }, reference_date: '2026-12-02' },
        { balance_type: 'CLBD', balance_amount: { amount: '1234.56', currency: 'EUR' }, reference_date: '2026-12-01' },
      ],
      transactions: [
        { entry_reference: 'TX-001', status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '42.17', currency: 'EUR' }, booking_date: '2026-11-02', value_date: '2026-11-02', creditor: { name: 'REWE Markt GmbH' }, debtor: { name: 'Erika Mustermann' }, remittance_information: ['REWE SAGT DANKE', '  12345  '] },
        { entry_reference: 'TX-002', status: 'BOOK', credit_debit_indicator: 'CRDT', transaction_amount: { amount: '2500.00', currency: 'EUR' }, booking_date: '2026-11-28', value_date: '2026-11-30', creditor: { name: 'Erika Mustermann' }, debtor: { name: 'Arbeitgeber GmbH' }, remittance_information: ['Gehalt November'] },
        { status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '9.99', currency: 'EUR' }, booking_date: '2026-11-15', value_date: '2026-11-15', creditor: { name: 'Streamingdienst' }, remittance_information: ['Abo'] },
        { entry_reference: null, status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '9.99', currency: 'EUR' }, booking_date: '2026-11-15', value_date: '2026-11-15', creditor: { name: 'Streamingdienst' }, remittance_information: ['Abo'] },
        { entry_reference: 'TX-005', status: 'PDNG', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '15.00', currency: 'EUR' }, booking_date: '2026-12-03', creditor: { name: 'Tankstelle' } },
        { entry_reference: 'TX-006', status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '0.29', currency: 'EUR' }, booking_date: '2026-12-01', creditor: { name: 'Bäckerei Schmidt' } },
        { entry_reference: 'TX-007', status: 'CNCL', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '77.00', currency: 'EUR' }, booking_date: '2026-11-20', creditor: { name: 'Storniert' } },
        { entry_reference: 'TX-008', status: 'BOOK', transaction_amount: { amount: '-5.00', currency: 'EUR' }, booking_date: '2026-12-02', value_date: '2026-12-02', remittance_information: [] },
      ],
    },
    {
      key: 'joint', iban: 'DE02120300000000202051', name: 'Gemeinschaftskonto', currency: 'EUR', cashAccountType: 'CACC',
      balances: [
        { balance_type: 'XPCD', balance_amount: { amount: '0.00', currency: 'EUR' } },
        { balance_type: 'ITBD', balance_amount: { amount: '-45.10', currency: 'EUR' }, last_change_date_time: '2026-12-02T08:15:00Z' },
      ],
      transactions: [
        { entry_reference: 'J-1', status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '120.00', currency: 'EUR' }, booking_date: '2026-11-05', creditor: { name: 'Stadtwerke' }, remittance_information: ['Abschlag Strom'] },
        { entry_reference: 'J-2', status: 'BOOK', credit_debit_indicator: 'CRDT', transaction_amount: { amount: '74.90', currency: 'EUR' }, booking_date: '2026-11-06', debtor: { name: 'Max Mustermann' }, remittance_information: ['Anteil Strom'] },
      ],
    },
    {
      key: 'savings', iban: 'DE02500105170137075030', name: 'Tagesgeld', currency: 'EUR', cashAccountType: 'SVGS',
      balances: [{ balance_type: 'XPCD', balance_amount: { amount: '5000.00', currency: 'EUR' }, reference_date: '2026-12-01' }],
      transactions: [],
    },
    {
      key: 'card', iban: null, name: 'Kreditkarte', currency: 'EUR', cashAccountType: 'CARD',
      balances: [{ balance_type: 'OTHR', balance_amount: { amount: '-300.00', currency: 'EUR' } }],
      transactions: [],
    },
    {
      key: 'usd', iban: 'DE75512108001245126199', name: 'Dollarkonto', currency: 'USD', cashAccountType: 'CACC',
      balances: [], transactions: [],
    },
  ];
}

const FAILURES = /** @type {Record<Exclude<FakeFailure, 'invalid_json' | 'drop' | 'hang' | 'redirect' | 'empty_page' | 'repeat_key'>, [number, string | null]>} */ ({
  server_error: [500, 'INTERNAL_SERVER_ERROR'],
  unavailable: [503, null],
  aspsp_error: [500, 'ASPSP_ERROR'],
  unauthorized: [401, 'UNAUTHORIZED_ACCESS'],
  forbidden: [403, 'ACCESS_DENIED'],
  session_expired: [401, 'EXPIRED_SESSION'],
  session_revoked: [401, 'REVOKED_SESSION'],
  session_unknown: [404, 'SESSION_DOES_NOT_EXIST'],
  rate_limited: [429, 'ASPSP_RATE_LIMIT_EXCEEDED'],
  bad_request: [400, 'WRONG_REQUEST_PARAMETERS'],
  not_found: [404, 'NOT_FOUND'],
});

/** @param {string} value */
function b64urlJson(value) {
  return JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
}

/**
 * Prüft den JWT; liefert null, wenn er gilt, sonst den Grund (nur für Tests).
 * @param {string | undefined} header
 * @param {{ publicKeyPem: string, applicationId: string, nowSeconds: number }} expected
 */
export function checkFakeJwt(header, expected) {
  const match = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(header ?? '');
  if (!match) return 'missing';
  const [, h, p, s] = match;
  let head;
  let claims;
  try {
    head = b64urlJson(h);
    claims = b64urlJson(p);
  } catch {
    return 'malformed';
  }
  if (head.alg !== 'RS256' || head.typ !== 'JWT') return 'alg';
  if (head.kid !== expected.applicationId) return 'kid';
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${h}.${p}`);
  if (!verifier.verify(expected.publicKeyPem, Buffer.from(s, 'base64url'))) return 'signature';
  if (claims.iss !== 'enablebanking.com' || claims.aud !== 'api.enablebanking.com') return 'claims';
  if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)) return 'claims';
  if (claims.iat > expected.nowSeconds + 60 || claims.exp <= expected.nowSeconds) return 'time';
  if (claims.exp - claims.iat > 86_400) return 'lifetime';
  return null;
}

/**
 * @typedef {{ id: string, state: string, redirectUrl: string, aspsp: { name: string, country: string },
 *   validUntil: string, deny: boolean }} FakeAuthorization
 * @typedef {{ baseUrl: string, applicationId: string, publicKeyPem: string,
 *   environment: string, redirectUrls: string[], pageSize: number, consentDays: number,
 *   accounts: FakeAccount[], institutions: FakeInstitution[], nextGrant: string[] | null, denyNext: boolean,
 *   failRules: FailRule[], requests: FakeRequest[], revokedSessions: string[],
 *   sessions: Map<string, FakeSession>, uids: Map<string, { sessionId: string, key: string }>,
 *   authorizations: Map<string, FakeAuthorization>, codes: Map<string, FakeAuthorization>,
 *   continuation: Map<string, { uid: string, offset: number }> }} FakeContext
 * @typedef {import('node:http').ServerResponse} Res
 */

/**
 * @param {Res} res
 * @param {number} status
 * @param {unknown} body
 * @param {Record<string, string>} [headers]
 */
function send(res, status, body, headers = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), ...headers });
  res.end(text);
}

/**
 * Fehlerantwort im Format des Dienstes: { code, message, error, detail }.
 * @param {Res} res
 * @param {number} status
 * @param {string} code
 * @param {Record<string, string>} [headers]
 */
function sendError(res, status, code, headers) {
  send(res, status, { code: status, message: 'Fake failure of the test double', error: code, detail: null }, headers);
}

/**
 * Nimmt die erste passende eingeplante Störung aus der Liste.
 * @param {FakeContext} ctx
 * @param {string} endpoint
 * @param {number} page
 */
function takeFailure(ctx, endpoint, page) {
  const i = ctx.failRules.findIndex((r) => (r.endpoint === endpoint || r.endpoint === '*')
    && (r.page === undefined || r.page === page));
  if (i < 0) return null;
  const rule = ctx.failRules[i];
  rule.times = (rule.times ?? 1) - 1;
  if (rule.times <= 0) ctx.failRules.splice(i, 1);
  return rule;
}

/**
 * Führt eine eingeplante Störung aus; true, wenn die Anfrage damit erledigt ist.
 * empty_page und repeat_key formen nur die Umsatzseite um (handleAccount).
 * @param {FakeContext} ctx
 * @param {FailRule} rule
 * @param {Res} res
 */
function applyFailure(ctx, rule, res) {
  if (rule.kind === 'empty_page' || rule.kind === 'repeat_key') return false;
  if (rule.kind === 'hang') return true;
  if (rule.kind === 'drop') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 4096 });
    res.write('{"transactions":[{"entry_reference":"partial",');
    setTimeout(() => res.socket?.destroy(), 20);
    return true;
  }
  if (rule.kind === 'redirect') {
    // Ziel ist eine Antwort, die gelingen würde: nur wer der Umleitung nicht folgt, scheitert.
    res.writeHead(302, { Location: `${ctx.baseUrl}/application` });
    res.end();
    return true;
  }
  if (rule.kind === 'invalid_json') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('<html>not json</html>');
    return true;
  }
  const [status, code] = FAILURES[rule.kind];
  const httpStatus = rule.status ?? status;
  const headers = rule.retryAfter ? { 'Retry-After': rule.retryAfter } : undefined;
  const serviceCode = rule.error ?? code;
  if (serviceCode === null) {
    res.writeHead(httpStatus, { 'Content-Type': 'text/plain', ...headers });
    res.end('Service Unavailable');
  } else {
    sendError(res, httpStatus, serviceCode, headers);
  }
  return true;
}

const INVALID_BODY = Symbol('invalid body');

/** @param {import('node:http').IncomingMessage} req */
async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return INVALID_BODY;
  }
}

/**
 * Die Bankseite: schickt den Browser sofort mit code oder error zurück.
 * @param {FakeContext} ctx
 * @param {URL} url
 * @param {Res} res
 */
function handleAuthorizePage(ctx, url, res) {
  const auth = ctx.authorizations.get(url.searchParams.get('authorization_id') ?? '');
  if (!auth) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('unknown authorization');
    return;
  }
  ctx.authorizations.delete(auth.id);
  const target = new URL(auth.redirectUrl);
  target.searchParams.set('state', auth.state);
  if (auth.deny) {
    target.searchParams.set('error', 'access_denied');
    target.searchParams.set('error_description', 'User cancelled the authorization');
  } else {
    const code = randomBytes(16).toString('hex');
    ctx.codes.set(code, auth);
    target.searchParams.set('code', code);
  }
  res.writeHead(302, { Location: target.href });
  res.end();
}

/**
 * POST /auth
 * @param {FakeContext} ctx
 * @param {any} b
 * @param {Res} res
 */
function handleAuth(ctx, b, res) {
  const institution = ctx.institutions.find((i) => i.name === b?.aspsp?.name && i.country === b?.aspsp?.country);
  const validUntil = typeof b?.access?.valid_until === 'string' ? Date.parse(b.access.valid_until) : NaN;
  const redirectOk = typeof b?.redirect_url === 'string'
    && (ctx.redirectUrls.length === 0 || ctx.redirectUrls.includes(b.redirect_url));
  if (!institution) return sendError(res, 404, 'ASPSP_NOT_FOUND');
  if (!redirectOk) return sendError(res, 400, 'REDIRECT_URI_NOT_ALLOWED');
  if (Number.isNaN(validUntil) || validUntil <= Date.now() || typeof b.state !== 'string' || b.psu_type !== 'personal') {
    return sendError(res, 422, 'WRONG_REQUEST_PARAMETERS');
  }
  const id = randomUUID();
  ctx.authorizations.set(id, {
    id, state: b.state, redirectUrl: b.redirect_url, aspsp: { name: institution.name, country: institution.country },
    validUntil: new Date(validUntil).toISOString(), deny: ctx.denyNext,
  });
  ctx.denyNext = false;
  send(res, 200, { url: `${ctx.baseUrl}/fake-bank/authorize?authorization_id=${id}`, authorization_id: id, psu_id_hash: 'fake-psu' });
}

/**
 * POST /sessions: tauscht den code einmalig gegen eine Session mit neuen Kontokennungen.
 * @param {FakeContext} ctx
 * @param {any} b
 * @param {Res} res
 */
function handleCreateSession(ctx, b, res) {
  const code = typeof b?.code === 'string' ? b.code : '';
  const auth = ctx.codes.get(code);
  if (!auth) return sendError(res, 400, 'WRONG_AUTHORIZATION_CODE');
  ctx.codes.delete(code);
  const granted = ctx.accounts.filter((a) => ctx.nextGrant === null || ctx.nextGrant.includes(a.key));
  ctx.nextGrant = null;
  const id = randomUUID();
  const maxValid = Date.now() + ctx.consentDays * 86_400_000;
  const validUntil = new Date(Math.min(Date.parse(auth.validUntil), maxValid)).toISOString();
  /** @type {FakeSession} */
  const session = { id, status: 'AUTHORIZED', validUntil, aspsp: auth.aspsp, accounts: [], created: new Date().toISOString() };
  for (const account of granted) {
    const uid = randomUUID();
    ctx.uids.set(uid, { sessionId: id, key: account.key });
    session.accounts.push({ uid, key: account.key });
  }
  ctx.sessions.set(id, session);
  send(res, 200, {
    session_id: id,
    accounts: granted.map((a, i) => ({
      uid: session.accounts[i].uid,
      account_id: a.iban ? { iban: a.iban } : { other: { identification: 'card-1', scheme_name: 'OTHR' } },
      name: a.name,
      product: a.cashAccountType === 'CACC' ? 'Privatgirokonto' : 'Sonstiges',
      cash_account_type: a.cashAccountType,
      currency: a.currency,
      identification_hash: `hash-${a.key}`,
    })),
    aspsp: auth.aspsp,
    psu_type: 'personal',
    access: { valid_until: validUntil },
  });
}

/**
 * GET und DELETE /sessions/{id}; DELETE führt Buch in revokedSessions.
 * @param {FakeContext} ctx
 * @param {string} method
 * @param {string} id
 * @param {Res} res
 */
function handleSession(ctx, method, id, res) {
  const session = ctx.sessions.get(id);
  if (!session) return sendError(res, 404, 'SESSION_DOES_NOT_EXIST');
  if (method === 'DELETE') {
    if (session.status === 'REVOKED') return sendError(res, 400, 'REVOKED_SESSION');
    session.status = 'REVOKED';
    ctx.revokedSessions.push(id);
    return send(res, 200, { message: 'OK' });
  }
  const expired = session.status === 'AUTHORIZED' && Date.parse(session.validUntil) <= Date.now();
  send(res, 200, {
    status: expired ? 'EXPIRED' : session.status,
    accounts: session.accounts.map((a) => a.uid),
    aspsp: session.aspsp,
    psu_type: 'personal',
    access: { valid_until: session.validUntil },
    created: session.created,
  });
}

/**
 * Zustand einer Session für Kontoabrufe: null wenn nutzbar, sonst Fehlercode des Dienstes.
 * @param {FakeSession | undefined} session
 */
function sessionProblem(session) {
  if (!session) return 'SESSION_DOES_NOT_EXIST';
  if (session.status === 'REVOKED') return 'REVOKED_SESSION';
  if (session.status === 'EXPIRED' || Date.parse(session.validUntil) <= Date.now()) return 'EXPIRED_SESSION';
  return null;
}

/**
 * GET /accounts/{uid}/transactions: eine Seite, Folgeschlüssel als continuation_key.
 * @param {FakeContext} ctx
 * @param {string} uid
 * @param {FakeAccount} account
 * @param {URL} url
 * @param {Res} res
 * @param {FailRule | null} quirk
 */
function sendTransactionPage(ctx, uid, account, url, res, quirk) {
  let offset = 0;
  const key = url.searchParams.get('continuation_key');
  if (key) {
    const entry = ctx.continuation.get(key);
    if (!entry || entry.uid !== uid) return sendError(res, 400, 'WRONG_CONTINUATION_KEY');
    if (quirk?.kind !== 'repeat_key') ctx.continuation.delete(key);
    offset = entry.offset;
  }
  if (quirk?.kind === 'repeat_key' || quirk?.kind === 'empty_page') {
    // repeat_key: der Dienst nennt immer wieder denselben Schlüssel (der Adapter darf nicht
    // endlos folgen); empty_page: leere Seite, die Daten folgen erst auf der nächsten.
    const next = quirk.kind === 'repeat_key' && key ? key : randomBytes(12).toString('base64url');
    ctx.continuation.set(next, { uid, offset });
    return send(res, 200, { transactions: [], continuation_key: next });
  }
  const dateFrom = url.searchParams.get('date_from');
  const longest = url.searchParams.get('strategy') === 'longest';
  const all = account.transactions.filter((t) => longest || !dateFrom || (t.booking_date ?? '') >= dateFrom);
  const page = all.slice(offset, offset + ctx.pageSize);
  /** @type {string | null} */
  let next = null;
  if (offset + ctx.pageSize < all.length) {
    next = randomBytes(12).toString('base64url');
    ctx.continuation.set(next, { uid, offset: offset + ctx.pageSize });
  }
  send(res, 200, { transactions: page, continuation_key: next });
}

/**
 * GET /accounts/{uid}/balances und /transactions.
 * @param {FakeContext} ctx
 * @param {string} uid
 * @param {string} kind
 * @param {URL} url
 * @param {Res} res
 * @param {FailRule | null} quirk
 */
function handleAccount(ctx, uid, kind, url, res, quirk) {
  const ref = ctx.uids.get(uid);
  if (!ref) return sendError(res, 404, 'ACCOUNT_DOES_NOT_EXIST');
  const problem = sessionProblem(ctx.sessions.get(ref.sessionId));
  if (problem) return sendError(res, 401, problem);
  const account = ctx.accounts.find((a) => a.key === ref.key);
  if (!account) return sendError(res, 404, 'ACCOUNT_DOES_NOT_EXIST');
  if (kind === 'balances') return send(res, 200, { balances: account.balances });
  sendTransactionPage(ctx, uid, account, url, res, quirk);
}

/**
 * @param {string} method
 * @param {string} path
 * @returns {string | null}
 */
function endpointOf(method, path) {
  if (path === '/application' && method === 'GET') return 'application';
  if (path === '/aspsps' && method === 'GET') return 'aspsps';
  if (path === '/auth' && method === 'POST') return 'auth';
  if (path === '/sessions' && method === 'POST') return 'sessions';
  if (/^\/sessions\/[^/]+$/.test(path) && (method === 'GET' || method === 'DELETE')) return 'session';
  if (/^\/accounts\/[^/]+\/balances$/.test(path) && method === 'GET') return 'balances';
  if (/^\/accounts\/[^/]+\/transactions$/.test(path) && method === 'GET') return 'transactions';
  if (path === '/fake-bank/authorize' && method === 'GET') return 'authorize';
  return null;
}

/**
 * Seitennummer eines Umsatzabrufs: 1 ohne continuation_key, sonst Position der Seite (0: unbekannt).
 * @param {FakeContext} ctx
 * @param {URL} url
 */
function transactionPage(ctx, url) {
  const key = url.searchParams.get('continuation_key');
  if (!key) return 1;
  const entry = ctx.continuation.get(key);
  return entry ? Math.floor(entry.offset / ctx.pageSize) + 1 : 0;
}

/**
 * Eine Anfrage: protokollieren, Störung, JWT, Endpunkt.
 * @param {FakeContext} ctx
 * @param {import('node:http').IncomingMessage} req
 * @param {Res} res
 */
async function handle(ctx, req, res) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const method = req.method ?? 'GET';
  const endpoint = endpointOf(method, url.pathname);
  const body = endpoint === 'authorize' ? undefined : await readBody(req);
  ctx.requests.push({
    method, path: url.pathname, endpoint: endpoint ?? 'unknown',
    query: Object.fromEntries(url.searchParams), headers: Object.keys(req.headers),
    authorization: req.headers.authorization ?? null, body,
  });
  if (!endpoint) return sendError(res, 404, 'NOT_FOUND');
  const rule = takeFailure(ctx, endpoint, endpoint === 'transactions' ? transactionPage(ctx, url) : 1);
  if (rule && applyFailure(ctx, rule, res)) return;
  if (endpoint === 'authorize') return handleAuthorizePage(ctx, url, res);
  const jwtProblem = checkFakeJwt(req.headers.authorization, {
    publicKeyPem: ctx.publicKeyPem, applicationId: ctx.applicationId, nowSeconds: Math.floor(Date.now() / 1000),
  });
  if (jwtProblem) return sendError(res, 401, 'UNAUTHORIZED_ACCESS');
  if (body === INVALID_BODY) return sendError(res, 400, 'WRONG_REQUEST_PARAMETERS');
  const parts = url.pathname.split('/');
  switch (endpoint) {
    case 'application':
      return send(res, 200, {
        name: FAKE_APPLICATION_NAME, description: null, kid: ctx.applicationId, environment: ctx.environment,
        redirect_urls: ctx.redirectUrls, active: true, countries: ['DE'], services: ['AIS'],
      });
    case 'aspsps': {
      const country = url.searchParams.get('country');
      const psuType = url.searchParams.get('psu_type');
      const list = ctx.institutions.filter((i) => (!country || i.country === country)
        && (!psuType || i.psu_types.includes(psuType)));
      return send(res, 200, { aspsps: list.map((i) => ({ ...i, logo: `https://enablebanking.invalid/logo/${encodeURIComponent(i.name)}.svg` })) });
    }
    case 'auth':
      return handleAuth(ctx, body, res);
    case 'sessions':
      return handleCreateSession(ctx, body, res);
    case 'session':
      return handleSession(ctx, method, decodeURIComponent(parts[2]), res);
    default:
      return handleAccount(ctx, decodeURIComponent(parts[2]), endpoint, url, res, rule);
  }
}

/**
 * Die Steuerung der Attrappe für die Tests.
 * @param {FakeContext} ctx
 * @param {string} privateKeyPem
 * @param {() => Promise<void>} close
 */
function controller(ctx, privateKeyPem, close) {
  return {
    url: ctx.baseUrl,
    applicationId: ctx.applicationId,
    privateKeyPem,
    publicKeyPem: ctx.publicKeyPem,
    credentials: { applicationId: ctx.applicationId, privateKeyPem },
    requests: ctx.requests,
    revokedSessions: ctx.revokedSessions,
    /** Konten, die die Person bei der Bank hat. @param {FakeAccount[]} accounts */
    setAccounts(accounts) { ctx.accounts = accounts; },
    /** @param {string} key @param {FakeTxn[]} transactions */
    setTransactions(key, transactions) {
      const account = ctx.accounts.find((a) => a.key === key);
      if (!account) throw new Error(`unknown fake account ${key}`);
      account.transactions = transactions;
    },
    /** @param {string[]} urls */
    setRedirectUrls(urls) { ctx.redirectUrls = [...urls]; },
    /** @param {string} environment */
    setEnvironment(environment) { ctx.environment = environment; },
    /** @param {number} size */
    setPageSize(size) { ctx.pageSize = size; },
    /**
     * Welche Konten (key) die nächste Session trägt; null = alle, [] = keines.
     * @param {string[] | null} keys
     */
    grantNext(keys) { ctx.nextGrant = keys === null ? null : [...keys]; },
    /** Die nächste Freigabe wird bei der Bank abgelehnt (Rücksprung mit error). */
    denyNextAuthorization() { ctx.denyNext = true; },
    /** @param {FailRule} rule */
    failNext(rule) { ctx.failRules.push({ ...rule }); },
    clearFailures() { ctx.failRules.length = 0; },
    /** @param {string} sessionId */
    expireSession(sessionId) {
      const session = ctx.sessions.get(sessionId);
      if (!session) throw new Error('unknown fake session');
      session.status = 'EXPIRED';
    },
    /** @param {string} sessionId */
    session(sessionId) { return ctx.sessions.get(sessionId) ?? null; },
    sessionIds() { return [...ctx.sessions.keys()]; },
    /** @param {string} sessionId */
    isRevoked(sessionId) { return ctx.revokedSessions.includes(sessionId); },
    /**
     * Folgt der Weiterleitung von POST /auth wie ein Browser bis zum Rücksprung
     * und liefert dessen Parameter.
     * @param {string} authUrl
     */
    async authorize(authUrl) {
      const res = await fetch(authUrl, { redirect: 'manual' });
      const location = res.headers.get('location');
      if (res.status !== 302 || !location) throw new Error(`fake bank answered ${res.status}`);
      const back = new URL(location);
      return {
        redirectUrl: `${back.origin}${back.pathname}`,
        state: back.searchParams.get('state'),
        code: back.searchParams.get('code'),
        error: back.searchParams.get('error'),
      };
    },
    /** Anfragen an einen Endpunkt (siehe FakeEndpoint). @param {string} endpoint */
    requestsTo(endpoint) { return ctx.requests.filter((r) => r.endpoint === endpoint); },
    close,
  };
}

/**
 * Startet die Attrappe auf 127.0.0.1 und einem freien Port.
 * @param {{ applicationId?: string, environment?: string, redirectUrls?: string[], pageSize?: number,
 *   accounts?: FakeAccount[], institutions?: FakeInstitution[], consentDays?: number }} [opts]
 */
export async function startFakeEnableBanking(opts = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();
  /** @type {FakeContext} */
  const ctx = {
    baseUrl: '',
    applicationId: opts.applicationId ?? randomUUID(),
    publicKeyPem: publicKey,
    environment: opts.environment ?? 'SANDBOX',
    redirectUrls: [...(opts.redirectUrls ?? [])],
    pageSize: opts.pageSize ?? 3,
    consentDays: opts.consentDays ?? 90,
    accounts: opts.accounts ?? defaultFakeAccounts(),
    institutions: opts.institutions ?? FAKE_INSTITUTIONS,
    nextGrant: null,
    denyNext: false,
    failRules: [],
    requests: [],
    revokedSessions: [],
    sessions: new Map(),
    uids: new Map(),
    authorizations: new Map(),
    codes: new Map(),
    continuation: new Map(),
  };
  const server = createServer((req, res) => {
    handle(ctx, req, res).catch(() => {
      if (!res.headersSent) sendError(res, 500, 'FAKE_FAILURE');
      else res.destroy();
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  ctx.baseUrl = `http://127.0.0.1:${address.port}`;
  return controller(ctx, privateKey, async () => {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  });
}
