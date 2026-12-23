/**
 * Modul: Bank-Integration - Suite secrets
 * Zweck: Tresor (secret-box.ts) und BANK_SECRETS_KEY aus auto-secrets.js, dazu
 *        die Querschnittsprüfung eines vollständigen Durchlaufs gegen die
 *        Attrappe (Verbinden, Abruf, Lesewege, Sichtbarkeit, Erneuern, Trennen,
 *        Fehler des Dienstes):
 *          - NFA-009: Testzugangsdaten (Anwendungskennung, privater Schlüssel),
 *            Session- und Kontokennungen stehen nicht im Klartext in der
 *            Datenbankdatei, einer Sicherung, dem Export, dem Protokoll und
 *            keiner Antwort; die Suche nach ihnen ergibt null Treffer.
 *          - NFA-017: Das Protokoll des Durchlaufs enthält weder Testhändler,
 *            Gegenparteien, Verwendungszwecke, Beträge noch ganze IBAN noch
 *            Geheimnisse, aber Kennungen, Anzahlen und `reason`.
 *          - NFA-012: Jede Handlung des Eigentümers (abrufen, erneuern,
 *            Sichtbarkeit ändern, trennen, Regeln) und des Administrators
 *            (Haushaltszugang ändern) wird bei nicht Berechtigten abgewiesen,
 *            ohne dass sich etwas ändert.
 * Ausführen: npm run test:bank-secrets
 */
import { startFlowHarness, logged } from './bank-flow-harness.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { FAKE_SECRETS_IN_DATA } from './fake-enablebanking.js';
import { sealSecret, openSecret, parseSecretKey } from '../server/services/bank/secret-box.ts';
import { applyAutoSecrets, _resetAutoSecretState } from '../server/utils/auto-secrets.js';

const KEY = randomBytes(32).toString('hex');
const OTHER_KEY = randomBytes(32).toString('hex');

test('Rundlauf mit v1-Präfix, 12-Byte-IV und frischem IV je Aufruf', () => {
  const a = sealSecret('geheim ü€', KEY);
  const b = sealSecret('geheim ü€', KEY);
  assert.match(a, /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]*$/);
  assert.equal(a.split(':').length, 4);
  assert.equal(Buffer.from(a.split(':')[1], 'base64').length, 12);
  assert.notEqual(a, b);
  assert.deepEqual(openSecret(a, KEY), { ok: true, value: 'geheim ü€' });
  assert.deepEqual(openSecret(sealSecret('', KEY), KEY), { ok: true, value: '' });
  assert.ok(!a.includes('geheim'));
});

test('Manipulation wird erkannt, ohne Ausnahme', () => {
  const [p, iv, tag, ct] = sealSecret('wert-123', KEY).split(':');
  const flip = (/** @type {string} */ b64) => { const x = Buffer.from(b64, 'base64'); x[0] ^= 1; return x.toString('base64'); };
  for (const bad of [`${p}:${iv}:${tag}:${flip(ct)}`, `${p}:${iv}:${flip(tag)}:${ct}`, `${p}:${flip(iv)}:${tag}:${ct}`]) {
    assert.deepEqual(openSecret(bad, KEY), { ok: false, reason: 'unreadable' });
  }
});

test('falscher Schlüssel, fehlender Schlüssel und fremdes Format sind erkennbar', () => {
  const sealed = sealSecret('wert', KEY);
  assert.deepEqual(openSecret(sealed, OTHER_KEY), { ok: false, reason: 'unreadable' });
  assert.deepEqual(openSecret(sealed, 'zu-kurz'), { ok: false, reason: 'no-key' });
  for (const bad of ['', 'klartext', 'v2:a:b:c', 'v1:a:b', null, undefined, 42]) {
    assert.equal(openSecret(bad, KEY).ok, false);
  }
  assert.throws(() => sealSecret('x', 'zu-kurz'), /BANK_SECRETS_KEY/);
});

test('Schlüssel: Hex und base64 mit 32 Byte', () => {
  const raw = randomBytes(32);
  assert.deepEqual(parseSecretKey(raw.toString('hex')), raw);
  assert.deepEqual(parseSecretKey(raw.toString('base64')), raw);
  assert.equal(parseSecretKey('abc'), null);
  assert.equal(parseSecretKey(undefined), null);
});

test('Ohne Umgebungsvariable entsteht .secrets/BANK_SECRETS_KEY neben der Datenbank', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bank-secrets-'));
  const log = { info() {}, warn() {} };
  try {
    _resetAutoSecretState();
    /** @type {Record<string, string>} */
    const env = { DB_PATH: join(dir, 'yuvomi.db'), SESSION_SECRET: 'x' };
    applyAutoSecrets({ env, log });
    const file = join(dir, '.secrets', 'BANK_SECRETS_KEY');
    const stored = readFileSync(file, 'utf8').trim();
    assert.equal(parseSecretKey(stored)?.length, 32);
    assert.equal(env.BANK_SECRETS_KEY, stored);
    assert.equal(statSync(file).mode & 0o077, 0);
    // zweiter Start liest dieselbe Datei
    /** @type {Record<string, string>} */
    const again = { DB_PATH: env.DB_PATH, SESSION_SECRET: 'x' };
    applyAutoSecrets({ env: again, log });
    assert.equal(again.BANK_SECRETS_KEY, stored);
    assert.deepEqual(openSecret(sealSecret('a', again.BANK_SECRETS_KEY), stored), { ok: true, value: 'a' });
    // ausdrücklicher Wert gewinnt
    const own = { DB_PATH: env.DB_PATH, SESSION_SECRET: 'x', BANK_SECRETS_KEY: KEY };
    applyAutoSecrets({ env: own, log });
    assert.equal(own.BANK_SECRETS_KEY, KEY);
  } finally {
    _resetAutoSecretState();
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Vollständiger Durchlauf gegen die Attrappe (NFA-009, NFA-012, NFA-017)
// ---------------------------------------------------------------------------

const h = await startFlowHarness();
const { fake, database, call, connect, sessionOf, responses } = h;
const { OWNER, ADMIN } = h;
const STRANGER = h.OTHER;
test.after(() => h.close());

const { waitForSync } = await import('../server/services/bank/sync-jobs.ts');

/** Roh abgerufener Text (Export), damit auch Dateien in die Suche eingehen. @type {string[]} */
const files = [];

/** @param {string} path @param {number} [as] */
async function download(path, as = OWNER) {
  const res = await call('GET', path, undefined, { id: as });
  files.push(res.text);
  return res;
}

/** Was in der Attrappe als Geheimnis des Durchlaufs gilt. */
function testSecrets() {
  const keyBody = fake.privateKeyPem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  /** @type {string[]} */
  const values = [fake.applicationId, 'BEGIN PRIVATE KEY', keyBody.slice(0, 64), keyBody.slice(100, 164), keyBody.slice(-80, -16)];
  for (const id of fake.sessionIds()) {
    values.push(id);
    for (const account of fake.session(id)?.accounts ?? []) values.push(account.uid);
  }
  return values;
}

/** @param {string} where @param {string} haystack @param {string[]} needles */
function assertNone(where, haystack, needles) {
  for (const needle of needles) assert.ok(!haystack.includes(needle), `${where} enthält "${needle.slice(0, 12)}…"`);
}

/** @param {number} id @returns {Record<string, unknown[]>} */
function snapshot(id) {
  const rows = (/** @type {string} */ sql) => database.prepare(sql).all(id);
  return {
    access: database.prepare('SELECT * FROM budget_bank_access').all(),
    connections: rows('SELECT * FROM budget_bank_connections WHERE owner_id = ?'),
    accounts: rows('SELECT ba.* FROM budget_bank_accounts ba JOIN budget_bank_connections c ON c.id = ba.connection_id WHERE c.owner_id = ?'),
    rules: rows('SELECT * FROM budget_bank_rules WHERE owner_id = ?'),
    entries: database.prepare('SELECT * FROM budget_entries ORDER BY id').all(),
    flows: database.prepare('SELECT id FROM budget_bank_link_flows').all(),
  };
}

test('Durchlauf: Verbinden, Regel, Abruf, Lesewege, Sichtbarkeit, Fehler des Dienstes, Erneuern, Trennen', async () => {
  const rule = await call('POST', '/bank/rules', { term: 'REWE', field: 'merchant', category: 'food' });
  assert.equal(rule.status, 201, rule.text);
  const first = await connect(['Girokonto']);
  const connectionId = first.connection_id;
  const [giro] = first.account_ids;
  const second = await connect(['Gemeinschaftskonto'], { as: ADMIN, visibility: 'private' });
  const [joint] = second.account_ids;

  // Abruf mit einem Fehler des Dienstes, dann erfolgreich (Wiederholung ohne Doppel).
  fake.failNext({ endpoint: 'transactions', kind: 'rate_limited', retryAfter: '1' });
  const limited = await call('POST', '/bank/sync', { account_id: giro });
  assert.equal(limited.status, 202);
  await waitForSync(limited.body.data.job_id);
  const retried = await call('POST', '/bank/sync', { account_id: giro });
  const job = await waitForSync(retried.body.data.job_id);
  assert.equal(job?.status, 'done');
  assert.equal((await call('GET', `/bank/sync/${retried.body.data.job_id}`)).status, 200);

  // Lesewege mit Händlern, Verwendungszwecken und Beträgen.
  const month = '2026-11';
  assert.equal((await download(`/?scope=household&month=${month}`)).status, 200);
  assert.equal((await download(`/?scope=household&month=${month}`, ADMIN)).status, 200);
  assert.equal((await download(`/summary?month=${month}&scope=household`)).status, 200);
  assert.equal((await download(`/stats?month=${month}&scope=household`)).status, 200);
  assert.equal((await download('/accounts')).status, 200);
  assert.equal((await download('/bank/connections')).status, 200);
  assert.equal((await download('/bank/access', ADMIN)).status, 200);
  assert.equal((await download('/bank/status')).status, 200);
  assert.equal((await download('/limits/notices')).status, 200);
  assert.equal((await download('/?scope=household&q=REWE')).status, 200);
  const exported = await download(`/export?scope=household&month=${month}`);
  assert.equal(exported.status, 200);
  assert.match(exported.text, /REWE Markt GmbH/, 'der Export des Eigentümers trägt den Händler (Gegenprobe der Suche unten)');

  // Sichtbarkeit, Angleichen, Rechte-Fehler, abgelehnte Eingaben (die Protokollzeilen mit reason).
  assert.equal((await call('PATCH', `/bank/accounts/${giro}`, { visibility: 'private' })).status, 200);
  assert.equal((await download(`/export?scope=household&month=${month}`, STRANGER)).status, 200);
  assert.equal((await call('PATCH', `/bank/accounts/${giro}`, { visibility: 'shared' })).status, 200);
  assert.equal((await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: 'kaputt' }, { id: ADMIN })).status, 400);

  // Erneuern der ersten Verbindung, Trennen beider Konten.
  const started = await call('POST', '/bank/flows', { kind: 'renew', connection_id: connectionId });
  assert.equal(started.status, 201, started.text);
  const back = await fake.authorize(started.body.data.redirect_to);
  await call('GET', `/bank/callback?${new URLSearchParams({ state: String(back.state), code: String(back.code) })}`);
  assert.equal((await call('POST', `/bank/flows/${started.body.data.flow_id}/complete`)).status, 200);
  assert.equal((await call('DELETE', `/bank/accounts/${joint}`, undefined, { id: ADMIN })).status, 200);
  assert.equal((await call('DELETE', `/bank/accounts/${giro}`)).status, 200);
  assert.ok(fake.sessionIds().length >= 3);
});

test('NFA-009: Testgeheimnisse stehen nicht im Klartext in Datenbankdatei, Sicherung, Export, Protokoll und Antworten', () => {
  const secrets = testSecrets();
  assert.ok(secrets.length > 8, 'Zugangsdaten, Sessions und Kontokennungen sind gesammelt');
  // Gegenprobe: ein Wert, der verschlüsselt gespeichert wurde, steht tatsächlich in der Datenbank - nur nicht lesbar.
  const sealed = database.prepare('SELECT credentials_enc FROM budget_bank_access').get().credentials_enc;
  assert.match(sealed, /^v1:/);
  assert.ok(openSecret(sealed).ok);

  const dump = database.serialize().toString('latin1');
  assertNone('Datenbankdatei', dump, secrets);
  assertNone('Datenbankdatei (UTF-16)', database.serialize().toString('utf16le'), secrets.map((x) => x.slice(0, 16)).filter((x) => x.length >= 16));

  const dir = mkdtempSync(join(tmpdir(), 'bank-backup-'));
  try {
    const file = join(dir, 'backup.db');
    database.prepare('VACUUM INTO ?').run(file);
    assertNone('Sicherung', readFileSync(file).toString('latin1'), secrets);
  } finally { rmSync(dir, { recursive: true, force: true }); }

  assertNone('Export', files.join('\n'), secrets);
  assertNone('Protokoll', logged.join('\n'), secrets);
  assertNone('Antworten', responses.join('\n'), secrets);
  assertNone('Protokoll', logged.join('\n'), [process.env.BANK_SECRETS_KEY ?? 'unset']);
  assertNone('Antworten', responses.join('\n'), [process.env.BANK_SECRETS_KEY ?? 'unset']);
  assert.ok(files.length > 5 && responses.length > 30 && logged.length > 5, 'die Suche hatte etwas zu durchsuchen');
});

test('NFA-017: das Protokoll des Durchlaufs enthält keinen Testhändler, keine IBAN, keine Beträge, keine Geheimnisse', () => {
  const log = logged.join('\n');
  assert.match(log, /bank connection created/, 'Gegenprobe: die Zeilen des Durchlaufs sind erfasst');
  assert.match(log, /bank_|reason|connection/i);
  const names = [
    ...FAKE_SECRETS_IN_DATA, 'Erika Mustermann', 'Max Mustermann', 'Stadtwerke', 'Abschlag Strom', 'Anteil Strom', 'Tankstelle',
    'REWE SAGT DANKE', 'DE89 3704 0044 0532 0130 00', 'DE02500105170137075030', 'Girokonto', 'Gemeinschaftskonto',
    '42.17', '2500.00', '9.99', '1234.56', '1200.00',
  ];
  assertNone('Protokoll', log, names);
  assertNone('Protokoll', log, testSecrets());
  assert.ok(!/DE\d{2}[ ]?\d{4}[ ]?\d{4}[ ]?\d{4}[ ]?\d{4}[ ]?\d{2}/.test(log), 'keine ganze IBAN in irgendeiner Schreibweise');
  const jwt = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/;
  assert.ok(!jwt.test(log), 'kein JWT');
  assert.ok(!/(Bearer |authorization)/i.test(log), 'keine Kopfzeilen');
});

// ---------------------------------------------------------------------------
// NFA-012: Negativtests jeder Eigentümer- und Administratorhandlung
// ---------------------------------------------------------------------------

test('NFA-012: abrufen, erneuern, Sichtbarkeit ändern, trennen und Regeln - nicht berechtigte Personen, auch Administratoren, werden abgewiesen', async () => {
  fake.grantNext(null);
  const rule = await call('POST', '/bank/rules', { term: 'STADTWERKE', field: 'merchant', category: 'housing' });
  assert.equal(rule.status, 201, rule.text);
  const { connection_id: connectionId, account_ids: [accountId] } = await connect(['Gemeinschaftskonto']);
  const ownerJob = await call('POST', '/bank/sync', { account_id: accountId });
  assert.equal(ownerJob.status, 202);
  await waitForSync(ownerJob.body.data.job_id);
  const session = sessionOf(connectionId);
  const before = JSON.stringify(snapshot(OWNER));

  for (const as of [{ id: STRANGER }, { id: ADMIN }]) {
    const who = as.id === ADMIN ? 'Administrator' : 'zweite Person';
    const expect = async (/** @type {string} */ what, /** @type {Promise<{ status: number, body: any }>} */ pending, /** @type {number[]} */ statuses, /** @type {string} */ reason) => {
      const res = await pending;
      assert.ok(statuses.includes(res.status), `${who}: ${what} -> ${res.status} ${JSON.stringify(res.body)}`);
      if (reason) assert.equal(res.body.reason, reason, `${who}: ${what}`);
    };
    // abrufen
    await expect('abrufen', call('POST', '/bank/sync', { account_id: accountId }, as), [403], 'bank_not_owner');
    await expect('Abrufergebnis lesen', call('GET', `/bank/sync/${ownerJob.body.data.job_id}`, undefined, as), [404], 'bank_sync_not_found');
    // erneuern
    await expect('erneuern', call('POST', '/bank/flows', { kind: 'renew', connection_id: connectionId }, as), [403], 'bank_not_owner');
    // Sichtbarkeit
    await expect('Sichtbarkeit', call('PATCH', `/bank/accounts/${accountId}`, { visibility: 'private' }, as), [403], 'bank_not_owner');
    await expect('Anfangsbestand angleichen', call('POST', `/bank/accounts/${accountId}/align-balance`, undefined, as), [403], 'bank_not_owner');
    // trennen
    await expect('trennen', call('DELETE', `/bank/accounts/${accountId}`, undefined, as), [403], 'bank_not_owner');
    await expect('Budget-Konto löschen', call('DELETE', `/accounts/${database.prepare('SELECT budget_account_id AS id FROM budget_bank_accounts WHERE id = ?').get(accountId).id}`, undefined, as), [409], 'bank_account_connected');
    // Regeln der Person
    const ruleId = rule.body.data.id;
    await expect('Regel ändern', call('PUT', `/bank/rules/${ruleId}`, { term: 'FREMD', field: 'merchant', category: 'food' }, as), [404], '');
    await expect('Regel löschen', call('DELETE', `/bank/rules/${ruleId}`, undefined, as), [404], '');
    await expect('Regel anwenden', call('POST', `/bank/rules/${ruleId}/apply`, undefined, as), [404], '');
    // Einsicht in fremde Verbindungen und Regeln
    assert.deepEqual((await call('GET', '/bank/connections', undefined, as)).body.data, [], `${who}: sieht keine Verbindung des Eigentümers`);
    assert.ok(!(await call('GET', '/bank/rules', undefined, as)).text.includes('STADTWERKE'), `${who}: sieht keine Regel des Eigentümers`);
  }

  assert.equal(JSON.stringify(snapshot(OWNER)), before, 'nichts hat sich geändert');
  assert.equal(fake.isRevoked(session), false, 'keine Session wurde widerrufen');
});

test('NFA-012: der Haushaltszugang lässt sich nur als Administrator mit Browsersitzung ändern', async () => {
  const before = JSON.stringify(database.prepare('SELECT * FROM budget_bank_access').all());
  const body = { application_id: fake.applicationId, private_key: fake.privateKeyPem };
  for (const id of [OWNER, STRANGER]) {
    const as = { id };
    for (const [method, payload] of /** @type {const} */ ([['GET', undefined], ['PUT', body], ['DELETE', undefined]])) {
      const res = await call(method, '/bank/access', payload, as);
      assert.equal(res.status, 403, `${method} als Mitglied`);
    }
  }
  for (const [method, payload] of /** @type {const} */ ([['PUT', body], ['DELETE', undefined]])) {
    const res = await call(method, '/bank/access', payload, { id: ADMIN, method: 'api_token', scopes: null });
    assert.equal(res.status, 403, `${method} mit API-Token`);
    assert.equal(res.body.reason, 'bank_session_required');
  }
  assert.equal(JSON.stringify(database.prepare('SELECT * FROM budget_bank_access').all()), before, 'der Zugang ist unverändert');
  assert.ok(database.prepare('SELECT COUNT(*) AS n FROM budget_bank_connections').get().n > 0, 'Verbindungen bleiben');
});
