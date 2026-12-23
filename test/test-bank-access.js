/**
 * Modul: Bank-Integration - Suite access (B4 Haushaltszugang, B12 Routen)
 * Zweck: Prüft GET/PUT/DELETE /bank/access und GET /bank/status gegen die
 *        Attrappe test/fake-enablebanking.js: gültige und abgelehnte
 *        Zugangsdaten (nichts wird gespeichert), Nicht-Admin, API-Token ohne
 *        Sitzung, Ersetzen, Entfernen mit Widerruf und Löschen der
 *        Verbindungen (FA-024) und dass weder Antworten noch Protokoll noch
 *        die Datenbankdatei die Zugangsdaten im Klartext enthalten (NFA-009).
 * Ausführen: npm run test:bank-access
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
// @ts-expect-error better-sqlite3-multiple-ciphers ships no type declarations (TS7016)
import Database from 'better-sqlite3-multiple-ciphers';
import { createBudgetApp } from './budget-app.js';
import { startFakeEnableBanking } from './fake-enablebanking.js';

const fake = await startFakeEnableBanking({ environment: 'SANDBOX' });
process.env.DB_PATH = ':memory:';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(24).toString('hex');
process.env.BANK_SECRETS_KEY = randomBytes(32).toString('hex');
process.env.ENABLEBANKING_API_URL = fake.url;
process.env.BASE_URL = 'https://yuvomi.example/';

const { MIGRATIONS, get, _setTestDatabase } = await import('../server/db.js');
const { createEnableBankingProvider } = await import('../server/services/bank/providers/enablebanking.ts');
const { removeAccess } = await import('../server/services/bank/access.ts');
const { sealSecret } = await import('../server/services/bank/secret-box.ts');

const moduleDatabase = get();
const suiteDatabase = new Database(':memory:');
suiteDatabase.pragma('foreign_keys = ON');
suiteDatabase.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%SZ\', \'now\')))');
for (const m of MIGRATIONS) {
  if (typeof m.up === 'function') m.up(suiteDatabase); else suiteDatabase.exec(m.up);
  if (typeof m.afterUp === 'function') m.afterUp(suiteDatabase);
  suiteDatabase.prepare('INSERT INTO schema_migrations (version, description) VALUES (?, ?)').run(m.version, m.description);
}
_setTestDatabase(suiteDatabase);
moduleDatabase.close();

const insertUser = suiteDatabase.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, 'x', ?)");
const ADMIN_ID = Number(insertUser.run('admin', 'Admin', 'admin').lastInsertRowid);
const MEMBER_ID = Number(insertUser.run('member', 'Member', 'member').lastInsertRowid);

/** Alles, was in dieser Suite protokolliert wird. */
/** @type {string[]} */
const logged = [];
const capture = (/** @type {any[]} */ args) => { logged.push(JSON.stringify(args)); };
for (const level of /** @type {const} */ (['log', 'info', 'warn', 'error', 'debug'])) {
  const original = console[level];
  console[level] = (/** @type {any[]} */ ...args) => { capture(args); original.apply(console, args); };
}

/** Wer gerade anfragt; `method` ist die Anmeldeart. */
const actor = { id: ADMIN_ID, role: 'admin', method: 'session' };
const app = await createBudgetApp({
  mount: ['budget'],
  auth: (req, _res, next) => {
    req.authUserId = actor.id;
    req.authRole = actor.role;
    req.authMethod = actor.method;
    req.sessionID = actor.method === 'session' ? 'sid' : undefined;
    req.session = { userId: actor.id, role: actor.role };
    next();
  },
});
const server = http.createServer((req, res) => { app(req, res); });
await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(undefined)); });
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/v1/budget`;
/** @type {string[]} */
const responses = [];

/** @param {string} method @param {string} path @param {unknown} [body] */
async function call(method, path, body) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  responses.push(text);
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/** @param {number} id @param {string} role @param {string} [method] */
function as(id, role, method = 'session') { Object.assign(actor, { id, role, method }); }
const stored = () => suiteDatabase.prepare('SELECT * FROM budget_bank_access').all();

test.after(async () => {
  await new Promise((resolve) => { server.close(() => resolve(undefined)); });
  await fake.close();
  suiteDatabase.close();
});

test('ohne Zugang: Status meldet available=false, GET /bank/access leer', async () => {
  as(ADMIN_ID, 'admin');
  const status = await call('GET', '/bank/status');
  assert.equal(status.status, 200);
  assert.deepEqual(status.body.data, { available: false, budget_mode: 'shared', can_connect: false, private_allowed: false });
  const access = await call('GET', '/bank/access');
  assert.equal(access.status, 200);
  assert.equal(access.body.data.configured, false);
  assert.equal(access.body.data.redirect_uri, 'https://yuvomi.example/api/v1/budget/bank/callback');
  assert.equal(access.body.data.private_accounts, 0);
});

test('abgelehnte Zugangsdaten: 400 bank_access_rejected mit Feld, nichts gespeichert', async () => {
  as(ADMIN_ID, 'admin');
  const wrongKey = await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: 'kein-schluessel' });
  assert.equal(wrongKey.status, 400);
  assert.equal(wrongKey.body.reason, 'bank_access_rejected');
  assert.deepEqual(wrongKey.body.params, { field: 'private_key' });
  assert.equal(typeof wrongKey.body.error, 'string');

  const wrongId = await call('PUT', '/bank/access', { application_id: 'falsche-id', private_key: fake.privateKeyPem });
  assert.equal(wrongId.status, 400);
  assert.equal(wrongId.body.reason, 'bank_access_rejected');
  assert.ok(['application_id', 'private_key'].includes(wrongId.body.params.field));

  const empty = await call('PUT', '/bank/access', { application_id: '  ', private_key: fake.privateKeyPem });
  assert.equal(empty.status, 400);
  assert.deepEqual(empty.body.params, { field: 'application_id' });
  assert.equal(stored().length, 0);
});

test('Nicht-Admin: 403, auch bei GET, und nichts wird gespeichert', async () => {
  as(MEMBER_ID, 'member');
  const attempts = /** @type {[string, string, unknown?][]} */ ([
    ['GET', '/bank/access'],
    ['PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem }],
    ['DELETE', '/bank/access'],
  ]);
  for (const [method, path, body] of attempts) {
    const res = await call(method, path, body);
    assert.equal(res.status, 403, `${method} ${path}`);
  }
  assert.equal(stored().length, 0);
  assert.equal((await call('GET', '/bank/status')).status, 200, 'status bleibt allen offen');
});

test('API-Token ohne Sitzung: PUT und DELETE 403 bank_session_required', async () => {
  as(ADMIN_ID, 'admin', 'api_token');
  const put = await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem });
  assert.equal(put.status, 403);
  assert.equal(put.body.reason, 'bank_session_required');
  const del = await call('DELETE', '/bank/access');
  assert.equal(del.status, 403);
  assert.equal(del.body.reason, 'bank_session_required');
  assert.equal(stored().length, 0);
});

test('gültige Zugangsdaten: geprüft, verschlüsselt gespeichert, Antwort nur Metadaten', async () => {
  as(ADMIN_ID, 'admin');
  fake.setRedirectUrls(['https://yuvomi.example/api/v1/budget/bank/callback']);
  const put = await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const data = put.body.data;
  assert.equal(data.configured, true);
  assert.equal(data.environment, 'SANDBOX');
  assert.equal(data.created_by, ADMIN_ID);
  assert.equal(data.redirect_registered, true);
  assert.ok(data.last_verified_at);
  assert.equal(data.unreadable, false);

  const rows = stored();
  assert.equal(rows.length, 1);
  assert.match(rows[0].credentials_enc, /^v1:/);
  assert.ok(!rows[0].credentials_enc.includes(fake.applicationId));
  assert.ok(!JSON.stringify(rows[0]).includes('PRIVATE KEY'));

  const status = await call('GET', '/bank/status');
  assert.deepEqual(status.body.data, { available: true, budget_mode: 'shared', can_connect: true, private_allowed: false });
  const read = await call('GET', '/bank/access');
  assert.equal(read.body.data.configured, true);
  assert.equal(read.body.data.created_by, ADMIN_ID);
});

test('Ersetzen: eine abgelehnte Eingabe lässt den alten Zugang, eine gültige ersetzt ihn', async () => {
  as(ADMIN_ID, 'admin');
  const before = stored()[0].credentials_enc;
  const bad = await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: 'x' });
  assert.equal(bad.status, 400);
  assert.equal(stored()[0].credentials_enc, before);
  const ok = await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem });
  assert.equal(ok.status, 200);
  assert.equal(stored().length, 1);
  assert.notEqual(stored()[0].credentials_enc, before, 'neuer IV, neuer Wert');
});

test('Dienst nicht erreichbar: 502 bank_service_unreachable, Zugang bleibt', async () => {
  as(ADMIN_ID, 'admin');
  const put = () => call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem });
  fake.failNext({ endpoint: 'application', kind: 'drop' });
  const down = await put();
  assert.equal(down.status, 502);
  assert.equal(down.body.reason, 'bank_service_unreachable');
  fake.failNext({ endpoint: 'application', kind: 'rate_limited' });
  const limited = await put();
  assert.equal(limited.status, 429);
  assert.equal(limited.body.reason, 'bank_service_rate_limited');
  fake.failNext({ endpoint: 'application', kind: 'bad_request' });
  const broken = await put();
  assert.equal(broken.status, 502);
  assert.equal(broken.body.reason, 'bank_service_error');
  assert.equal(stored().length, 1);
});

test('Anzahl privater verbundener Konten in GET /bank/access (OP-09)', async () => {
  as(ADMIN_ID, 'admin');
  const account = Number(suiteDatabase.prepare("INSERT INTO budget_accounts (name, type, created_by) VALUES ('Giro', 'checking', ?)").run(ADMIN_ID).lastInsertRowid);
  const conn = Number(suiteDatabase.prepare(`
    INSERT INTO budget_bank_connections (owner_id, provider, institution_name, session_ref_enc, consent_granted_at, consent_valid_until, created_at, updated_at)
    VALUES (?, 'enablebanking', 'Sparkasse', ?, 'now', 'later', 'now', 'now')`).run(ADMIN_ID, sealSecret('sess-1')).lastInsertRowid);
  suiteDatabase.prepare(`
    INSERT INTO budget_bank_accounts (connection_id, budget_account_id, iban, account_key, currency, visibility)
    VALUES (?, ?, 'DE00', 'k1', 'EUR', 'private')`).run(conn, account);
  const read = await call('GET', '/bank/access');
  assert.equal(read.body.data.private_accounts, 1);
});

test('Entfernen: Sessions widerrufen (best effort), Verbindungen gelöscht, Buchungskonto bleibt', async () => {
  as(ADMIN_ID, 'admin');
  // Eine echte Session beim Dienst, damit der Widerruf sichtbar wird.
  const provider = createEnableBankingProvider();
  const { url } = await provider.startAuthorization(fake.credentials, {
    institution: 'Sparkasse KölnBonn', redirectUrl: 'https://yuvomi.example/api/v1/budget/bank/callback', state: 'a'.repeat(64),
    validUntil: new Date(Date.now() + 86_400_000).toISOString(),
  });
  const back = await fake.authorize(url);
  const session = await provider.createSession(fake.credentials, String(back.code));
  suiteDatabase.prepare('UPDATE budget_bank_connections SET session_ref_enc = ?').run(sealSecret(session.sessionRef));
  // Eine zweite Verbindung mit unlesbarer Session darf das Entfernen nicht stoppen.
  suiteDatabase.prepare(`
    INSERT INTO budget_bank_connections (owner_id, provider, institution_name, session_ref_enc, consent_granted_at, consent_valid_until, created_at, updated_at)
    VALUES (?, 'enablebanking', 'Sparkasse 2', 'v1:kaputt', 'now', 'later', 'now', 'now')`).run(ADMIN_ID);

  const del = await call('DELETE', '/bank/access');
  assert.equal(del.status, 200);
  assert.deepEqual(del.body.data, { removed: true, connections_removed: 2 });
  assert.deepEqual(fake.revokedSessions, [session.sessionRef]);
  assert.equal(stored().length, 0);
  for (const table of ['budget_bank_connections', 'budget_bank_accounts']) {
    assert.equal(suiteDatabase.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  assert.equal(suiteDatabase.prepare('SELECT COUNT(*) AS n FROM budget_accounts').get().n, 1, 'das Budget-Konto bleibt');
  const status = await call('GET', '/bank/status');
  assert.equal(status.body.data.available, false);
});

test('Entfernen scheitert beim Widerruf: Verbindungen werden trotzdem gelöscht', async () => {
  as(ADMIN_ID, 'admin');
  await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem });
  suiteDatabase.prepare(`
    INSERT INTO budget_bank_connections (owner_id, provider, institution_name, session_ref_enc, consent_granted_at, consent_valid_until, created_at, updated_at)
    VALUES (?, 'enablebanking', 'Sparkasse', ?, 'now', 'later', 'now', 'now')`).run(ADMIN_ID, sealSecret('unbekannt'));
  const result = await removeAccess(suiteDatabase, createEnableBankingProvider({ baseUrl: 'http://127.0.0.1:1', timeoutMs: 500 }));
  assert.equal(result.connections, 1);
  assert.equal(result.revoked, 0);
  assert.equal(stored().length, 0);
  assert.deepEqual(await removeAccess(suiteDatabase), { removed: false, connections: 0, revoked: 0 });
});

test('Zugangsdaten stehen nirgends im Klartext: Antworten, Protokoll, Datenbank', async () => {
  as(ADMIN_ID, 'admin');
  await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem });
  await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: 'kaputt' });
  await call('GET', '/bank/access');
  const keyBody = fake.privateKeyPem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const secrets = [fake.applicationId, keyBody.slice(20, 80), 'BEGIN PRIVATE KEY'];
  const dump = suiteDatabase.serialize().toString('latin1');
  for (const secret of secrets) {
    for (const response of responses) assert.ok(!response.includes(secret), 'Antwort');
    for (const line of logged) assert.ok(!line.includes(secret), 'Protokoll');
    assert.ok(!dump.includes(secret), 'Datenbank');
  }
});
