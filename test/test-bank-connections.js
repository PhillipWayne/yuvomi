/**
 * Modul: Bank-Integration - Suite connections (B6 Verbindungen, FA-017, B12 Routen)
 * Zweck: Prüft über HTTP gegen die Attrappe test/fake-enablebanking.js und
 *        echtes SQLite: Übersicht der eigenen Verbindungen mit Zustand in der
 *        Zeitzone des Haushalts (FA-022), Sichtbarkeitswechsel über das
 *        Register mit abgeglichenen Buchungen des Eigentümers und einer zweiten
 *        Person samt Liste und Suche (FA-005), Angleichen des Anfangsbestands
 *        eines vorhandenen Kontos (FA-004), Trennen eines von zwei Konten ohne
 *        und des letzten Kontos mit Widerruf (Buchführung der Attrappe), alle
 *        Buchungen bleiben, erneutes Verbinden ohne Doppel (FA-024, NFA-016),
 *        Abgleich aufheben mit Abo, Serie, Maske und 409 (FA-017), Rechte
 *        (NFA-012) und das Entfernen einer Person (Widerruf best effort).
 * Ausführen: npm run test:bank-connections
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
const { openSecret, sealSecret } = await import('../server/services/bank/secret-box.ts');
const { accountKeyForIban } = await import('../server/services/bank/normalize.ts');
const { waitForSync } = await import('../server/services/bank/sync-jobs.ts');
const { importAccountTransactions } = await import('../server/services/bank/import.ts');
const { listConnections } = await import('../server/services/bank/connections.ts');
const { removeUser } = await import('../server/services/user-removal.js');

const moduleDatabase = get();
const database = new Database(':memory:');
database.pragma('foreign_keys = ON');
database.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))");
database.exec('CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expired_at INTEGER NOT NULL)');
for (const m of MIGRATIONS) {
  if (typeof m.up === 'function') m.up(database); else database.exec(m.up);
  if (typeof m.afterUp === 'function') m.afterUp(database);
  database.prepare('INSERT INTO schema_migrations (version, description) VALUES (?, ?)').run(m.version, m.description);
}
_setTestDatabase(database);
moduleDatabase.close();
database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('language', 'de')").run();

const insertUser = database.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, 'x', ?)");
const OWNER = Number(insertUser.run('owner', 'Owner', 'member').lastInsertRowid);
const OTHER = Number(insertUser.run('other', 'Other', 'member').lastInsertRowid);
const ADMIN = Number(insertUser.run('admin', 'Admin', 'admin').lastInsertRowid);
const ROLES = new Map([[ADMIN, 'admin']]);

await saveAccess(get(), { application_id: fake.applicationId, private_key: fake.privateKeyPem }, ADMIN,
  createEnableBankingProvider({ baseUrl: fake.url }));

/**
 * Wer gerade anfragt.
 * @type {{ id: number, method: string, sid: string, moduleAccess: Record<string, string> | null, scopes: string[] | null }}
 */
const actor = { id: OWNER, method: 'session', sid: 'sid-owner', moduleAccess: null, scopes: null };
const app = await createBudgetApp({
  auth: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {() => void} */ next) => {
    req.authUserId = actor.id;
    req.authRole = ROLES.get(actor.id) ?? 'member';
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
  Object.assign(actor, { id: OWNER, method: 'session', sid: `sid-${as.id ?? OWNER}`, moduleAccess: null, scopes: null }, as);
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
const bankEntries = () => database.prepare("SELECT COUNT(*) AS n FROM budget_entries WHERE origin = 'bank'").get().n;
/** @param {number} id @returns {any} */
const entry = (id) => database.prepare('SELECT * FROM budget_entries WHERE id = ?').get(id);
/** @param {number} budgetAccountId @returns {any[]} */
const entriesOn = (budgetAccountId) => database.prepare('SELECT * FROM budget_entries WHERE account_id = ? ORDER BY date, id').all(budgetAccountId);
/** @param {'shared' | 'personal'} mode */
const setBudgetMode = (mode) => database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('budget_mode', ?)").run(mode);
/** Die Session-Kennung der Attrappe hinter einer Verbindung. @param {number} connectionId */
function sessionOf(connectionId) {
  const row = database.prepare('SELECT session_ref_enc FROM budget_bank_connections WHERE id = ?').get(connectionId);
  const opened = openSecret(row.session_ref_enc);
  assert.ok(opened.ok);
  return opened.value;
}

/** Jede Prüfung beginnt ohne Verbindungen, Register und übernommene Buchungen, im gemeinsamen Budget. */
test.beforeEach(() => {
  database.prepare('DELETE FROM budget_bank_link_flows').run();
  database.prepare('DELETE FROM budget_bank_connections').run();
  database.prepare('DELETE FROM budget_bank_transactions').run();
  database.prepare("DELETE FROM budget_entries WHERE origin = 'bank'").run();
  database.prepare("DELETE FROM sync_config WHERE key = 'household_timezone'").run();
  setBudgetMode('shared');
  fake.grantNext(null);
});

// ---------------------------------------------------------------------------
// Helfer: Verbinden über die Attrappe und direkt angelegte verbundene Konten
// ---------------------------------------------------------------------------

/**
 * Verbindet Konten der Attrappe über den Freigabe-Ablauf und wartet auf die
 * Erstübernahme. `targets` nennt je Konto ein vorhandenes Budget-Konto.
 * @param {string[]} names @param {{ as?: number, targets?: Record<string, number> }} [opts]
 */
async function connect(names, opts = {}) {
  const as = { id: opts.as ?? OWNER };
  const started = await call('POST', '/bank/flows', { institution: 'Sparkasse KölnBonn' }, as);
  assert.equal(started.status, 201, JSON.stringify(started.body));
  const back = await fake.authorize(started.body.data.redirect_to);
  const q = new URLSearchParams({ state: String(back.state), code: String(back.code) });
  const ret = await call('GET', `/bank/callback?${q}`, undefined, as);
  assert.equal(ret.status, 303);
  const flowId = started.body.data.flow_id;
  const flow = (await call('GET', `/bank/flows/${flowId}`, undefined, as)).body.data;
  const done = await call('POST', `/bank/flows/${flowId}/complete`, {
    accounts: names.map((name) => ({
      ref: flow.accounts.find((/** @type {any} */ a) => a.name === name).ref,
      target: opts.targets?.[name] ? { budget_account_id: opts.targets[name] } : { new_name: name },
      visibility: 'shared',
    })),
  }, as);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const job = await waitForSync(done.body.data.job_id);
  assert.equal(job?.status, 'done');
  assert.equal(job?.summary.failed, 0, JSON.stringify(job));
  return done.body.data;
}

let ibanCounter = 0;
/**
 * Ein verbundenes Konto wie nach dem Freigabe-Ablauf, direkt in der Datenbank.
 * @param {{ ownerId?: number, visibility?: 'shared' | 'private', startingBalance?: number }} [opts]
 */
function linkAccount(opts = {}) {
  const ownerId = opts.ownerId ?? OWNER;
  ibanCounter += 1;
  const iban = `DE${String(9000 + ibanCounter).padStart(20, '0')}`;
  const now = '2026-12-01T10:00:00Z';
  const budgetAccountId = Number(database.prepare(
    "INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by, bank_account_key) VALUES (?, 'checking', ?, 'EUR', ?, ?)",
  ).run(`Konto ${ibanCounter}`, opts.startingBalance ?? 0, ownerId, accountKeyForIban(iban)).lastInsertRowid);
  const connectionId = Number(database.prepare(`
    INSERT INTO budget_bank_connections (owner_id, provider, institution_name, session_ref_enc, consent_granted_at, consent_valid_until, created_at, updated_at)
    VALUES (?, 'enablebanking', 'Sparkasse Test', NULL, ?, '2027-06-01T00:00:00Z', ?, ?)
  `).run(ownerId, now, now, now).lastInsertRowid);
  const bankAccountId = Number(database.prepare(`
    INSERT INTO budget_bank_accounts (connection_id, budget_account_id, account_ref_enc, iban, account_key, bank_name, currency, visibility)
    VALUES (?, ?, ?, ?, ?, 'Girokonto', 'EUR', ?)
  `).run(connectionId, budgetAccountId, sealSecret('acc-ref'), iban, accountKeyForIban(iban), opts.visibility ?? 'shared').lastInsertRowid);
  return { bankAccountId, budgetAccountId, connectionId };
}

/**
 * @param {{ ref: string, date: string, cents: number, counterparty?: string | null, remittance?: string | null }} spec
 */
function txn(spec) {
  return {
    entryReference: spec.ref, bookingDate: spec.date, valueDate: spec.date, amountCents: spec.cents,
    currency: 'EUR', counterparty: spec.counterparty ?? null, remittance: spec.remittance ?? null,
  };
}

/** @param {number} bankAccountId @param {ReturnType<typeof txn>[]} txns @param {{ amount: number, date: string } | null} [balance] */
function importTxns(bankAccountId, txns, balance = null) {
  return importAccountTransactions(get(), { bankAccountId, transactions: txns, balance });
}

/**
 * Eine von Hand eingetragene Buchung.
 * @param {{ accountId: number, title?: string, amount: number, date: string, category?: string,
 *   ownerId?: number, visibility?: string }} e
 */
function manualEntry(e) {
  const owner = e.ownerId ?? OWNER;
  return Number(database.prepare(`
    INSERT INTO budget_entries (title, amount, category, date, created_by, owner_id, visibility, account_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(e.title ?? 'Hand', e.amount, e.category ?? 'food', e.date, owner, owner, e.visibility ?? 'shared', e.accountId).lastInsertRowid);
}

// ---------------------------------------------------------------------------
// Übersicht (FA-022)
// ---------------------------------------------------------------------------

test('FA-022: Person A sieht beide verbundenen Konten mit allen Angaben, Person B keines', async () => {
  const { connection_id: connectionId } = await connect(['Girokonto', 'Gemeinschaftskonto']);
  const own = await call('GET', '/bank/connections');
  assert.equal(own.status, 200, JSON.stringify(own.body));
  assert.equal(own.body.data.length, 1);
  const [connection] = own.body.data;
  assert.equal(connection.id, connectionId);
  assert.equal(connection.institution, 'Sparkasse KölnBonn');
  assert.equal(connection.state, 'active');
  assert.match(connection.valid_until_date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(connection.accounts.length, 2);
  const giro = connection.accounts.find((/** @type {any} */ a) => a.name === 'Girokonto');
  assert.equal(giro.iban_last4, '3000');
  assert.equal(giro.budget_account_name, 'Girokonto');
  assert.equal(giro.visibility, 'shared');
  assert.equal(giro.state, 'active');
  assert.ok(giro.last_sync_at, 'Zeitpunkt des letzten Abrufs');
  assert.equal(giro.oldest_booking_date, '2026-11-02');
  assert.ok(giro.imported_count > 0);
  assert.equal(giro.bank_balance, 1234.56);
  assert.equal(giro.balance_difference, 0, 'ein neues Konto ist an den Saldo der Bank angeglichen (FA-004)');
  const text = JSON.stringify(own.body);
  assert.ok(!text.includes('DE89') && !text.includes('370400440532013000'), 'keine volle IBAN');
  assert.ok(!text.includes('session_ref') && !text.includes('account_ref'), 'keine Kennungen des Dienstes');

  const foreign = await call('GET', '/bank/connections', undefined, { id: OTHER });
  assert.equal(foreign.status, 200);
  assert.deepEqual(foreign.body.data, []);
  const admin = await call('GET', '/bank/connections', undefined, { id: ADMIN });
  assert.deepEqual(admin.body.data, [], 'auch ein Administrator sieht fremde Verbindungen nicht');
});

test('FA-022: die Übersicht verlangt Schreibrecht am Budget', async () => {
  const readOnly = await call('GET', '/bank/connections', undefined, { moduleAccess: { budget: 'read' } });
  assert.equal(readOnly.status, 403);
  assert.equal(readOnly.body.reason, 'module_read_only');
  const token = await call('GET', '/bank/connections', undefined, { method: 'api_token', scopes: ['budget:read'] });
  assert.equal(token.status, 403);
  assert.equal(token.body.reason, 'bank_write_required');
  const writeToken = await call('GET', '/bank/connections', undefined, { method: 'api_token', scopes: ['budget:write'] });
  assert.equal(writeToken.status, 200, 'API-Tokens mit budget:write dürfen');
});

test('FA-022: Zustand aktiv, läuft bald ab (ab 7 Tagen), abgelaufen, widerrufen und je Konto nicht freigegeben', () => {
  database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('household_timezone', 'Europe/Berlin')").run();
  const { connectionId, bankAccountId } = linkAccount();
  const second = linkAccount();
  database.prepare('UPDATE budget_bank_accounts SET connection_id = ? WHERE id = ?').run(connectionId, second.bankAccountId);
  database.prepare("UPDATE budget_bank_connections SET consent_valid_until = '2027-03-20T12:00:00Z' WHERE id = ?").run(connectionId);
  /** @param {string} iso @returns {any} */
  const stateAt = (iso) => listConnections(get(), OWNER, { now: new Date(iso) })[0];
  assert.equal(stateAt('2027-03-12T10:00:00Z').state, 'active');
  assert.equal(stateAt('2027-03-13T10:00:00Z').state, 'expiring', 'sieben Tage vor Ablauf');
  const march15 = stateAt('2027-03-15T10:00:00Z');
  assert.equal(march15.state, 'expiring');
  assert.equal(march15.valid_until_date, '2027-03-20');
  assert.equal(stateAt('2027-03-20T22:30:00Z').state, 'expiring', 'am letzten Tag noch gültig');
  assert.equal(stateAt('2027-03-20T23:30:00Z').state, 'expired', 'in Berlin ist es schon der 21.03.');

  database.prepare("UPDATE budget_bank_connections SET consent_valid_until = '2027-03-20T23:30:00Z' WHERE id = ?").run(connectionId);
  assert.equal(stateAt('2027-03-15T10:00:00Z').valid_until_date, '2027-03-21', 'der letzte Tag in der Zeitzone des Haushalts');

  database.prepare('UPDATE budget_bank_accounts SET account_ref_enc = NULL WHERE id = ?').run(second.bankAccountId);
  const notGranted = stateAt('2027-01-10T10:00:00Z');
  assert.equal(notGranted.state, 'active');
  assert.equal(notGranted.accounts.find((/** @type {any} */ a) => a.id === bankAccountId).state, 'active');
  assert.equal(notGranted.accounts.find((/** @type {any} */ a) => a.id === second.bankAccountId).state, 'not_granted');
  assert.equal(stateAt('2027-05-10T10:00:00Z').accounts.find((/** @type {any} */ a) => a.id === second.bankAccountId).state,
    'not_granted', '"nicht freigegeben" geht allen anderen Zuständen vor');

  database.prepare("UPDATE budget_bank_connections SET revoked_at = '2027-01-01T00:00:00Z' WHERE id = ?").run(connectionId);
  assert.equal(stateAt('2027-01-10T10:00:00Z').state, 'revoked');
});

// ---------------------------------------------------------------------------
// Trennen (FA-024, NFA-016)
// ---------------------------------------------------------------------------

test('FA-024, NFA-016: Trennen eines von zwei Konten widerruft nicht, das letzte schon; alle Buchungen bleiben', async () => {
  const { connection_id: connectionId, account_ids: [first, second] } = await connect(['Girokonto', 'Gemeinschaftskonto']);
  const session = sessionOf(connectionId);
  const booked = bankEntries();
  assert.ok(booked > 0);
  const budgetIds = database.prepare('SELECT budget_account_id FROM budget_bank_accounts ORDER BY id').all()
    .map((/** @type {any} */ r) => r.budget_account_id);

  const one = await call('DELETE', `/bank/accounts/${first}`);
  assert.equal(one.status, 200, JSON.stringify(one.body));
  assert.deepEqual(one.body.data, { revoked_consent: false, connection_removed: false });
  assert.equal(fake.isRevoked(session), false, 'die Session trägt noch das zweite Konto');
  assert.equal(fake.requestsTo('session').filter((r) => r.method === 'DELETE').length, 0);
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_bank_accounts WHERE id = ?').get(first).n, 0,
    'Kontokennung, IBAN und Saldo des getrennten Kontos sind sofort gelöscht');
  assert.equal(count('budget_bank_connections'), 1);
  const overview = (await call('GET', '/bank/connections')).body.data;
  assert.deepEqual(overview[0].accounts.map((/** @type {any} */ a) => a.id), [second], 'das übrige Konto bleibt abrufbar');
  assert.equal(bankEntries(), booked, 'alle Buchungen bleiben');

  const accounts = (await call('GET', '/accounts')).body.data.accounts;
  const gone = accounts.find((/** @type {any} */ a) => a.id === budgetIds[0]);
  assert.deepEqual(gone.bank, { linked: false, last_sync_at: null, is_owner: false, disconnected: true },
    'das Budget-Konto bleibt und zeigt "Verbindung getrennt"');
  const refused = await call('POST', '/bank/sync', { account_id: first });
  assert.equal(refused.status, 404, 'für das getrennte Konto gibt es keinen Abruf');

  const last = await call('DELETE', `/bank/accounts/${second}`);
  assert.equal(last.status, 200, JSON.stringify(last.body));
  assert.deepEqual(last.body.data, { revoked_consent: true, connection_removed: true });
  assert.equal(fake.isRevoked(session), true, 'mit dem letzten Konto wird die Session widerrufen');
  assert.equal(count('budget_bank_connections'), 0);
  assert.equal(count('budget_bank_accounts'), 0);
  assert.equal(bankEntries(), booked, 'alle Buchungen bleiben');
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_accounts WHERE id IN (?, ?)').get(...budgetIds).n, 2);
  assert.deepEqual((await call('GET', '/bank/connections')).body.data, []);
});

test('FA-024: scheitert der Widerruf beim Dienst, wird trotzdem getrennt', async () => {
  const { account_ids: [only] } = await connect(['Girokonto']);
  fake.failNext({ endpoint: 'session', kind: 'server_error' });
  const res = await call('DELETE', `/bank/accounts/${only}`);
  fake.clearFailures();
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, { revoked_consent: false, connection_removed: true });
  assert.equal(count('budget_bank_connections'), 0);
});

test('FA-024: erneutes Verbinden desselben Kontos mit demselben Budget-Konto erzeugt keine Doppel', async () => {
  const { account_ids: [first] } = await connect(['Girokonto']);
  const budgetAccountId = database.prepare('SELECT budget_account_id FROM budget_bank_accounts WHERE id = ?').get(first).budget_account_id;
  const before = entriesOn(budgetAccountId).length;
  assert.ok(before > 0);
  assert.equal((await call('DELETE', `/bank/accounts/${first}`)).status, 200);

  await connect(['Girokonto'], { targets: { Girokonto: budgetAccountId } });
  assert.equal(entriesOn(budgetAccountId).length, before, 'bereits vorhandene Umsätze werden nicht doppelt angelegt');
  const [linked] = (await call('GET', '/bank/connections')).body.data[0].accounts;
  assert.equal(linked.budget_account_id, budgetAccountId);
  assert.equal(linked.imported_count, 0, 'kein Umsatz wurde neu übernommen');

  // Auch ein weiterer Abruf und ein neues Budget-Konto legen nichts doppelt an.
  const again = await call('POST', '/bank/sync', { account_id: linked.id });
  assert.equal(again.status, 202);
  assert.equal((await waitForSync(again.body.data.job_id))?.summary.created, 0);
  assert.equal((await call('DELETE', `/bank/accounts/${linked.id}`)).status, 200);
  const total = bankEntries();
  await connect(['Girokonto']);
  assert.equal(bankEntries(), total, 'auch mit einem neuen Budget-Konto entstehen keine Doppel');
});

// ---------------------------------------------------------------------------
// Rechte (NFA-012)
// ---------------------------------------------------------------------------

test('NFA-012: Nicht-Eigentümer, auch Administratoren, werden bei PATCH, DELETE und align-balance abgewiesen', async () => {
  setBudgetMode('personal');
  const { bankAccountId, connectionId } = linkAccount();
  importTxns(bankAccountId, [txn({ ref: 'rights-1', date: '2026-11-03', cents: -1000 })], { amount: 500, date: '2026-12-01' });
  const startBefore = database.prepare('SELECT a.starting_balance FROM budget_accounts a JOIN budget_bank_accounts ba ON ba.budget_account_id = a.id WHERE ba.id = ?').get(bankAccountId).starting_balance;
  for (const id of [OTHER, ADMIN]) {
    const patch = await call('PATCH', `/bank/accounts/${bankAccountId}`, { visibility: 'private' }, { id });
    assert.equal(patch.status, 403, JSON.stringify(patch.body));
    assert.equal(patch.body.reason, 'bank_not_owner');
    const align = await call('POST', `/bank/accounts/${bankAccountId}/align-balance`, undefined, { id });
    assert.equal(align.status, 403);
    assert.equal(align.body.reason, 'bank_not_owner');
    const del = await call('DELETE', `/bank/accounts/${bankAccountId}`, undefined, { id });
    assert.equal(del.status, 403);
    assert.equal(del.body.reason, 'bank_not_owner');
  }
  const row = database.prepare('SELECT visibility FROM budget_bank_accounts WHERE id = ?').get(bankAccountId);
  assert.equal(row.visibility, 'shared', 'die Sichtbarkeit ist unverändert');
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_bank_connections WHERE id = ?').get(connectionId).n, 1);
  const startAfter = database.prepare('SELECT a.starting_balance FROM budget_accounts a JOIN budget_bank_accounts ba ON ba.budget_account_id = a.id WHERE ba.id = ?').get(bankAccountId).starting_balance;
  assert.equal(startAfter, startBefore, 'der Anfangsbestand ist unverändert');

  assert.equal((await call('PATCH', '/bank/accounts/999999', { visibility: 'shared' })).body.reason, 'bank_account_not_found');
  assert.equal((await call('DELETE', '/bank/accounts/999999')).status, 404);
  assert.equal((await call('POST', '/bank/accounts/999999/align-balance')).status, 404);
  assert.equal((await call('DELETE', '/bank/accounts/abc')).status, 400);
});

test('FA-024, NFA-012, NFA-016: ein verbundenes Budget-Konto lässt sich nicht löschen; erst Trennen, dann Löschen ohne Doppel beim erneuten Verbinden', async () => {
  const { connection_id: connectionId, account_ids: [bankId] } = await connect(['Girokonto']);
  const session = sessionOf(connectionId);
  const { budget_account_id: budgetId } = database.prepare('SELECT budget_account_id FROM budget_bank_accounts WHERE id = ?').get(bankId);
  const before = entriesOn(budgetId).length;
  assert.ok(before > 0);
  const registerBefore = count('budget_bank_transactions');

  for (const as of [{ id: OTHER }, { id: ADMIN }, { id: OWNER }]) {
    const res = await call('DELETE', `/accounts/${budgetId}`, undefined, as);
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.reason, 'bank_account_connected');
  }
  assert.equal(count('budget_bank_connections'), 1, 'die Verbindung bleibt');
  assert.equal(count('budget_bank_transactions'), registerBefore, 'das Register bleibt');
  assert.equal(fake.isRevoked(session), false);
  assert.equal(entriesOn(budgetId).length, before);

  const other = await call('DELETE', `/bank/accounts/${bankId}`, undefined, { id: OTHER });
  assert.equal(other.status, 403);
  assert.equal(count('budget_bank_connections'), 1);

  const off = await call('DELETE', `/bank/accounts/${bankId}`);
  assert.equal(off.status, 200);
  assert.deepEqual(off.body.data, { revoked_consent: true, connection_removed: true });
  assert.equal(fake.isRevoked(session), true, 'beim letzten Konto verbucht die Attrappe einen Widerruf');

  // Erneutes Verbinden derselben IBAN mit demselben Budget-Konto: keine Doppel.
  const total = bankEntries();
  const again = await connect(['Girokonto'], { targets: { Girokonto: budgetId } });
  assert.equal(bankEntries(), total, 'erneutes Verbinden derselben IBAN legt keine Doppel an');
  assert.equal(entriesOn(budgetId).length, before);
  assert.equal((await call('DELETE', `/accounts/${budgetId}`)).status, 409, 'wieder verbunden, wieder gesperrt');

  // Nach dem Trennen lässt sich das Konto löschen; es bleibt keine Verbindung ohne Konto.
  assert.equal((await call('DELETE', `/bank/accounts/${again.account_ids[0]}`)).status, 200);
  assert.equal((await call('DELETE', `/accounts/${budgetId}`)).status, 204);
  assert.equal(count('budget_bank_connections'), 0);
  assert.equal(count('budget_bank_accounts'), 0);
  assert.deepEqual((await call('GET', '/bank/connections')).body.data, []);
});

// ---------------------------------------------------------------------------
// Sichtbarkeit ändern (FA-005)
// ---------------------------------------------------------------------------

test('FA-005: geteilt → privat → geteilt über das Register, mit abgeglichener Buchung des Eigentümers und einer zweiten Person', async () => {
  setBudgetMode('personal');
  const { bankAccountId, budgetAccountId } = linkAccount({ visibility: 'shared' });
  const foreign = manualEntry({ accountId: budgetAccountId, title: 'Medikamente', amount: -17, date: '2026-11-08', ownerId: OTHER, visibility: 'shared', category: 'health' });
  const own = manualEntry({ accountId: budgetAccountId, title: 'Bücher', amount: -18, date: '2026-11-08', visibility: 'shared' });
  const result = importTxns(bankAccountId, [
    txn({ ref: 'vis-17', date: '2026-11-08', cents: -1700, counterparty: 'Apotheke am Markt', remittance: 'Rezept 4711' }),
    txn({ ref: 'vis-18', date: '2026-11-09', cents: -1800, counterparty: 'Buchladen', remittance: 'Roman' }),
    txn({ ref: 'vis-19', date: '2026-11-10', cents: -1900, counterparty: 'Kino Lichtspiel', remittance: 'Karten' }),
  ]);
  assert.equal(result.matched, 2);
  assert.equal(result.created, 1);
  const created = entriesOn(budgetAccountId).find((r) => r.origin === 'bank');
  assert.equal(entry(foreign).merchant, 'Apotheke am Markt', 'geteilt: die fremde Buchung trägt den Händler');

  const toPrivate = await call('PATCH', `/bank/accounts/${bankAccountId}`, { visibility: 'private' });
  assert.equal(toPrivate.status, 200, JSON.stringify(toPrivate.body));
  assert.equal(toPrivate.body.data.updated_entries, 3);
  assert.equal(database.prepare('SELECT visibility FROM budget_bank_accounts WHERE id = ?').get(bankAccountId).visibility, 'private');
  assert.equal(entry(own).visibility, 'shared_amount', 'eigene abgeglichene Buchung: "Nur Betrag"');
  assert.equal(entry(created.id).visibility, 'shared_amount', 'eigene übernommene Buchung: "Nur Betrag"');
  const foreignRow = entry(foreign);
  assert.equal(foreignRow.merchant, null, 'die fremde Buchung verliert den Händler');
  assert.equal(foreignRow.remittance, null, 'und den Verwendungszweck');
  assert.equal(foreignRow.visibility, 'shared', 'ihre Sichtbarkeit bleibt');
  assert.equal(foreignRow.title, 'Medikamente', 'ihr Titel bleibt');
  assert.equal(foreignRow.category, 'health', 'ihre Kategorie bleibt');
  assert.equal(foreignRow.owner_id, OTHER);
  const prev = JSON.parse(foreignRow.bank_match_prev);
  assert.equal(prev.txn.merchant, 'Apotheke am Markt', 'die Werte bleiben nur in bank_match_prev.txn');
  assert.equal(prev.visibility, 'shared', 'die gemerkte vorherige Sichtbarkeit bleibt unberührt');

  // Für die zweite Person und den Administrator trägt keine lesbare Buchung mehr Händler oder Verwendungszweck.
  for (const id of [OTHER, ADMIN]) {
    const list = await call('GET', '/?month=2026-11&scope=household', undefined, { id });
    assert.equal(list.status, 200);
    const text = JSON.stringify(list.body);
    for (const word of ['Apotheke', 'Rezept', 'Buchladen', 'Roman', 'Kino', 'Karten', 'bank_match_prev']) {
      assert.ok(!text.includes(word), `${word} ist für Person ${id} nicht lesbar`);
    }
    const search = await call('GET', `/?q=${encodeURIComponent('Apotheke')}`, undefined, { id });
    assert.equal(search.body.data.length, 0, 'die Suche findet nichts über den verborgenen Händler');
  }
  const ownerSearch = await call('GET', `/?q=${encodeURIComponent('Kino')}`);
  assert.equal(ownerSearch.body.data.length, 1, 'der Eigentümer findet seine Buchung weiter');

  const toShared = await call('PATCH', `/bank/accounts/${bankAccountId}`, { visibility: 'shared' });
  assert.equal(toShared.status, 200);
  assert.equal(toShared.body.data.updated_entries, 3);
  assert.equal(entry(own).visibility, 'shared');
  assert.equal(entry(created.id).visibility, 'shared');
  assert.equal(entry(foreign).merchant, 'Apotheke am Markt', 'aus bank_match_prev.txn wiederhergestellt');
  assert.equal(entry(foreign).remittance, 'Rezept 4711');
  const otherSearch = await call('GET', `/?q=${encodeURIComponent('Apotheke')}`, undefined, { id: OTHER });
  assert.equal(otherSearch.body.data.length, 1, 'die Suche findet die Buchung wieder');
  const otherList = await call('GET', '/?month=2026-11&scope=household', undefined, { id: OTHER });
  const kino = otherList.body.data.find((/** @type {any} */ r) => r.id === created.id);
  assert.equal(kino.merchant, 'Kino Lichtspiel', 'alle sehen jede übernommene Buchung vollständig');
  assert.equal(kino.title, 'Kino Lichtspiel');
});

test('FA-005, FA-006: privat nur bei getrennten Budgets; ungültige Sichtbarkeit wird abgewiesen', async () => {
  const { bankAccountId } = linkAccount();
  const refused = await call('PATCH', `/bank/accounts/${bankAccountId}`, { visibility: 'private' });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.reason, 'bank_private_requires_personal_mode');
  const invalid = await call('PATCH', `/bank/accounts/${bankAccountId}`, { visibility: 'shared_amount' });
  assert.equal(invalid.status, 400);
  assert.equal(database.prepare('SELECT visibility FROM budget_bank_accounts WHERE id = ?').get(bankAccountId).visibility, 'shared');
});

// ---------------------------------------------------------------------------
// Kontostand angleichen (FA-004)
// ---------------------------------------------------------------------------

test('FA-004: vorhandenes Konto 1.000,00 €, Saldo 1.050,00 € - Angleichen zeigt 1.050,00 €, ohne Bestätigung bleibt es', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount({ startingBalance: 1000 });
  const none = await call('POST', `/bank/accounts/${bankAccountId}/align-balance`);
  assert.equal(none.status, 409, 'ohne Saldo der Bank');
  assert.equal(none.body.reason, 'bank_balance_unavailable');

  importTxns(bankAccountId, [], { amount: 1050, date: '2026-12-01' });
  const [account] = (await call('GET', '/bank/connections')).body.data[0].accounts;
  assert.equal(account.balance, 1000);
  assert.equal(account.balance_difference, 50, 'die Abweichung wird gezeigt');
  const declined = (await call('GET', '/accounts')).body.data.accounts.find((/** @type {any} */ a) => a.id === budgetAccountId);
  assert.equal(declined.starting_balance, 1000, 'ohne Bestätigung bleibt der Anfangsbestand');

  const aligned = await call('POST', `/bank/accounts/${bankAccountId}/align-balance`);
  assert.equal(aligned.status, 200, JSON.stringify(aligned.body));
  assert.equal(aligned.body.data.balance, 1050);
  assert.equal(aligned.body.data.bank_balance, 1050);
  const after = (await call('GET', '/accounts')).body.data.accounts.find((/** @type {any} */ a) => a.id === budgetAccountId);
  assert.equal(after.current_balance, 1050, 'Yuvomi zeigt 1.050,00 €');
  assert.equal(after.starting_balance, 1050);
  assert.equal((await call('GET', '/bank/connections')).body.data[0].accounts[0].balance_difference, 0);
});

// ---------------------------------------------------------------------------
// Abgleich aufheben (FA-017)
// ---------------------------------------------------------------------------

test('FA-017: aufgehobener Abgleich "Tanken" ergibt zwei Buchungen; ein erneuter Abruf verbindet nicht wieder', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, title: 'Tanken', amount: -60, date: '2026-11-10', category: 'transport' });
  const fuel = txn({ ref: 'fuel-17', date: '2026-11-12', cents: -6000, counterparty: 'Aral', remittance: 'Kartenzahlung' });
  assert.equal(importTxns(bankAccountId, [fuel]).matched, 1);
  assert.equal(entriesOn(budgetAccountId).length, 1);

  const res = await call('POST', `/bank/entries/${id}/unmatch`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(!JSON.stringify(res.body).includes('bank_match_prev'), 'bank_match_prev verlässt den Server nicht');
  assert.equal(res.body.data.entry.id, id);
  assert.equal(res.body.data.entry.bank_matched, false);
  assert.equal(res.body.data.created.bank_matched, false);
  const rows = entriesOn(budgetAccountId);
  assert.equal(rows.length, 2, 'zwei Buchungen');
  const tanken = entry(id);
  assert.equal(tanken.title, 'Tanken');
  assert.equal(tanken.amount, -60);
  assert.equal(tanken.date, '2026-11-10', 'Datum vor dem Abgleich');
  assert.equal(tanken.bank_match_prev, null, 'ohne Kennzeichen');
  assert.equal(tanken.merchant, null);
  assert.equal(tanken.remittance, null);
  assert.equal(tanken.bank_booking_date, null);
  assert.equal(tanken.category, 'transport');
  const created = rows.find((r) => r.id !== id);
  assert.equal(created.origin, 'bank');
  assert.equal(created.date, '2026-11-12', 'die übernommene Buchung vom 12.11.2026');
  assert.equal(created.amount, -60);
  assert.equal(created.merchant, 'Aral');
  assert.equal(created.title, 'Aral');
  assert.equal(created.owner_id, OWNER);
  assert.equal(created.visibility, 'shared');
  assert.equal(created.category, '__unassigned__');
  const register = database.prepare('SELECT entry_id, kind FROM budget_bank_transactions').all();
  assert.deepEqual(register, [{ entry_id: created.id, kind: 'created' }], 'das Register zeigt auf die eigene Buchung');

  const again = importTxns(bankAccountId, [fuel]);
  assert.equal(again.matched, 0, 'nicht wieder mit derselben Buchung verbunden');
  assert.equal(again.created, 0);
  assert.equal(entriesOn(budgetAccountId).length, 2);
  assert.equal(entry(id).bank_match_prev, null);

  const twice = await call('POST', `/bank/entries/${id}/unmatch`);
  assert.equal(twice.status, 409);
  assert.equal(twice.body.reason, 'bank_entry_not_matched');
  assert.equal((await call('POST', '/bank/entries/999999/unmatch')).status, 404);
});

test('FA-017: Abo-Zahlung - die Verlängerung wird zurückgenommen; danach geändertes Abo antwortet 409 bank_unmatch_stale', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const sub = (await call('POST', '/subscriptions', {
    name: 'Streaming', amount: 12.99, currency: 'EUR', billing_cycle: 'monthly',
    next_payment_date: '2026-11-15', account_id: budgetAccountId, reminder_enabled: true, reminder_days: 2,
  })).body.data;
  const paidId = sub.budget_entry_id;
  const before = entry(paidId);
  assert.equal(importTxns(bankAccountId, [txn({ ref: 'stream-17', date: '2026-11-16', cents: -1299, counterparty: 'Streaming GmbH' })]).matched, 1);
  const renewed = database.prepare('SELECT next_payment_date, occurrences_done, budget_entry_id FROM budget_subscriptions WHERE id = ?').get(sub.id);
  assert.equal(renewed.next_payment_date, '2026-12-15');
  const nextId = renewed.budget_entry_id;

  const res = await call('POST', `/bank/entries/${paidId}/unmatch`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const after = database.prepare('SELECT next_payment_date, occurrences_done, budget_entry_id FROM budget_subscriptions WHERE id = ?').get(sub.id);
  assert.deepEqual(after, { next_payment_date: '2026-11-15', occurrences_done: 0, budget_entry_id: paidId },
    'das Abo steht wie vor der Zahlung');
  assert.equal(entry(nextId), undefined, 'die beim Verlängern angelegte nächste Zahlung ist weg');
  const paid = entry(paidId);
  assert.equal(paid.date, before.date);
  assert.equal(paid.is_pending, before.is_pending);
  assert.equal(paid.bank_match_prev, null);
  const reminder = database.prepare("SELECT remind_at FROM reminders WHERE entity_type = 'subscription' AND entity_id = ?").get(sub.id);
  assert.match(String(reminder.remind_at), /^2026-11-13/, 'die Erinnerung steht wieder vor der alten Zahlung');
  const bank = entriesOn(budgetAccountId).filter((r) => r.origin === 'bank');
  assert.equal(bank.length, 1);
  assert.equal(bank[0].date, '2026-11-16');
  assert.equal(bank[0].amount, -12.99);

  // Ein zweites Abo wird abgeglichen und danach von Hand geändert.
  const other = (await call('POST', '/subscriptions', {
    name: 'Cloud', amount: 4.99, currency: 'EUR', billing_cycle: 'monthly', next_payment_date: '2026-11-20', account_id: budgetAccountId,
  })).body.data;
  assert.equal(importTxns(bankAccountId, [txn({ ref: 'cloud-17', date: '2026-11-20', cents: -499 })]).matched, 1);
  database.prepare("UPDATE budget_subscriptions SET next_payment_date = '2027-01-20' WHERE id = ?").run(other.id);
  const entriesBefore = entriesOn(budgetAccountId).length;
  const stale = await call('POST', `/bank/entries/${other.budget_entry_id}/unmatch`);
  assert.equal(stale.status, 409);
  assert.equal(stale.body.reason, 'bank_unmatch_stale');
  assert.ok(entry(other.budget_entry_id).bank_match_prev, 'der Abgleich bleibt bestehen');
  assert.equal(entry(other.budget_entry_id).date, '2026-11-20');
  assert.equal(entriesOn(budgetAccountId).length, entriesBefore, 'nichts wurde angelegt');
});

test('FA-017: erwartete Zahlung einer Serie wird wieder erwartet und bleibt eine Buchung im Monat', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const created = await call('POST', '/', {
    title: 'Miete', amount: -950, category: 'housing', date: '2026-11-01', is_recurring: 1, recurrence_confirm: 1, account_id: budgetAccountId,
  });
  assert.equal(created.status, 201);
  assert.equal(importTxns(bankAccountId, [txn({ ref: 'rent-17', date: '2026-12-02', cents: -95000, counterparty: 'Hausverwaltung' })]).matched, 1);
  const rent = entriesOn(budgetAccountId).find((r) => r.date === '2026-12-02' && r.title === 'Miete');
  const res = await call('POST', `/bank/entries/${rent.id}/unmatch`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const restored = entry(rent.id);
  assert.equal(restored.date, '2026-12-01');
  assert.equal(restored.is_pending, 1, 'wieder erwartet');
  assert.equal(restored.due_date, null);
  await call('GET', `/?month=2026-12&account_id=${budgetAccountId}`);
  const december = entriesOn(budgetAccountId).filter((r) => r.date.startsWith('2026-12'));
  assert.equal(december.filter((r) => r.title === 'Miete').length, 1, 'kein zweites Vorkommen der Serie');
  assert.equal(december.filter((r) => r.origin === 'bank').length, 1, 'und die übernommene Buchung');
});

test('FA-017: Schreibrecht an der Buchung; die Antwort ist maskiert', async () => {
  setBudgetMode('personal');
  const { bankAccountId, budgetAccountId } = linkAccount({ visibility: 'shared' });
  const foreign = manualEntry({ accountId: budgetAccountId, title: 'Apotheke', amount: -23, date: '2026-11-05', ownerId: OTHER });
  assert.equal(importTxns(bankAccountId, [txn({ ref: 'mask-17', date: '2026-11-05', cents: -2300, counterparty: 'Apotheke Nord', remittance: 'Rezept' })]).matched, 1);
  assert.equal((await call('PATCH', `/bank/accounts/${bankAccountId}`, { visibility: 'private' })).status, 200);

  const refused = await call('POST', `/bank/entries/${foreign}/unmatch`, undefined, { id: ADMIN });
  assert.equal(refused.status, 403, 'kein Admin-Vorrecht');
  assert.equal(refused.body.reason, 'bank_entry_not_editable');
  assert.ok(entry(foreign).bank_match_prev);

  const res = await call('POST', `/bank/entries/${foreign}/unmatch`, undefined, { id: OTHER });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.entry.title, 'Apotheke', 'die eigene Buchung vollständig');
  assert.equal(res.body.data.entry.merchant, null);
  const created = res.body.data.created;
  assert.equal(created.details_hidden, true, 'die neue Buchung gehört dem Eigentümer des privaten Kontos');
  assert.equal(created.title, '');
  assert.equal(created.merchant, null);
  assert.equal(created.remittance, null);
  assert.equal(created.amount, -23, 'Betrag und Datum bleiben sichtbar');
  assert.ok(!JSON.stringify(res.body).includes('Rezept'), 'kein Verwendungszweck des privaten Kontos');
  const row = entry(created.id);
  assert.equal(row.owner_id, OWNER);
  assert.equal(row.visibility, 'shared_amount', 'aktuelle Sichtbarkeit des verbundenen Kontos');
  assert.equal(row.merchant, 'Apotheke Nord');
});

// ---------------------------------------------------------------------------
// Entfernen einer Person (NFA-016)
// ---------------------------------------------------------------------------

test('NFA-016: das Entfernen einer Person löscht ihre Verbindungen und widerruft die Session (best effort); Buchungen bleiben', async () => {
  const LEAVER = Number(insertUser.run(`leaver-${Date.now()}`, 'Leaver', 'member').lastInsertRowid);
  const { connection_id: connectionId } = await connect(['Girokonto'], { as: LEAVER });
  const session = sessionOf(connectionId);
  const booked = bankEntries();
  assert.ok(booked > 0);

  const result = removeUser(get(), LEAVER);
  assert.equal(result.outcome, 'deactivated', 'die übernommenen Buchungen sind eine Spur im Haushalt');
  assert.equal(count('budget_bank_connections'), 0, 'die Verbindung ist im selben Vorgang gelöscht');
  assert.equal(count('budget_bank_accounts'), 0);
  assert.equal(bankEntries(), booked, 'die Buchungen bleiben');
  const deadline = Date.now() + 5000;
  while (!fake.isRevoked(session) && Date.now() < deadline) {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  assert.equal(fake.isRevoked(session), true, 'die Session ist beim Dienst widerrufen');
});

test('NFA-009: keine Antwort der Suite enthält eine volle IBAN oder eine Kennung des Dienstes', () => {
  const text = responses.join('\n');
  for (const iban of ['DE89370400440532013000', 'DE89 3704 0044 0532 0130 00', 'DE02120300000000202051']) {
    assert.ok(!text.includes(iban), `IBAN ${iban} steht in keiner Antwort`);
  }
  for (const id of fake.sessionIds()) assert.ok(!text.includes(id), 'keine Session-Kennung');
});
