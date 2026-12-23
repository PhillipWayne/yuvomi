/**
 * Modul: Bank-Integration - Suite link-flow (B5 Freigabe-Ablauf, B12 Routen)
 * Zweck: Prüft Verbinden und Erneuern über HTTP gegen die Attrappe
 *        test/fake-enablebanking.js: Institutsliste (nur mit Schreibrecht),
 *        Vorgang (32 Byte, an Person und Sitzung gebunden, 15 Minuten, einmal
 *        verwendbar, NFA-013), Rücksprung mit fremdem, abgelaufenem und schon
 *        verwendetem state, Abbruch bei der Bank und in Yuvomi (FA-002),
 *        Kontenauswahl mit gekürzter IBAN und nicht wählbaren Konten,
 *        Abschluss mit neuem und vorhandenem Budget-Konto (FA-003), Sichtbarkeit
 *        und Budget-Modus (FA-005, FA-006), nur gewählte Konten (NFA-015),
 *        Erneuern mit allen, einem Teil und keinem Konto (FA-023), Rechte
 *        (NFA-012) und dass keine Route Bankdaten annimmt (NFA-010).
 * Ausführen: npm run test:bank-link-flow
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
// @ts-expect-error better-sqlite3-multiple-ciphers ships no type declarations (TS7016)
import Database from 'better-sqlite3-multiple-ciphers';
import { createBudgetApp } from './budget-app.js';
import { startFakeEnableBanking } from './fake-enablebanking.js';

const CALLBACK = 'https://yuvomi.example/api/v1/budget/bank/callback';
const fake = await startFakeEnableBanking({ redirectUrls: [CALLBACK] });
process.env.DB_PATH = ':memory:';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(24).toString('hex');
process.env.BANK_SECRETS_KEY = randomBytes(32).toString('hex');
process.env.ENABLEBANKING_API_URL = fake.url;
process.env.BASE_URL = 'https://yuvomi.example/';

const { MIGRATIONS, get, _setTestDatabase } = await import('../server/db.js');
const { createEnableBankingProvider } = await import('../server/services/bank/providers/enablebanking.ts');
const { saveAccess } = await import('../server/services/bank/access.ts');
const { openSecret } = await import('../server/services/bank/secret-box.ts');
const { accountKeyForIban } = await import('../server/services/bank/normalize.ts');
const { waitForSync } = await import('../server/services/bank/sync-jobs.ts');
const { buildOpenApiSpec } = await import('../server/openapi.js');

const moduleDatabase = get();
const database = new Database(':memory:');
database.pragma('foreign_keys = ON');
database.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))");
for (const m of MIGRATIONS) {
  if (typeof m.up === 'function') m.up(database); else database.exec(m.up);
  if (typeof m.afterUp === 'function') m.afterUp(database);
  database.prepare('INSERT INTO schema_migrations (version, description) VALUES (?, ?)').run(m.version, m.description);
}
_setTestDatabase(database);
moduleDatabase.close();
database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('language', 'de')").run();

const insertUser = database.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, 'x', ?)");
const OWNER = Number(insertUser.run('owner', 'Owner', 'admin').lastInsertRowid);
const OTHER = Number(insertUser.run('other', 'Other', 'member').lastInsertRowid);

await saveAccess(get(), { application_id: fake.applicationId, private_key: fake.privateKeyPem }, OWNER,
  createEnableBankingProvider({ baseUrl: fake.url }));

/**
 * Wer gerade anfragt: Person, Anmeldeart, Sitzungskennung, Modulrechte, Token-Bereiche.
 * @type {{ id: number, method: string, sid: string, moduleAccess: Record<string, string> | null, scopes: string[] | null }}
 */
const actor = { id: OWNER, method: 'session', sid: 'sid-owner', moduleAccess: null, scopes: null };
const app = await createBudgetApp({
  mount: ['budget'],
  auth: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {() => void} */ next) => {
    req.authUserId = actor.id;
    req.authRole = actor.id === OWNER ? 'admin' : 'member';
    req.authMethod = actor.method;
    req.sessionID = actor.method === 'session' ? actor.sid : undefined;
    req.session = { userId: actor.id, role: req.authRole };
    req.sessionModuleAccess = actor.moduleAccess;
    req.authScopes = actor.scopes;
    next();
  },
});
const server = http.createServer((req, res) => { app(req, res); });
await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(undefined)); });
const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/v1/budget`;
test.after(async () => {
  await new Promise((resolve) => { server.close(() => resolve(undefined)); });
  await fake.close();
});

/** Alle Antworttexte der Suite (NFA-009: keine IBAN, keine Kennungen). @type {string[]} */
const responses = [];

/**
 * @param {string} method @param {string} path @param {unknown} [body]
 * @param {Partial<typeof actor>} [as]
 * @returns {Promise<{ status: number, body: any, location: string | null }>}
 */
async function call(method, path, body, as = {}) {
  Object.assign(actor, { id: OWNER, method: 'session', sid: 'sid-owner', moduleAccess: null, scopes: null }, as);
  const res = await fetch(`${base}${path}`, {
    method,
    redirect: 'manual',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  responses.push(text);
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed, location: res.headers.get('location') };
}

const count = (/** @type {string} */ table) => database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const flowRow = (/** @type {string} */ id) => database.prepare('SELECT * FROM budget_bank_link_flows WHERE id = ?').get(id);
const bankEntries = () => database.prepare("SELECT COUNT(*) AS n FROM budget_entries WHERE origin = 'bank'").get().n;
/** @param {'shared' | 'personal'} mode */
const setBudgetMode = (mode) => database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('budget_mode', ?)").run(mode);

/** Jede Prüfung beginnt ohne Verbindungen, Vorgänge und übernommene Buchungen. */
test.beforeEach(() => {
  database.prepare('DELETE FROM budget_bank_link_flows').run();
  database.prepare('DELETE FROM budget_bank_connections').run();
  database.prepare('DELETE FROM budget_bank_transactions').run();
  database.prepare("DELETE FROM budget_entries WHERE origin = 'bank'").run();
  setBudgetMode('shared');
  fake.grantNext(null);
});

/**
 * Startet einen Vorgang und folgt der Weiterleitung bis zum Rücksprung.
 * @param {Record<string, unknown>} body @param {Partial<typeof actor>} [as]
 */
async function startAndAuthorize(body = { institution: 'Sparkasse KölnBonn' }, as = {}) {
  const started = await call('POST', '/bank/flows', body, as);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const back = await fake.authorize(started.body.data.redirect_to);
  return { flowId: started.body.data.flow_id, back };
}

/** @param {{ state: string | null, code?: string | null, error?: string | null }} back @param {Partial<typeof actor>} [as] */
function callback(back, as = {}) {
  const q = new URLSearchParams();
  if (back.state !== null) q.set('state', back.state);
  if (back.code) q.set('code', back.code);
  if (back.error) q.set('error', back.error);
  return call('GET', `/bank/callback?${q}`, undefined, as);
}

/** Verbinden bis zur Kontenauswahl; liefert die Antwort von GET /bank/flows/:id. */
async function untilChoice(body = { institution: 'Sparkasse KölnBonn' }) {
  const { flowId, back } = await startAndAuthorize(body);
  const ret = await callback(back);
  assert.equal(ret.status, 303);
  assert.equal(ret.location, `/budget?tab=accounts&bank_flow=${flowId}`);
  const flow = await call('GET', `/bank/flows/${flowId}`);
  assert.equal(flow.status, 200, JSON.stringify(flow.body));
  return { flowId, flow: flow.body.data };
}

/** @param {any} flow @param {string} name */
const refOf = (flow, name) => flow.accounts.find((/** @type {any} */ a) => a.name === name).ref;

/**
 * Verbindet die genannten Konten als neue Budget-Konten und wartet auf die Erstübernahme.
 * @param {string[]} names
 */
async function connect(names) {
  const { flowId, flow } = await untilChoice();
  const done = await call('POST', `/bank/flows/${flowId}/complete`, {
    accounts: names.map((name) => ({ ref: refOf(flow, name), target: { new_name: name }, visibility: 'shared' })),
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const job = await waitForSync(done.body.data.job_id);
  assert.equal(job?.status, 'done');
  return done.body.data;
}

// ---------------------------------------------------------------------------
// Institutsliste und Start (FA-002, NFA-010, NFA-012)
// ---------------------------------------------------------------------------

test('FA-002: die Institutsliste zeigt nur angebotene Banken, durchsuchbar, ohne Logos', async () => {
  const all = await call('GET', '/bank/institutions');
  assert.equal(all.status, 200);
  const names = all.body.data.map((/** @type {any} */ i) => i.name);
  assert.ok(names.includes('Sparkasse KölnBonn'));
  assert.ok(names.includes('Hamburger Sparkasse'));
  assert.ok(!names.includes('Testbank'), 'eine Nicht-Sparkasse ohne Eintrag in B2 wird nicht angeboten');
  assert.ok(!names.includes('Nordea'));
  assert.ok(!JSON.stringify(all.body).includes('logo'), 'keine Logos fremder Server');
  const searched = await call('GET', `/bank/institutions?q=${encodeURIComponent('koln')}`);
  assert.deepEqual(searched.body.data.map((/** @type {any} */ i) => i.name), ['Kreissparkasse Köln', 'Sparkasse KölnBonn']);
});

test('FA-002: ohne Schreibrecht im Budget gibt es weder Institutsliste noch Vorgang', async () => {
  const readOnly = await call('GET', '/bank/institutions', undefined, { id: OTHER, moduleAccess: { budget: 'read' } });
  assert.equal(readOnly.status, 403);
  assert.equal(readOnly.body.reason, 'module_read_only');
  const token = await call('GET', '/bank/institutions', undefined, { method: 'api_token', scopes: ['budget:read'] });
  assert.equal(token.status, 403);
  assert.equal(token.body.reason, 'bank_write_required');
});

test('NFA-013: Verbinden und Erneuern nur mit Browsersitzung, nicht mit API-Token', async () => {
  const res = await call('POST', '/bank/flows', { institution: 'Sparkasse KölnBonn' }, { method: 'api_token', scopes: ['budget:write'] });
  assert.equal(res.status, 403);
  assert.equal(res.body.reason, 'bank_session_required');
  assert.equal(count('budget_bank_link_flows'), 0);
});

test('POST /bank/flows: unbekannte oder nicht angebotene Bank wird abgelehnt', async () => {
  for (const institution of ['Gibt es nicht', 'Testbank', '', 42]) {
    const res = await call('POST', '/bank/flows', { institution });
    assert.equal(res.status, 400, String(institution));
    assert.ok(['bank_institution_invalid', 'validation'].includes(res.body.reason), res.body.reason);
  }
  assert.equal((await call('POST', '/bank/flows', { kind: 'other', institution: 'Sparkasse KölnBonn' })).status, 400);
  assert.equal(count('budget_bank_link_flows'), 0);
});

test('NFA-013: der Vorgang hat 32 Byte Zufall als state, Person, Sitzungs-Hash und 15 Minuten Gültigkeit', async () => {
  const before = Date.now();
  const res = await call('POST', '/bank/flows', { institution: 'Sparkasse KölnBonn' });
  assert.equal(res.status, 201);
  const { flow_id: flowId, redirect_to: redirectTo } = res.body.data;
  assert.match(flowId, /^[0-9a-f]{64}$/);
  assert.ok(redirectTo.startsWith(`${fake.url}/fake-bank/authorize`), 'weiter zur Bank, keine Eingabe in Yuvomi');
  const row = flowRow(flowId);
  assert.equal(row.user_id, OWNER);
  assert.equal(row.kind, 'connect');
  assert.equal(row.institution_name, 'Sparkasse KölnBonn');
  assert.equal(row.result_enc, null);
  assert.ok(!row.session_hash.includes('sid-owner'), 'nur der Hash der Sitzung');
  assert.match(row.session_hash, /^[0-9a-f]{64}$/);
  const ttl = Date.parse(row.expires_at) - Date.parse(row.created_at);
  assert.equal(ttl, 15 * 60 * 1000);
  assert.ok(Date.parse(row.created_at) >= before - 1000);
  const auth = fake.requestsTo('auth').at(-1);
  const authBody = /** @type {any} */ (auth?.body ?? {});
  assert.equal(authBody.state, flowId, 'state = Vorgangskennung');
  assert.equal(authBody.redirect_url, CALLBACK, 'Rücksprungadresse aus BASE_URL');
  assert.equal(count('budget_bank_connections'), 0);
});

test('NFA-010: keine Route des Freigabe-Ablaufs nimmt Anmeldename, PIN oder TAN an', () => {
  const spec = buildOpenApiSpec({});
  const bankPaths = Object.entries(spec.paths).filter(([path]) => path.startsWith('/api/v1/budget/bank/'));
  const text = JSON.stringify(bankPaths.map(([, ops]) => Object.values(ops).map((/** @type {any} */ o) => o.requestBody ?? null)));
  for (const word of ['password', 'pin', 'tan', 'username', 'login', 'iban']) {
    assert.ok(!new RegExp(`"${word}"`, 'i').test(text), word);
  }
});

// ---------------------------------------------------------------------------
// Rücksprung (NFA-013)
// ---------------------------------------------------------------------------

test('NFA-013: Rücksprung mit fremdem state (andere Person, andere Sitzung, unbekannt) legt nichts an', async () => {
  const { flowId, back } = await startAndAuthorize();
  const otherPerson = await callback(back, { id: OTHER, sid: 'sid-other' });
  assert.equal(otherPerson.status, 303);
  assert.equal(otherPerson.location, '/budget?tab=accounts&bank_flow_error=bank_flow_invalid');
  const otherSession = await callback(back, { sid: 'sid-stolen' });
  assert.equal(otherSession.location, '/budget?tab=accounts&bank_flow_error=bank_flow_invalid');
  const unknown = await callback({ state: 'f'.repeat(64), code: back.code });
  assert.equal(unknown.location, '/budget?tab=accounts&bank_flow_error=bank_flow_invalid');
  const garbage = await callback({ state: '../x', code: back.code });
  assert.equal(garbage.location, '/budget?tab=accounts&bank_flow_error=bank_flow_invalid');
  const token = await callback(back, { method: 'api_token' });
  assert.equal(token.location, '/budget?tab=accounts&bank_flow_error=bank_session_required');
  assert.equal(flowRow(flowId).result_enc, null, 'ein fremder Rücksprung verbraucht den Vorgang nicht');
  assert.equal(fake.requestsTo('sessions').length, 0, 'kein code wurde eingetauscht');
  assert.equal(count('budget_bank_connections'), 0);
  // Der echte Rücksprung derselben Person in derselben Sitzung gilt weiter.
  const own = await callback(back);
  assert.equal(own.location, `/budget?tab=accounts&bank_flow=${flowId}`);
});

test('NFA-013: Rücksprung mit abgelaufenem Vorgang legt nichts an und löscht ihn', async () => {
  const { flowId, back } = await startAndAuthorize();
  database.prepare('UPDATE budget_bank_link_flows SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), flowId);
  const ret = await callback(back);
  assert.equal(ret.location, '/budget?tab=accounts&bank_flow_error=bank_flow_expired');
  assert.equal(flowRow(flowId), undefined);
  assert.equal(count('budget_bank_connections'), 0);
  assert.equal(count('budget_bank_accounts'), 0);
});

test('NFA-013: ein Vorgang ist einmal verwendbar - der zweite Rücksprung legt nichts an', async () => {
  const sessionsBefore = fake.requestsTo('sessions').length;
  const { flowId, back } = await startAndAuthorize();
  const first = await callback(back);
  assert.equal(first.location, `/budget?tab=accounts&bank_flow=${flowId}`);
  const second = await callback(back);
  assert.equal(second.location, '/budget?tab=accounts&bank_flow_error=bank_flow_used');
  assert.equal(fake.requestsTo('sessions').length - sessionsBefore, 1, 'der code wurde nur einmal eingetauscht');
  // Nach dem Abschluss ist der Vorgang weg; ein weiterer Rücksprung findet nichts.
  const flow = (await call('GET', `/bank/flows/${flowId}`)).body.data;
  const done = await call('POST', `/bank/flows/${flowId}/complete`, { accounts: [{ ref: refOf(flow, 'Girokonto'), target: { new_name: 'Giro' } }] });
  assert.equal(done.status, 200);
  await waitForSync(done.body.data.job_id);
  const third = await callback(back);
  assert.equal(third.location, '/budget?tab=accounts&bank_flow_error=bank_flow_invalid');
  assert.equal(count('budget_bank_connections'), 1);
});

test('NFA-013: ein abgelaufener Vorgang lässt sich auch nicht mehr abschließen', async () => {
  const { flowId, flow } = await untilChoice();
  database.prepare('UPDATE budget_bank_link_flows SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), flowId);
  const done = await call('POST', `/bank/flows/${flowId}/complete`, { accounts: [{ ref: refOf(flow, 'Girokonto'), target: { new_name: 'Giro' } }] });
  assert.equal(done.status, 410);
  assert.equal(done.body.reason, 'bank_flow_expired');
  assert.equal(count('budget_bank_connections'), 0);
});

// ---------------------------------------------------------------------------
// Abbruch (FA-002)
// ---------------------------------------------------------------------------

test('FA-002: Abbruch bei der Sparkasse hinterlässt weder Verbindung noch Konto noch Buchung', async () => {
  const accountsBefore = count('budget_accounts');
  fake.denyNextAuthorization();
  const { flowId, back } = await startAndAuthorize();
  assert.equal(back.error, 'access_denied');
  const ret = await callback(back);
  assert.equal(ret.status, 303);
  assert.equal(ret.location, '/budget?tab=accounts&bank_flow_error=bank_authorization_cancelled');
  assert.equal(flowRow(flowId), undefined, 'der Vorgang ist gelöscht');
  assert.equal(count('budget_bank_connections'), 0);
  assert.equal(count('budget_bank_accounts'), 0);
  assert.equal(count('budget_accounts'), accountsBefore);
  assert.equal(bankEntries(), 0);
});

test('FA-002: Abbruch in Yuvomi nach der Freigabe löscht Vorgang und Session beim Dienst', async () => {
  const accountsBefore = count('budget_accounts');
  const { flowId } = await untilChoice();
  const sessionId = String(fake.sessionIds().at(-1));
  const foreign = await call('DELETE', `/bank/flows/${flowId}`, undefined, { id: OTHER, sid: 'sid-other' });
  assert.equal(foreign.status, 404);
  assert.ok(flowRow(flowId), 'eine fremde Person bricht nichts ab');
  const res = await call('DELETE', `/bank/flows/${flowId}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { cancelled: true, revoked: true });
  assert.ok(fake.isRevoked(sessionId), 'die Freigabe beim Dienst ist gelöscht');
  assert.equal(flowRow(flowId), undefined);
  assert.equal(count('budget_bank_connections'), 0);
  assert.equal(count('budget_accounts'), accountsBefore);
  assert.equal(bankEntries(), 0);
  assert.equal((await call('GET', `/bank/flows/${flowId}`)).status, 404);
});

test('FA-002: Abbruch vor der Rückkehr löscht den Vorgang; der spätere Rücksprung legt nichts an', async () => {
  const { flowId, back } = await startAndAuthorize();
  const res = await call('DELETE', `/bank/flows/${flowId}`);
  assert.deepEqual(res.body.data, { cancelled: true, revoked: false });
  const ret = await callback(back);
  assert.equal(ret.location, '/budget?tab=accounts&bank_flow_error=bank_flow_invalid');
  assert.equal(count('budget_bank_connections'), 0);
});

// ---------------------------------------------------------------------------
// Kontenauswahl und Abschluss (FA-002, FA-003, FA-005, FA-006, NFA-015)
// ---------------------------------------------------------------------------

test('FA-002: die Auswahl zeigt alle Konten mit gekürzter IBAN; wählbar sind nur Euro-Girokonten mit IBAN', async () => {
  const { flowId, flow } = await untilChoice();
  assert.equal(flow.kind, 'connect');
  assert.equal(flow.institution, 'Sparkasse KölnBonn');
  const byName = Object.fromEntries(flow.accounts.map((/** @type {any} */ a) => [a.name, a]));
  assert.deepEqual(byName.Girokonto, { ref: byName.Girokonto.ref, name: 'Girokonto', iban_last4: '3000', currency: 'EUR', selectable: true });
  assert.equal(byName.Gemeinschaftskonto.selectable, true);
  assert.equal(byName.Gemeinschaftskonto.iban_last4, '2051');
  assert.deepEqual([byName.Tagesgeld.selectable, byName.Tagesgeld.reason], [false, 'bank_account_not_current']);
  assert.deepEqual([byName.Kreditkarte.selectable, byName.Kreditkarte.reason, byName.Kreditkarte.iban_last4], [false, 'bank_account_no_iban', null]);
  assert.deepEqual([byName.Dollarkonto.selectable, byName.Dollarkonto.reason], [false, 'bank_account_currency']);
  const text = JSON.stringify(flow);
  assert.ok(!text.includes('DE89370400440532013000') && !text.includes('DE89 3704'), 'nie die ganze IBAN');
  const session = fake.session(String(fake.sessionIds().at(-1)));
  for (const a of session?.accounts ?? []) assert.ok(!text.includes(a.uid), 'keine Kontokennung des Dienstes');
  assert.ok(!text.includes(String(fake.sessionIds().at(-1))), 'keine Session-Kennung');
  const stored = flowRow(flowId).result_enc;
  assert.match(stored, /^v1:/);
  assert.ok(!stored.includes('DE89') && !stored.includes('Girokonto'), 'das Ergebnis liegt verschlüsselt am Vorgang');
  assert.equal((await call('GET', `/bank/flows/${flowId}`, undefined, { id: OTHER, sid: 'sid-other' })).status, 404, 'nur der Inhaber');
});

test('FA-002/FA-003/FA-004: nur das gewählte Konto wird übernommen, als neues Girokonto mit Saldo der Bank', async () => {
  const accountsBefore = count('budget_accounts');
  const { flowId, flow } = await untilChoice();
  const done = await call('POST', `/bank/flows/${flowId}/complete`, {
    accounts: [{ ref: refOf(flow, 'Girokonto'), target: { new_name: 'Mein Giro' }, visibility: 'shared' }],
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const { connection_id: connectionId, account_ids: accountIds, job_id: jobId } = done.body.data;
  assert.equal(accountIds.length, 1);
  const job = await waitForSync(jobId);
  assert.equal(job?.status, 'done');
  assert.deepEqual(job?.accounts.map((/** @type {any} */ a) => a.account_id), accountIds, 'die Erstübernahme betrifft nur das neue Konto');

  assert.equal(flowRow(flowId), undefined, 'der Vorgang ist gelöscht');
  const connection = database.prepare('SELECT * FROM budget_bank_connections WHERE id = ?').get(connectionId);
  assert.equal(connection.owner_id, OWNER);
  assert.equal(connection.institution_name, 'Sparkasse KölnBonn');
  assert.equal(connection.revoked_at, null);
  const sessionRef = openSecret(connection.session_ref_enc);
  assert.ok(sessionRef.ok && sessionRef.value === fake.sessionIds().at(-1), 'Session-Kennung verschlüsselt');

  const linked = database.prepare('SELECT * FROM budget_bank_accounts').all();
  assert.equal(linked.length, 1, 'NFA-015: das nicht gewählte Gemeinschaftskonto wird nicht gespeichert');
  const [row] = linked;
  assert.equal(row.iban, 'DE89370400440532013000');
  assert.equal(row.account_key, accountKeyForIban('DE89370400440532013000'));
  assert.equal(row.bank_name, 'Girokonto');
  assert.equal(row.visibility, 'shared');
  assert.match(row.account_ref_enc, /^v1:/);
  assert.ok(row.last_sync_at, 'die Erstübernahme lief');

  assert.equal(count('budget_accounts'), accountsBefore + 1);
  const account = database.prepare('SELECT * FROM budget_accounts WHERE id = ?').get(row.budget_account_id);
  assert.equal(account.name, 'Mein Giro');
  assert.equal(account.type, 'checking');
  assert.equal(account.currency, 'EUR');
  assert.equal(account.created_by, OWNER);
  assert.equal(account.bank_account_key, row.account_key);
  const listed = (await call('GET', '/accounts')).body.data.accounts.find((/** @type {any} */ a) => a.id === account.id);
  assert.equal(listed.bank.linked, true, 'Kennzeichen "mit Bank verbunden"');
  assert.equal(listed.current_balance, 1234.56, 'FA-004: Kontostand = Saldo der Bank');
  const entries = database.prepare("SELECT account_id FROM budget_entries WHERE origin = 'bank'").all();
  assert.ok(entries.length > 0);
  assert.ok(entries.every((/** @type {any} */ e) => e.account_id === account.id), 'nur Buchungen des gewählten Kontos');
});

test('FA-003: ein vorhandenes eigenes Budget-Konto als Ziel behält seine Buchungen; verbundene und fremde werden nicht angeboten', async () => {
  const own = Number(database.prepare("INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by) VALUES ('Haushaltskonto', 'checking', 100, 'EUR', ?)").run(OWNER).lastInsertRowid);
  const foreign = Number(database.prepare("INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by) VALUES ('Fremd', 'checking', 0, 'EUR', ?)").run(OTHER).lastInsertRowid);
  const archived = Number(database.prepare("INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by, archived) VALUES ('Alt', 'checking', 0, 'EUR', ?, 1)").run(OWNER).lastInsertRowid);
  const manual = Number(database.prepare("INSERT INTO budget_entries (title, amount, category, date, account_id, created_by, owner_id) VALUES ('Miete', -500, 'housing', '2026-11-01', ?, ?, ?)").run(own, OWNER, OWNER).lastInsertRowid);
  const { flowId, flow } = await untilChoice();
  const targets = flow.budget_accounts.map((/** @type {any} */ a) => a.id);
  assert.ok(targets.includes(own));
  assert.ok(!targets.includes(foreign), 'kein Konto einer anderen Person');
  assert.ok(!targets.includes(archived), 'kein archiviertes Konto');
  const refused = await call('POST', `/bank/flows/${flowId}/complete`, { accounts: [{ ref: refOf(flow, 'Girokonto'), target: { budget_account_id: foreign } }] });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.reason, 'bank_target_invalid');
  const twice = await call('POST', `/bank/flows/${flowId}/complete`, { accounts: [
    { ref: refOf(flow, 'Girokonto'), target: { budget_account_id: own } },
    { ref: refOf(flow, 'Gemeinschaftskonto'), target: { budget_account_id: own } },
  ] });
  assert.equal(twice.status, 400, 'ein Budget-Konto höchstens mit einem Bankkonto');
  assert.equal(count('budget_bank_connections'), 0, 'eine Absage schreibt nichts');

  const done = await call('POST', `/bank/flows/${flowId}/complete`, { accounts: [{ ref: refOf(flow, 'Girokonto'), target: { budget_account_id: own } }] });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await waitForSync(done.body.data.job_id);
  assert.ok(database.prepare('SELECT id FROM budget_entries WHERE id = ?').get(manual), 'die von Hand eingetragene Buchung bleibt');
  assert.equal(database.prepare('SELECT starting_balance FROM budget_accounts WHERE id = ?').get(own).starting_balance, 100, 'kein Angleichen ohne Zustimmung');
  assert.equal(database.prepare('SELECT budget_account_id FROM budget_bank_accounts').get().budget_account_id, own);

  const next = await untilChoice();
  assert.ok(!next.flow.budget_accounts.some((/** @type {any} */ a) => a.id === own), 'ein verbundenes Konto ist kein Ziel mehr');
  const giro = next.flow.accounts.find((/** @type {any} */ a) => a.name === 'Girokonto');
  assert.deepEqual([giro.selectable, giro.reason], [false, 'bank_account_already_linked']);
  const again = await call('POST', `/bank/flows/${next.flowId}/complete`, { accounts: [{ ref: giro.ref, target: { new_name: 'Doppelt' } }] });
  assert.equal(again.status, 409);
  assert.equal(again.body.reason, 'bank_account_already_linked');
  database.prepare('DELETE FROM budget_entries WHERE id = ?').run(manual);
});

test('FA-002: nicht wählbare Konten und unbekannte Referenzen werden abgelehnt', async () => {
  const { flowId, flow } = await untilChoice();
  const savings = await call('POST', `/bank/flows/${flowId}/complete`, { accounts: [{ ref: refOf(flow, 'Tagesgeld'), target: { new_name: 'Spar' } }] });
  assert.equal(savings.status, 400);
  assert.equal(savings.body.reason, 'bank_account_not_selectable');
  assert.deepEqual(savings.body.params, { reason: 'bank_account_not_current' });
  for (const accounts of [[], [{ ref: '99', target: { new_name: 'X' } }], [{ ref: refOf(flow, 'Girokonto'), target: { new_name: '' } }]]) {
    const res = await call('POST', `/bank/flows/${flowId}/complete`, { accounts });
    assert.equal(res.status, 400, JSON.stringify(accounts));
  }
  assert.equal((await call('POST', `/bank/flows/${flowId}/complete`, undefined, { id: OTHER, sid: 'sid-other' })).status, 404);
  assert.equal(count('budget_bank_connections'), 0);
  assert.ok(flowRow(flowId), 'nach einer Absage bleibt der Vorgang für eine neue Wahl');
});

test('FA-006: privat im gemeinsamen Budget wird abgelehnt, bei getrennten Budgets angenommen', async () => {
  const shared = await untilChoice();
  assert.equal(shared.flow.private_allowed, false);
  const refused = await call('POST', `/bank/flows/${shared.flowId}/complete`, {
    accounts: [{ ref: refOf(shared.flow, 'Girokonto'), target: { new_name: 'Privat' }, visibility: 'private' }],
  });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.reason, 'bank_private_requires_personal_mode');
  assert.equal(count('budget_bank_connections'), 0);

  setBudgetMode('personal');
  const flow = (await call('GET', `/bank/flows/${shared.flowId}`)).body.data;
  assert.equal(flow.private_allowed, true);
  const done = await call('POST', `/bank/flows/${shared.flowId}/complete`, {
    accounts: [
      { ref: refOf(flow, 'Girokonto'), target: { new_name: 'Privat' }, visibility: 'private' },
      { ref: refOf(flow, 'Gemeinschaftskonto'), target: { new_name: 'Geteilt' } },
    ],
  });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  await waitForSync(done.body.data.job_id);
  const rows = database.prepare('SELECT bank_name, visibility FROM budget_bank_accounts ORDER BY id').all();
  assert.deepEqual(rows.map((/** @type {any} */ r) => [r.bank_name, r.visibility]), [['Girokonto', 'private'], ['Gemeinschaftskonto', 'shared']]);
  const visibilities = new Set(database.prepare(`
    SELECT e.visibility FROM budget_entries e JOIN budget_bank_accounts ba ON ba.budget_account_id = e.account_id
     WHERE e.origin = 'bank' AND ba.visibility = 'private'
  `).all().map((/** @type {any} */ r) => r.visibility));
  assert.deepEqual([...visibilities], ['shared_amount'], 'FA-005: privat = "Nur Betrag" für die übernommenen Buchungen');
});

// ---------------------------------------------------------------------------
// Erneuern (FA-023)
// ---------------------------------------------------------------------------

/** Zustand der Verbindung und ihrer Konten, wie er beim Erneuern bleiben muss. */
function snapshot(/** @type {number} */ connectionId) {
  return {
    connection: database.prepare('SELECT * FROM budget_bank_connections WHERE id = ?').get(connectionId),
    accounts: database.prepare('SELECT * FROM budget_bank_accounts WHERE connection_id = ? ORDER BY id').all(connectionId),
    entries: database.prepare("SELECT id, account_id, amount, title, visibility FROM budget_entries WHERE origin = 'bank' ORDER BY id").all(),
  };
}

/** Startet die Erneuerung und kehrt zurück. @param {number} connectionId */
async function renew(connectionId) {
  const { flowId, back } = await startAndAuthorize({ kind: 'renew', connection_id: connectionId });
  const ret = await callback(back);
  assert.equal(ret.location, `/budget?tab=accounts&bank_flow=${flowId}`);
  return flowId;
}

test('FA-023: Erneuern mit allen Konten - neue Kennungen und Gültigkeit, Buchungen und last_sync_at bleiben, alte Session widerrufen', async () => {
  const { connection_id: connectionId } = await connect(['Girokonto', 'Gemeinschaftskonto']);
  database.prepare("UPDATE budget_bank_connections SET consent_valid_until = '2026-01-01T00:00:00Z', revoked_at = '2026-01-02T00:00:00Z' WHERE id = ?").run(connectionId);
  const before = snapshot(connectionId);
  const oldSession = openSecret(before.connection.session_ref_enc);
  assert.ok(oldSession.ok);

  const flowId = await renew(connectionId);
  const row = flowRow(flowId);
  assert.equal(row.kind, 'renew');
  assert.equal(row.connection_id, connectionId);
  assert.equal(row.institution_name, 'Sparkasse KölnBonn', 'das Institut kommt aus der Verbindung');
  const view = (await call('GET', `/bank/flows/${flowId}`)).body.data;
  assert.equal(view.kind, 'renew');
  assert.deepEqual(view.accounts.map((/** @type {any} */ a) => [a.account_id, a.iban_last4, a.granted]),
    before.accounts.map((/** @type {any} */ a) => [a.id, a.iban.slice(-4), true]));

  const done = await call('POST', `/bank/flows/${flowId}/complete`);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual(done.body.data, { connection_id: connectionId, renewed: before.accounts.map((/** @type {any} */ a) => a.id), not_granted: [] });
  const after = snapshot(connectionId);
  assert.equal(after.connection.revoked_at, null);
  assert.ok(after.connection.consent_valid_until > '2026-12-01', 'neues Ablaufdatum');
  const newSession = openSecret(after.connection.session_ref_enc);
  assert.ok(newSession.ok && newSession.value !== oldSession.value && newSession.value === fake.sessionIds().at(-1));
  assert.ok(fake.isRevoked(oldSession.ok ? oldSession.value : ''), 'die alte Session ist widerrufen');
  for (let i = 0; i < after.accounts.length; i += 1) {
    const [was, now] = [before.accounts[i], after.accounts[i]];
    const ref = openSecret(now.account_ref_enc);
    const old = openSecret(was.account_ref_enc);
    assert.ok(ref.ok && old.ok && ref.value !== old.value, 'neue Kontokennung');
    assert.ok(ref.ok && fake.session(String(fake.sessionIds().at(-1)))?.accounts.some((a) => a.uid === ref.value), 'Kennung der neuen Session');
    assert.equal(now.last_sync_at, was.last_sync_at, 'last_sync_at bleibt');
    assert.equal(now.budget_account_id, was.budget_account_id, 'Zuordnung bleibt');
    assert.equal(now.visibility, was.visibility, 'Sichtbarkeit bleibt');
  }
  assert.deepEqual(after.entries, before.entries, 'alle Buchungen unverändert');
  assert.equal(flowRow(flowId), undefined);
});

test('FA-023: Erneuern mit einem Teil - nicht wieder freigegebene Konten werden "nicht freigegeben", nichts wird getrennt', async () => {
  const { connection_id: connectionId } = await connect(['Girokonto', 'Gemeinschaftskonto']);
  const before = snapshot(connectionId);
  const [giro, joint] = before.accounts;
  fake.grantNext(['giro', 'savings']);
  const flowId = await renew(connectionId);
  const view = (await call('GET', `/bank/flows/${flowId}`)).body.data;
  assert.deepEqual(view.accounts.map((/** @type {any} */ a) => [a.account_id, a.granted]), [[giro.id, true], [joint.id, false]]);
  const done = await call('POST', `/bank/flows/${flowId}/complete`);
  assert.equal(done.status, 200);
  assert.deepEqual(done.body.data, { connection_id: connectionId, renewed: [giro.id], not_granted: [joint.id] });
  const after = snapshot(connectionId);
  assert.equal(after.accounts.length, 2, 'kein Konto wird ohne Zutun getrennt');
  assert.match(after.accounts[0].account_ref_enc, /^v1:/);
  assert.equal(after.accounts[1].account_ref_enc, null, 'account_ref_enc = NULL heißt "nicht freigegeben"');
  assert.equal(count('budget_bank_accounts'), 2, 'NFA-015: das neu freigegebene Tagesgeld wird nicht gespeichert');
  assert.deepEqual(after.accounts.map((/** @type {any} */ a) => a.last_sync_at), before.accounts.map((/** @type {any} */ a) => a.last_sync_at));
  assert.deepEqual(after.entries, before.entries);
  // Abruf des nicht freigegebenen Kontos: 409 bank_account_not_granted.
  const sync = await call('POST', '/bank/sync', { account_id: joint.id });
  assert.equal(sync.status, 409);
  assert.equal(sync.body.reason, 'bank_account_not_granted');
});

test('FA-023: Erneuern ohne eines der bisherigen Konten - 409, Verbindung unverändert, neue Session widerrufen', async () => {
  const { connection_id: connectionId } = await connect(['Girokonto']);
  const before = snapshot(connectionId);
  fake.grantNext(['joint']);
  const flowId = await renew(connectionId);
  const newSession = String(fake.sessionIds().at(-1));
  const view = (await call('GET', `/bank/flows/${flowId}`)).body.data;
  assert.deepEqual(view.accounts.map((/** @type {any} */ a) => a.granted), [false]);
  const done = await call('POST', `/bank/flows/${flowId}/complete`);
  assert.equal(done.status, 409);
  assert.equal(done.body.reason, 'bank_renew_no_accounts');
  assert.deepEqual(snapshot(connectionId), before, 'Verbindung, Konten und Buchungen unverändert');
  assert.ok(fake.isRevoked(newSession), 'die neue Session ist widerrufen');
  const oldSession = openSecret(before.connection.session_ref_enc);
  assert.ok(oldSession.ok && !fake.isRevoked(oldSession.value), 'die alte Session bleibt');
  assert.equal(flowRow(flowId), undefined);
  assert.equal(count('budget_bank_accounts'), 1, 'das Gemeinschaftskonto wird nicht gespeichert');
});

test('NFA-012: nur der Eigentümer erneuert; unbekannte Verbindung 404', async () => {
  const { connection_id: connectionId } = await connect(['Girokonto']);
  const foreign = await call('POST', '/bank/flows', { kind: 'renew', connection_id: connectionId }, { id: OTHER, sid: 'sid-other' });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.body.reason, 'bank_not_owner');
  const unknown = await call('POST', '/bank/flows', { kind: 'renew', connection_id: 999999 });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.reason, 'bank_connection_not_found');
  const token = await call('POST', '/bank/flows', { kind: 'renew', connection_id: connectionId }, { method: 'api_token', scopes: ['budget:write'] });
  assert.equal(token.status, 403);
  assert.equal(token.body.reason, 'bank_session_required');
  assert.equal(count('budget_bank_link_flows'), 0);
});

test('NFA-009: keine Antwort der Suite enthält eine ganze IBAN oder eine Kennung des Dienstes', () => {
  const all = responses.join('\n');
  for (const iban of ['DE89370400440532013000', 'DE02120300000000202051']) assert.ok(!all.includes(iban), iban);
  for (const id of fake.sessionIds()) assert.ok(!all.includes(id), 'Session-Kennung');
});
