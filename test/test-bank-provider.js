/**
 * Modul: Bank-Integration - Suite provider (B1 Dienst-Adapter, B2 Institutsliste)
 * Zweck: Prüft den Adapter server/services/bank/providers/enablebanking.ts gegen
 *        die Attrappe test/fake-enablebanking.js: jeden genutzten Endpunkt, die
 *        Seiten der Umsätze, Vorzeichen, nur gebuchte Umsätze, jede Zeile der
 *        Fehlertabelle des Pflichtenhefts, keine Wiederholung, die Basisadresse
 *        (NFA-014), den JWT (TE-008), die Protokolle (NFA-017), die Liste der
 *        angebotenen Banken (NFA-025) und dass kein anderer Code die API kennt.
 * Ausführen: npm run test:bank-provider
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import {
  DEFAULT_API_URL, buildJwt, checkApiBaseUrl, classifyFailure, createEnableBankingProvider, mapTransaction,
} from '../server/services/bank/providers/enablebanking.ts';
import { BANK_PROVIDER_ERROR_CODES, BankProviderError } from '../server/services/bank/providers/types.ts';
import {
  OFFERED_BANKS, filterInstitutions, isOfferedInstitution, listOfferedInstitutions,
} from '../server/services/bank/institutions.ts';
import {
  FAKE_INSTITUTIONS, FAKE_SECRETS_IN_DATA, checkFakeJwt, startFakeEnableBanking,
} from './fake-enablebanking.js';
import { PUBLIC_DIR, appSources } from './app-sources.js';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const CALLBACK = 'https://yuvomi.example/api/v1/budget/bank/callback';

/** @type {{ level: string, msg: string, extra: unknown }[]} */
const logs = [];
const logger = {
  /** @param {string} msg @param {unknown} [extra] */
  info: (msg, extra) => { logs.push({ level: 'info', msg, extra }); },
  /** @param {string} msg @param {unknown} [extra] */
  warn: (msg, extra) => { logs.push({ level: 'warn', msg, extra }); },
};

/** @type {Awaited<ReturnType<typeof startFakeEnableBanking>>} */
let fake;
/** @type {ReturnType<typeof createEnableBankingProvider>} */
let provider;
/** Kennungen des Dienstes, die nie im Protokoll stehen dürfen. */
const serviceIds = new Set();

function validUntil(days = 90) {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

/**
 * Verbindet wie B5: Weiterleitung holen, Bankseite durchlaufen, code tauschen.
 * @param {string[] | null} [grant]
 */
async function connect(grant = null) {
  fake.grantNext(grant);
  const { url } = await provider.startAuthorization(fake.credentials, {
    institution: 'Sparkasse KölnBonn', redirectUrl: CALLBACK, state: 'a'.repeat(64), validUntil: validUntil(),
  });
  const back = await fake.authorize(url);
  assert.ok(back.code, 'the fake bank returns a code');
  const session = await provider.createSession(fake.credentials, String(back.code));
  serviceIds.add(session.sessionRef);
  for (const a of session.accounts) serviceIds.add(a.accountRef);
  return session;
}

/**
 * Erwartet einen BankProviderError mit Code (und optional Status).
 * @param {Promise<unknown>} promise
 * @param {string} code
 * @param {number | null} [status]
 */
async function rejectsWith(promise, code, status) {
  /** @type {BankProviderError | null} */
  let caught = null;
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof BankProviderError, `expected BankProviderError, got ${String(err)}`);
    caught = err;
  }
  assert.ok(caught, `expected rejection with ${code}`);
  assert.equal(caught.code, code);
  if (status !== undefined) assert.equal(caught.status, status ?? undefined);
  return caught;
}

async function closedPort() {
  const srv = createServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (srv.address());
  await new Promise((resolve) => srv.close(() => resolve(undefined)));
  return port;
}

before(async () => {
  fake = await startFakeEnableBanking({ redirectUrls: [CALLBACK] });
  serviceIds.add(fake.applicationId);
  provider = createEnableBankingProvider({ baseUrl: fake.url, logger });
});

after(async () => {
  await fake?.close();
});

describe('base URL (NFA-014)', () => {
  test('https is accepted, the default is the public API', () => {
    assert.equal(DEFAULT_API_URL, 'https://api.enablebanking.com');
    assert.equal(checkApiBaseUrl(DEFAULT_API_URL, {}), 'https://api.enablebanking.com');
    assert.equal(checkApiBaseUrl('https://eb.example.org/base/', {}), 'https://eb.example.org/base');
  });

  test('plain http only on loopback', () => {
    for (const ok of ['http://127.0.0.1:4000', 'http://127.8.9.10', 'http://localhost:9', 'http://[::1]:8080']) {
      assert.doesNotThrow(() => checkApiBaseUrl(ok, {}), ok);
    }
    for (const bad of ['http://api.enablebanking.com', 'http://192.168.1.10', 'http://10.0.0.1:80',
      'http://127.0.0.1.example.com', 'http://localhost.evil.test', 'ftp://127.0.0.1', 'file:///etc/passwd',
      'not a url', 'https://user:pw@api.enablebanking.com', 'https://api.enablebanking.com/?x=1']) {
      assert.throws(() => checkApiBaseUrl(bad, {}), /ENABLEBANKING_API_URL/, bad);
    }
  });

  test('certificate checking cannot be switched off for https', () => {
    assert.throws(() => checkApiBaseUrl(DEFAULT_API_URL, { NODE_TLS_REJECT_UNAUTHORIZED: '0' }), /certificate/);
    assert.doesNotThrow(() => checkApiBaseUrl('http://127.0.0.1:1', { NODE_TLS_REJECT_UNAUTHORIZED: '0' }));
  });

  test('a refused http address makes every call fail as unreachable without any request', async () => {
    const before = fake.requests.length;
    /** @type {{ msg: string, extra: unknown }[]} */
    const own = [];
    const refused = createEnableBankingProvider({
      baseUrl: 'http://api.enablebanking.com',
      logger: { info: () => {}, warn: (msg, extra) => { own.push({ msg, extra }); } },
    });
    await rejectsWith(refused.verifyAccess(fake.credentials), 'unreachable', null);
    await rejectsWith(refused.listBookedTransactions(fake.credentials, 'x', { longest: true }), 'unreachable', null);
    assert.equal(fake.requests.length, before);
    assert.equal(own[0].msg, 'base URL refused');
  });

  test('ENABLEBANKING_API_URL from the environment is used', async () => {
    const saved = process.env.ENABLEBANKING_API_URL;
    process.env.ENABLEBANKING_API_URL = fake.url;
    try {
      const fromEnv = createEnableBankingProvider({ logger });
      const app = await fromEnv.verifyAccess(fake.credentials);
      assert.equal(app.environment, 'SANDBOX');
    } finally {
      if (saved === undefined) delete process.env.ENABLEBANKING_API_URL;
      else process.env.ENABLEBANKING_API_URL = saved;
    }
  });
});

describe('JWT (TE-008)', () => {
  test('RS256 with kid, iss, aud, iat and exp = iat + 3600', () => {
    const jwt = buildJwt(fake.credentials, 1_800_000_000);
    const [h, p] = jwt.split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));
    assert.deepEqual(header, { typ: 'JWT', alg: 'RS256', kid: fake.applicationId });
    assert.deepEqual(claims, { iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: 1_800_000_000, exp: 1_800_003_600 });
    assert.equal(checkFakeJwt(`Bearer ${jwt}`, {
      publicKeyPem: fake.publicKeyPem, applicationId: fake.applicationId, nowSeconds: 1_800_000_010,
    }), null);
  });

  test('every request carries a JWT the fake accepts, and no browser or person headers', async () => {
    await provider.verifyAccess(fake.credentials);
    const last = fake.requests.at(-1);
    assert.ok(last?.authorization?.startsWith('Bearer '));
    assert.equal(checkFakeJwt(last?.authorization ?? undefined, {
      publicKeyPem: fake.publicKeyPem, applicationId: fake.applicationId, nowSeconds: Math.floor(Date.now() / 1000),
    }), null);
    for (const name of last?.headers ?? []) {
      assert.ok(!name.startsWith('psu-'), `no PSU header (${name})`);
      assert.notEqual(name, 'x-forwarded-for');
      assert.notEqual(name, 'cookie');
    }
  });

  test('an unusable key or application id fails as access_invalid before any request', async () => {
    const before = fake.requests.length;
    const badKey = await rejectsWith(provider.verifyAccess({ applicationId: fake.applicationId, privateKeyPem: 'nope' }), 'access_invalid');
    assert.equal(badKey.field, 'private_key');
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    const notRsa = await rejectsWith(provider.verifyAccess({ applicationId: fake.applicationId, privateKeyPem: ec.privateKey }), 'access_invalid');
    assert.equal(notRsa.field, 'private_key');
    const noId = await rejectsWith(provider.verifyAccess({ applicationId: ' ', privateKeyPem: fake.privateKeyPem }), 'access_invalid');
    assert.equal(noId.field, 'application_id');
    assert.equal(fake.requests.length, before);
  });
});

describe('endpoints', () => {
  test('GET /application: environment and registered redirect URLs', async () => {
    const app = await provider.verifyAccess(fake.credentials);
    assert.deepEqual(app, { environment: 'SANDBOX', redirectUrls: [CALLBACK] });
    assert.equal(fake.requests.at(-1)?.path, '/application');
  });

  test('GET /aspsps?country=DE&psu_type=personal maps the institutions', async () => {
    const list = await provider.listInstitutions(fake.credentials, 'DE');
    const req = fake.requests.at(-1);
    assert.equal(req?.path, '/aspsps');
    assert.deepEqual(req?.query, { country: 'DE', psu_type: 'personal' });
    const names = list.map((i) => i.name);
    assert.ok(names.includes('Testbank'));
    assert.ok(!names.includes('Nordea'), 'country filter');
    assert.ok(!names.includes('Firmenkundenbank'), 'psu_type filter');
    const koeln = list.find((i) => i.name === 'Sparkasse KölnBonn');
    assert.deepEqual(koeln, { name: 'Sparkasse KölnBonn', country: 'DE', maxConsentDays: 180, sandbox: false });
    assert.equal(list.find((i) => i.name === 'Mock ASPSP')?.sandbox, true);
  });

  test('POST /auth sends institution, redirect URL, state, validity; the bank returns code and state', async () => {
    const until = validUntil(30);
    const { url } = await provider.startAuthorization(fake.credentials, {
      institution: 'Stadtsparkasse München', redirectUrl: CALLBACK, state: 'state-123', validUntil: until,
    });
    const req = fake.requests.at(-1);
    assert.equal(req?.method, 'POST');
    assert.equal(req?.path, '/auth');
    assert.deepEqual(req?.body, {
      access: { valid_until: until }, aspsp: { name: 'Stadtsparkasse München', country: 'DE' },
      state: 'state-123', redirect_url: CALLBACK, psu_type: 'personal',
    });
    const back = await fake.authorize(url);
    assert.equal(back.redirectUrl, CALLBACK);
    assert.equal(back.state, 'state-123');
    assert.match(String(back.code), /^[0-9a-f]{32}$/);
  });

  test('a cancelled authorization comes back with error and state, without code', async () => {
    fake.denyNextAuthorization();
    const { url } = await provider.startAuthorization(fake.credentials, {
      institution: 'Sparkasse KölnBonn', redirectUrl: CALLBACK, state: 'state-deny', validUntil: validUntil(),
    });
    const back = await fake.authorize(url);
    assert.deepEqual([back.state, back.code, back.error], ['state-deny', null, 'access_denied']);
  });

  test('POST /sessions: new session with the granted accounts; a code works once', async () => {
    fake.grantNext(null);
    const { url } = await provider.startAuthorization(fake.credentials, {
      institution: 'Sparkasse KölnBonn', redirectUrl: CALLBACK, state: 's', validUntil: validUntil(),
    });
    const { code } = await fake.authorize(url);
    const session = await provider.createSession(fake.credentials, String(code));
    serviceIds.add(session.sessionRef);
    session.accounts.forEach((a) => serviceIds.add(a.accountRef));
    assert.deepEqual(fake.requests.at(-1)?.body, { code });
    assert.ok(Date.parse(session.validUntil) > Date.now());
    assert.deepEqual(session.accounts.map(({ accountRef: _ref, ...rest }) => rest), [
      { iban: 'DE89370400440532013000', name: 'Girokonto', currency: 'EUR', cashAccountType: 'CACC' },
      { iban: 'DE02120300000000202051', name: 'Gemeinschaftskonto', currency: 'EUR', cashAccountType: 'CACC' },
      { iban: 'DE02500105170137075030', name: 'Tagesgeld', currency: 'EUR', cashAccountType: 'SVGS' },
      { iban: null, name: 'Kreditkarte', currency: 'EUR', cashAccountType: 'CARD' },
      { iban: 'DE75512108001245126199', name: 'Dollarkonto', currency: 'USD', cashAccountType: 'CACC' },
    ]);
    await rejectsWith(provider.createSession(fake.credentials, String(code)), 'rejected', 400);
  });

  test('GET /sessions/{id}: active, expired, revoked', async () => {
    const a = await connect();
    assert.deepEqual(await provider.getSession(fake.credentials, a.sessionRef), {
      state: 'active', validUntil: a.validUntil, accountRefs: a.accounts.map((x) => x.accountRef),
    });
    assert.equal(fake.requests.at(-1)?.path, `/sessions/${a.sessionRef}`);
    const b = await connect();
    fake.expireSession(b.sessionRef);
    assert.equal((await provider.getSession(fake.credentials, b.sessionRef)).state, 'expired');
    const c = await connect();
    await provider.revokeSession(fake.credentials, c.sessionRef);
    assert.equal((await provider.getSession(fake.credentials, c.sessionRef)).state, 'revoked');
  });

  test('GET /accounts/{uid}/balances: CLBD before ITBD before XPCD, none -> null', async () => {
    const s = await connect();
    const [giro, joint, savings, card] = s.accounts;
    assert.deepEqual(await provider.getBookedBalance(fake.credentials, giro.accountRef), { amount: 1234.56, date: '2026-12-01' });
    assert.equal(fake.requests.at(-1)?.path, `/accounts/${giro.accountRef}/balances`);
    assert.deepEqual(await provider.getBookedBalance(fake.credentials, joint.accountRef), { amount: -45.1, date: '2026-12-02' });
    assert.deepEqual(await provider.getBookedBalance(fake.credentials, savings.accountRef), { amount: 5000, date: '2026-12-01' });
    assert.equal(await provider.getBookedBalance(fake.credentials, card.accountRef), null);
  });

  test('GET /accounts/{uid}/transactions with strategy=longest follows every page', async () => {
    const s = await connect();
    const giro = s.accounts[0];
    const before = fake.requests.length;
    const txns = await provider.listBookedTransactions(fake.credentials, giro.accountRef, { longest: true });
    const pages = fake.requests.slice(before);
    assert.equal(pages.length, 3, 'eight transactions, three per page');
    for (const p of pages) {
      assert.equal(p.path, `/accounts/${giro.accountRef}/transactions`);
      assert.equal(p.query.strategy, 'longest');
      assert.equal(p.query.date_from, undefined);
    }
    assert.equal(pages[0].query.continuation_key, undefined);
    assert.ok(pages[1].query.continuation_key);
    assert.ok(pages[2].query.continuation_key);
    assert.notEqual(pages[1].query.continuation_key, pages[2].query.continuation_key);

    // only BOOK: TX-005 (PDNG) and TX-007 (CNCL) are gone
    assert.deepEqual(txns.map((t) => t.entryReference), ['TX-001', 'TX-002', null, null, 'TX-006', 'TX-008']);
    assert.deepEqual(txns[0], {
      entryReference: 'TX-001', bookingDate: '2026-11-02', valueDate: '2026-11-02', amountCents: -4217,
      currency: 'EUR', counterparty: 'REWE Markt GmbH', remittance: 'REWE SAGT DANKE 12345',
    });
    // CRDT positive, counterparty is the debtor
    assert.deepEqual(txns[1], {
      entryReference: 'TX-002', bookingDate: '2026-11-28', valueDate: '2026-11-30', amountCents: 250000,
      currency: 'EUR', counterparty: 'Arbeitgeber GmbH', remittance: 'Gehalt November',
    });
    // two equal transactions without entry_reference stay two
    assert.deepEqual(txns[2], txns[3]);
    assert.equal(txns[2].amountCents, -999);
    assert.equal(txns[4].amountCents, -29, 'cents without float drift');
    assert.equal(txns[4].valueDate, null);
    assert.equal(txns[4].remittance, null);
    // no indicator: the sign of the amount stays
    assert.deepEqual([txns[5].amountCents, txns[5].counterparty, txns[5].remittance], [-500, null, null]);
  });

  test('GET /accounts/{uid}/transactions with date_from', async () => {
    const s = await connect();
    const before = fake.requests.length;
    const txns = await provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { dateFrom: '2026-11-20' });
    const req = fake.requests[before];
    assert.equal(req.query.date_from, '2026-11-20');
    assert.equal(req.query.strategy, undefined);
    assert.deepEqual(txns.map((t) => t.entryReference), ['TX-002', 'TX-006', 'TX-008']);
  });

  test('page size 1: every page is followed', async () => {
    fake.setPageSize(1);
    try {
      const s = await connect();
      const joint = s.accounts[1];
      const before = fake.requests.length;
      const txns = await provider.listBookedTransactions(fake.credentials, joint.accountRef, { longest: true });
      assert.equal(fake.requests.length - before, 2);
      assert.deepEqual(txns.map((t) => [t.entryReference, t.amountCents, t.counterparty]), [
        ['J-1', -12000, 'Stadtwerke'], ['J-2', 7490, 'Max Mustermann'],
      ]);
    } finally {
      fake.setPageSize(3);
    }
  });

  test('an empty page with continuation_key is followed', async () => {
    const s = await connect();
    fake.failNext({ endpoint: 'transactions', kind: 'empty_page', page: 2 });
    const before = fake.requests.length;
    const txns = await provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true });
    assert.equal(fake.requests.length - before, 4, 'three pages plus the empty one');
    assert.equal(txns.length, 6);
  });

  test('a repeated continuation_key is not followed forever', async () => {
    const s = await connect();
    fake.failNext({ endpoint: 'transactions', kind: 'repeat_key', times: 50 });
    const before = fake.requests.length;
    await rejectsWith(provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true }), 'unreachable', null);
    assert.equal(fake.requests.length - before, 2);
    fake.clearFailures();
  });

  test('DELETE /sessions/{id}: the fake keeps book; revoking twice is quiet', async () => {
    const one = await connect();
    const two = await connect();
    await provider.revokeSession(fake.credentials, one.sessionRef);
    assert.equal(fake.requests.at(-1)?.method, 'DELETE');
    assert.equal(fake.requests.at(-1)?.path, `/sessions/${one.sessionRef}`);
    assert.ok(fake.isRevoked(one.sessionRef));
    assert.ok(!fake.isRevoked(two.sessionRef), 'only the named session');
    await provider.revokeSession(fake.credentials, one.sessionRef);
    assert.equal(fake.revokedSessions.filter((id) => id === one.sessionRef).length, 1);
    await rejectsWith(provider.getBookedBalance(fake.credentials, one.accounts[0].accountRef), 'consent_expired', 401);
    assert.ok(await provider.getBookedBalance(fake.credentials, two.accounts[0].accountRef));
  });
});

describe('renewal: each session hands out new account ids', () => {
  test('all, part of and none of the accounts', async () => {
    const first = await connect(['giro', 'joint']);
    const all = await connect(['giro', 'joint']);
    const part = await connect(['giro']);
    const none = await connect([]);
    assert.deepEqual(all.accounts.map((a) => a.iban), first.accounts.map((a) => a.iban));
    for (const [i, acc] of all.accounts.entries()) assert.notEqual(acc.accountRef, first.accounts[i].accountRef);
    assert.deepEqual(part.accounts.map((a) => a.iban), ['DE89370400440532013000']);
    assert.notEqual(part.accounts[0].accountRef, first.accounts[0].accountRef);
    assert.deepEqual(none.accounts, []);
    assert.equal(new Set([first, all, part, none].map((s) => s.sessionRef)).size, 4);
    // the old session works until it is revoked, then its ids fail
    assert.ok(await provider.getBookedBalance(fake.credentials, first.accounts[0].accountRef));
    await provider.revokeSession(fake.credentials, first.sessionRef);
    await rejectsWith(provider.getBookedBalance(fake.credentials, first.accounts[0].accountRef), 'consent_expired');
    assert.ok(await provider.getBookedBalance(fake.credentials, part.accounts[0].accountRef));
  });
});

describe('error table', () => {
  test('the classification follows the table', () => {
    assert.equal(classifyFailure(500, null), 'unreachable');
    assert.equal(classifyFailure(503, 'INTERNAL_SERVER_ERROR'), 'unreachable');
    assert.equal(classifyFailure(401, 'UNAUTHORIZED_ACCESS'), 'access_invalid');
    assert.equal(classifyFailure(403, null), 'access_invalid');
    assert.equal(classifyFailure(401, 'EXPIRED_SESSION'), 'consent_expired');
    assert.equal(classifyFailure(400, 'REVOKED_SESSION'), 'consent_expired');
    assert.equal(classifyFailure(404, 'SESSION_DOES_NOT_EXIST'), 'consent_expired');
    assert.equal(classifyFailure(429, null), 'rate_limited');
    assert.equal(classifyFailure(400, 'ASPSP_RATE_LIMIT_EXCEEDED'), 'rate_limited');
    assert.equal(classifyFailure(500, 'ASPSP_ERROR'), 'institution_unavailable');
    assert.equal(classifyFailure(400, 'ASPSP_TIMEOUT'), 'institution_unavailable');
    assert.equal(classifyFailure(400, 'WRONG_REQUEST_PARAMETERS'), 'rejected');
    assert.equal(classifyFailure(404, null), 'rejected');
    assert.deepEqual([...BANK_PROVIDER_ERROR_CODES].sort(),
      ['access_invalid', 'consent_expired', 'institution_unavailable', 'rate_limited', 'rejected', 'unreachable']);
  });

  test('unreachable: network error, timeout, 5xx without institution, no JSON, redirect', async () => {
    const down = createEnableBankingProvider({ baseUrl: `http://127.0.0.1:${await closedPort()}`, logger });
    await rejectsWith(down.verifyAccess(fake.credentials), 'unreachable', null);

    const slow = createEnableBankingProvider({ baseUrl: fake.url, logger, timeoutMs: 300 });
    fake.failNext({ endpoint: 'aspsps', kind: 'hang' });
    await rejectsWith(slow.listInstitutions(fake.credentials, 'DE'), 'unreachable', null);

    fake.failNext({ endpoint: 'application', kind: 'server_error' });
    await rejectsWith(provider.verifyAccess(fake.credentials), 'unreachable', 500);
    fake.failNext({ endpoint: 'auth', kind: 'unavailable' });
    await rejectsWith(provider.startAuthorization(fake.credentials, {
      institution: 'Sparkasse KölnBonn', redirectUrl: CALLBACK, state: 's', validUntil: validUntil(),
    }), 'unreachable', 503);
    fake.failNext({ endpoint: 'application', kind: 'invalid_json' });
    await rejectsWith(provider.verifyAccess(fake.credentials), 'unreachable', 200);
    fake.failNext({ endpoint: 'application', kind: 'redirect' });
    await rejectsWith(provider.verifyAccess(fake.credentials), 'unreachable', null);
  });

  test('unreachable: connection lost in the middle of paging leaves no half result', async () => {
    const s = await connect();
    fake.failNext({ endpoint: 'transactions', kind: 'drop', page: 2 });
    const before = fake.requests.length;
    await rejectsWith(provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true }), 'unreachable', null);
    assert.equal(fake.requests.length - before, 2, 'page 1 arrived, page 2 broke off');
    // a repeated fetch gets everything
    const again = await provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true });
    assert.equal(again.length, 6);
  });

  test('no automatic retry', async () => {
    const s = await connect();
    for (const kind of /** @type {const} */ (['server_error', 'rate_limited', 'aspsp_error'])) {
      fake.failNext({ endpoint: 'balances', kind });
      const before = fake.requests.length;
      await assert.rejects(provider.getBookedBalance(fake.credentials, s.accounts[0].accountRef), BankProviderError);
      assert.equal(fake.requests.length - before, 1, kind);
    }
  });

  test('access_invalid: 401 and 403 on the JWT, unknown application', async () => {
    fake.failNext({ endpoint: 'application', kind: 'unauthorized' });
    await rejectsWith(provider.verifyAccess(fake.credentials), 'access_invalid', 401);
    fake.failNext({ endpoint: 'aspsps', kind: 'forbidden' });
    await rejectsWith(provider.listInstitutions(fake.credentials, 'DE'), 'access_invalid', 403);
    await rejectsWith(provider.verifyAccess({ ...fake.credentials, applicationId: 'unknown-app' }), 'access_invalid', 401);
    const other = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    await rejectsWith(provider.verifyAccess({ ...fake.credentials, privateKeyPem: other.privateKey }), 'access_invalid', 401);
  });

  test('consent_expired: expired, revoked or unknown session', async () => {
    const s = await connect();
    fake.expireSession(s.sessionRef);
    await rejectsWith(provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true }), 'consent_expired', 401);
    await rejectsWith(provider.getBookedBalance(fake.credentials, s.accounts[0].accountRef), 'consent_expired', 401);
    const t = await connect();
    fake.failNext({ endpoint: 'transactions', kind: 'session_revoked' });
    await rejectsWith(provider.listBookedTransactions(fake.credentials, t.accounts[0].accountRef, { longest: true }), 'consent_expired', 401);
    fake.failNext({ endpoint: 'balances', kind: 'session_expired' });
    await rejectsWith(provider.getBookedBalance(fake.credentials, t.accounts[0].accountRef), 'consent_expired', 401);
    await rejectsWith(provider.getSession(fake.credentials, 'no-such-session'), 'consent_expired', 404);
  });

  test('rate_limited: 429 with and without Retry-After', async () => {
    const s = await connect();
    fake.failNext({ endpoint: 'transactions', kind: 'rate_limited', retryAfter: '120' });
    const withSeconds = await rejectsWith(provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true }), 'rate_limited', 429);
    assert.equal(withSeconds.retryAfter, '120');
    const date = 'Wed, 23 Dec 2026 18:00:00 GMT';
    fake.failNext({ endpoint: 'balances', kind: 'rate_limited', retryAfter: date });
    const withDate = await rejectsWith(provider.getBookedBalance(fake.credentials, s.accounts[0].accountRef), 'rate_limited', 429);
    assert.equal(withDate.retryAfter, date);
    fake.failNext({ endpoint: 'balances', kind: 'rate_limited' });
    const without = await rejectsWith(provider.getBookedBalance(fake.credentials, s.accounts[0].accountRef), 'rate_limited', 429);
    assert.equal(without.retryAfter, undefined);
    fake.failNext({ endpoint: 'balances', kind: 'rate_limited', retryAfter: 'soon, maybe' });
    const garbage = await rejectsWith(provider.getBookedBalance(fake.credentials, s.accounts[0].accountRef), 'rate_limited', 429);
    assert.equal(garbage.retryAfter, undefined);
  });

  test('institution_unavailable: an error of the bank (ASPSP)', async () => {
    const s = await connect();
    fake.failNext({ endpoint: 'transactions', kind: 'aspsp_error', page: 2 });
    await rejectsWith(provider.listBookedTransactions(fake.credentials, s.accounts[0].accountRef, { longest: true }), 'institution_unavailable', 500);
    fake.failNext({ endpoint: 'sessions', kind: 'aspsp_error', status: 400, error: 'ASPSP_TIMEOUT' });
    await rejectsWith(provider.createSession(fake.credentials, 'any'), 'institution_unavailable', 400);
  });

  test('rejected: other 4xx', async () => {
    fake.failNext({ endpoint: 'aspsps', kind: 'bad_request' });
    await rejectsWith(provider.listInstitutions(fake.credentials, 'DE'), 'rejected', 400);
    await rejectsWith(provider.getBookedBalance(fake.credentials, 'no-such-account'), 'rejected', 404);
    await rejectsWith(provider.startAuthorization(fake.credentials, {
      institution: 'Sparkasse KölnBonn', redirectUrl: 'https://not-registered.example/cb', state: 's', validUntil: validUntil(),
    }), 'rejected', 400);
    await rejectsWith(provider.startAuthorization(fake.credentials, {
      institution: 'Sparkasse KölnBonn', redirectUrl: CALLBACK, state: 's', validUntil: '2000-01-01T00:00:00Z',
    }), 'rejected', 422);
  });

  test('the error message is fixed English text without service content', async () => {
    fake.failNext({ endpoint: 'application', kind: 'bad_request' });
    const err = await rejectsWith(provider.verifyAccess(fake.credentials), 'rejected', 400);
    assert.equal(err.message, 'The bank data service rejected the request.');
    assert.doesNotMatch(err.message, /WRONG_REQUEST_PARAMETERS|Fake/);
  });
});

describe('mapping details', () => {
  test('only BOOK, the sign from credit_debit_indicator', () => {
    const base = { transaction_amount: { amount: '12.30', currency: 'EUR' }, booking_date: '2026-12-01' };
    assert.equal(mapTransaction({ ...base, status: 'PDNG', credit_debit_indicator: 'DBIT' }), null);
    assert.equal(mapTransaction({ ...base, credit_debit_indicator: 'DBIT' }), null, 'no status is not booked');
    assert.equal(mapTransaction({ ...base, status: 'BOOK', credit_debit_indicator: 'DBIT' })?.amountCents, -1230);
    assert.equal(mapTransaction({ ...base, status: 'BOOK', credit_debit_indicator: 'CRDT' })?.amountCents, 1230);
    assert.equal(mapTransaction({ ...base, transaction_amount: { amount: '-12.30', currency: 'EUR' }, status: 'BOOK', credit_debit_indicator: 'CRDT' })?.amountCents, 1230);
    assert.equal(mapTransaction({ ...base, transaction_amount: { amount: '12.30', currency: 'EUR' }, status: 'BOOK', credit_debit_indicator: 'DBIT' })?.amountCents, -1230);
    assert.equal(mapTransaction({ ...base, transaction_amount: { amount: 'abc', currency: 'EUR' }, status: 'BOOK' }), null);
    assert.equal(mapTransaction({ status: 'BOOK', transaction_amount: { amount: '1.00', currency: 'EUR' } }), null, 'no date');
    assert.equal(mapTransaction({ ...base, status: 'BOOK', remittance_information: ['x'.repeat(700)] })?.remittance?.length, 500);
  });
});

describe('B2 institution list (NFA-025)', () => {
  const list = FAKE_INSTITUTIONS.map((i) => ({
    name: i.name, country: i.country, maxConsentDays: 180, sandbox: i.sandbox !== null,
  }));

  test('only Sparkassen, plus the mock bank of the sandbox', () => {
    assert.deepEqual(filterInstitutions(list).map((i) => i.name), [
      'Hamburger Sparkasse', 'Kreissparkasse Köln', 'Mock ASPSP', 'Sparkasse KölnBonn', 'Stadtsparkasse München',
    ]);
    const production = list.map((i) => ({ ...i, sandbox: false }));
    assert.ok(!filterInstitutions(production).some((i) => i.name === 'Mock ASPSP'));
    assert.ok(!isOfferedInstitution(list, 'Testbank'));
    assert.ok(isOfferedInstitution(list, 'Kreissparkasse Köln'));
    assert.ok(!isOfferedInstitution(list, 'Nordea'), 'only German institutions');
  });

  test('a further bank needs one entry in OFFERED_BANKS and nothing else', () => {
    const banks = [...OFFERED_BANKS, { key: 'testbank', match: /^testbank$/i }];
    assert.ok(isOfferedInstitution(list, 'Testbank', banks));
    assert.ok(filterInstitutions(list, { banks }).some((i) => i.name === 'Testbank'));
  });

  test('search ignores case and accents, duplicates are dropped', () => {
    assert.deepEqual(filterInstitutions(list, { q: 'koln' }).map((i) => i.name), ['Kreissparkasse Köln', 'Sparkasse KölnBonn']);
    assert.deepEqual(filterInstitutions(list, { q: 'KREIS köln' }).map((i) => i.name), ['Kreissparkasse Köln']);
    assert.deepEqual(filterInstitutions(list, { q: 'testbank' }), []);
    assert.equal(filterInstitutions([...list, list[0]]).length, 5);
  });

  test('through the adapter against the fake', async () => {
    const offered = await listOfferedInstitutions(provider, fake.credentials, { q: 'sparkasse' });
    assert.deepEqual(offered.map((i) => i.name), [
      'Hamburger Sparkasse', 'Kreissparkasse Köln', 'Sparkasse KölnBonn', 'Stadtsparkasse München',
    ]);
  });
});

describe('log (NFA-017)', () => {
  test('only ids, counts, reason, HTTP status - no data, names, IBANs, service ids or secrets', () => {
    assert.ok(logs.some((l) => l.msg === 'transactions listed'), 'the run wrote a log');
    assert.ok(logs.some((l) => l.msg === 'request failed'));
    const allowed = new Set(['method', 'endpoint', 'status', 'reason', 'ms', 'count', 'accounts', 'pages', 'booked', 'skipped', 'config', 'detail']);
    for (const entry of logs) {
      for (const key of Object.keys(/** @type {object} */ (entry.extra ?? {}))) assert.ok(allowed.has(key), `log key ${key}`);
    }
    const text = JSON.stringify(logs);
    for (const secret of [...FAKE_SECRETS_IN_DATA, ...serviceIds, 'DE89 3704', '0532013000', '-----BEGIN', fake.privateKeyPem.slice(40, 80), 'Bearer']) {
      assert.ok(!text.includes(secret), `log contains ${secret.slice(0, 12)}...`);
    }
    for (const entry of logs) {
      const reason = /** @type {{ reason?: string }} */ (entry.extra ?? {}).reason;
      if (reason !== undefined) assert.ok(BANK_PROVIDER_ERROR_CODES.includes(/** @type {any} */ (reason)), reason);
    }
  });
});

describe('only B1 knows the API of the service', () => {
  const ADAPTER = ['server', 'services', 'bank', 'providers', 'enablebanking.ts'].join(sep);
  const MARKERS = ['api.enablebanking.com', '/aspsps', 'credit_debit_indicator', 'continuation_key',
    'remittance_information', 'transaction_amount', 'balance_type', 'ENABLEBANKING_API_URL'];

  /** @returns {string[]} the code files of the app outside the front end, absolute */
  const serverSide = () => ['server', 'scripts', 'tools'].flatMap((top) => readdirSync(join(REPO, top), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(m?js|ts)$/.test(name) && !/(^|[\\/])(node_modules|vendor)[\\/]/.test(name))
    .map((name) => join(REPO, top, name)));
  /** @returns {string[]} every code file the two guards read, absolute */
  const codeFiles = () => [...serverSide(), ...appSources().map((file) => join(PUBLIC_DIR, file))];

  test('no other app file names an endpoint, a field or the address of the service', () => {
    const offenders = [];
    for (const file of codeFiles()) {
      const rel = relative(REPO, file);
      if (rel === ADAPTER) continue;
      const text = readFileSync(file, 'utf8');
      for (const marker of MARKERS) if (text.includes(marker)) offenders.push(`${rel}: ${marker}`);
    }
    assert.deepEqual(offenders, []);
  });

  test('only server/services/bank/ imports the adapter', () => {
    const offenders = [];
    for (const file of codeFiles()) {
      const rel = relative(REPO, file);
      if (rel.startsWith(['server', 'services', 'bank', ''].join(sep))) continue;
      if (/bank\/providers\//.test(readFileSync(file, 'utf8'))) offenders.push(rel);
    }
    assert.deepEqual(offenders, []);
  });
});
