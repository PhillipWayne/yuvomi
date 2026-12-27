/**
 * Modul: Bank-Integration - Suite other-bank (NFA-025, NFA-022)
 * Zweck: NFA-025: Eine weitere Bank kommt nur über `OFFERED_BANKS` in
 *        server/services/bank/institutions.ts hinzu. Die Suite lädt dafür
 *        institutions.ts mit EINER zusätzlichen Zeile für die Testbank der
 *        Attrappe (keine Sparkasse), jede andere Datei des Servers bleibt, wie
 *        sie ist. Mit der Testbank laufen Verbinden (AF-2), Übernahme mit
 *        Regel (AF-3), zweiter Abruf ohne Doppel, Sichtbarkeit und Erneuern
 *        unverändert durch. Außerdem: Außer institutions.ts kennt kein Code des
 *        Servers einen Banknamen.
 *        NFA-022: Nach Wiederherstellung auf einem anderen `BANK_SECRETS_KEY`
 *        meldet der Haushaltszugang „neu eintragen“ (`unreadable`), ein Abruf
 *        verweigert die Verbindung den Abruf mit „Freigabe erneuern“
 *        (`bank_consent_expired`, Zustand `expired`); nach neuem Zugang bleibt die
 *        Freigabe „erneuern“, und danach ruft die Verbindung wieder ab. Alle
 *        Buchungen, Regeln und Grenzen bleiben.
 * Ausführen: npm run test:bank-other-bank
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

process.env.DB_PATH = ':memory:';

const SERVICE_DIR = new URL('../server/services/bank/', import.meta.url);
const INSTITUTIONS = new URL('institutions.ts', SERVICE_DIR);
const MARKER = "{ key: 'sparkasse', match: /sparkasse/i },";
const EXTRA = "{ key: 'testbank', match: /^testbank$/i },";

// Der Lader ersetzt NUR den Text von institutions.ts im Speicher; auf der Platte bleibt die Datei, wie sie ist.
const hooks = `
export async function load(url, context, nextLoad) {
  const result = await nextLoad(url, context);
  if (!url.endsWith('/server/services/bank/institutions.ts')) return result;
  const text = String(result.source);
  if (!text.includes(${JSON.stringify(MARKER)})) throw new Error('marker of OFFERED_BANKS not found');
  return { ...result, source: text.replace(${JSON.stringify(MARKER)}, ${JSON.stringify(`${MARKER}\n  ${EXTRA}`)}) };
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`, import.meta.url);

const { startFlowHarness } = await import('./bank-flow-harness.js');
const h = await startFlowHarness();
const { fake, database, OWNER, OTHER, ADMIN, call, connect } = h;
test.after(() => h.close());

const { OFFERED_BANKS } = await import('../server/services/bank/institutions.ts');
const { waitForSync } = await import('../server/services/bank/sync-jobs.ts');
const { openSecret } = await import('../server/services/bank/secret-box.ts');

const count = (/** @type {string} */ table) => database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const bankEntries = () => database.prepare("SELECT COUNT(*) AS n FROM budget_entries WHERE origin = 'bank'").get().n;

test.beforeEach(() => { fake.grantNext(null); });

// ---------------------------------------------------------------------------
// NFA-025
// ---------------------------------------------------------------------------

test('NFA-025: der einzige Unterschied ist eine Zeile in institutions.ts; die Datei auf der Platte kennt die Testbank nicht', () => {
  assert.deepEqual(OFFERED_BANKS.map((b) => b.key), ['sparkasse', 'testbank', 'sandbox-mock']);
  const onDisk = readFileSync(INSTITUTIONS, 'utf8');
  assert.ok(!onDisk.includes('testbank'), 'in der Datei steht die Testbank nicht');
  assert.ok(onDisk.includes(MARKER));
});

test('NFA-025: außer institutions.ts kennt kein Code des Servers einen Banknamen', () => {
  /** @type {string[]} */
  const files = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|js)$/.test(entry.name)) files.push(path);
    }
  };
  walk(fileURLToPath(SERVICE_DIR));
  walk(fileURLToPath(new URL('../server/routes/budget/', import.meta.url)));
  const others = files.filter((f) => !f.endsWith('/bank/institutions.ts'));
  assert.ok(others.length > 10, 'die Suche sieht den Bank-Code');
  for (const file of others) {
    assert.ok(!/sparkasse|testbank/i.test(readFileSync(file, 'utf8')), `${file} nennt einen Banknamen`);
  }
});

test('NFA-025: die Testbank steht in der Institutsliste, Sparkassen bleiben, andere Nicht-Sparkassen nicht', async () => {
  const all = await call('GET', '/bank/institutions');
  assert.equal(all.status, 200);
  const names = all.body.data.map((/** @type {any} */ i) => i.name);
  assert.ok(names.includes('Testbank'));
  assert.ok(names.includes('Sparkasse KölnBonn') && names.includes('Hamburger Sparkasse'));
  assert.ok(!names.includes('Firmenkundenbank') && !names.includes('Nordea'));
  const found = await call('GET', `/bank/institutions?q=${encodeURIComponent('testbank')}`);
  assert.deepEqual(found.body.data.map((/** @type {any} */ i) => i.name), ['Testbank']);
});

test('NFA-025: AF-2 und AF-3 mit der Testbank - Verbinden, Übernahme mit Regel, zweiter Abruf ohne Doppel', async () => {
  const rule = await call('POST', '/bank/rules', { term: 'REWE', field: 'merchant', category: 'food' });
  assert.equal(rule.status, 201, rule.text);
  const connected = await connect(['Girokonto'], { institution: 'Testbank' });
  const connection = database.prepare('SELECT * FROM budget_bank_connections WHERE id = ?').get(connected.connection_id);
  assert.equal(connection.institution_name, 'Testbank');
  assert.equal(connection.owner_id, OWNER);
  const after = bankEntries();
  assert.ok(after > 0, 'Umsätze wurden übernommen');
  const rewe = database.prepare("SELECT * FROM budget_entries WHERE origin = 'bank' AND merchant = 'REWE Markt GmbH'").get();
  assert.equal(rewe.category, 'food', 'die Regel der Person wirkt wie bei einer Sparkasse');
  assert.equal(rewe.visibility, 'shared');

  const account = database.prepare('SELECT id FROM budget_bank_accounts WHERE connection_id = ?').get(connected.connection_id);
  const again = await call('POST', '/bank/sync', { account_id: account.id });
  assert.equal(again.status, 202, again.text);
  const job = await waitForSync(again.body.data.job_id);
  assert.equal(job?.summary.failed, 0);
  assert.equal(bankEntries(), after, 'ein zweiter Abruf erzeugt keine Doppel');
});

test('NFA-025: Sichtbarkeit und Erneuern der Testbank-Verbindung laufen wie bei einer Sparkasse', async () => {
  const connection = database.prepare("SELECT * FROM budget_bank_connections WHERE institution_name = 'Testbank'").get();
  const account = database.prepare('SELECT id, budget_account_id FROM budget_bank_accounts WHERE connection_id = ?').get(connection.id);
  const toPrivate = await call('PATCH', `/bank/accounts/${account.id}`, { visibility: 'private' });
  assert.equal(toPrivate.status, 200, toPrivate.text);
  assert.ok(toPrivate.body.data.updated_entries > 0);
  const hidden = await call('GET', '/?scope=household&q=REWE', undefined, { id: OTHER });
  assert.deepEqual(hidden.body.data, [], 'die zweite Person findet den Händler nicht');
  assert.equal((await call('PATCH', `/bank/accounts/${account.id}`, { visibility: 'shared' })).status, 200);

  const before = bankEntries();
  const started = await call('POST', '/bank/flows', { kind: 'renew', connection_id: connection.id });
  assert.equal(started.status, 201, started.text);
  const back = await fake.authorize(started.body.data.redirect_to);
  await call('GET', `/bank/callback?${new URLSearchParams({ state: String(back.state), code: String(back.code) })}`);
  const done = await call('POST', `/bank/flows/${started.body.data.flow_id}/complete`);
  assert.equal(done.status, 200, done.text);
  assert.deepEqual(done.body.data.renewed, [account.id]);
  assert.equal(bankEntries(), before);
});

// ---------------------------------------------------------------------------
// NFA-022
// ---------------------------------------------------------------------------

test('NFA-022: Wiederherstellung auf anderem Schlüssel - Zugang „neu eintragen“, Freigabe „erneuern“, Buchungen bleiben', async () => {
  const rulesBefore = count('budget_bank_rules');
  const entriesBefore = bankEntries();
  assert.ok(rulesBefore > 0 && entriesBefore > 0);
  const connection = database.prepare("SELECT * FROM budget_bank_connections WHERE institution_name = 'Testbank'").get();
  const account = database.prepare('SELECT * FROM budget_bank_accounts WHERE connection_id = ?').get(connection.id);
  assert.ok(openSecret(connection.session_ref_enc).ok);

  // Die Sicherung wird auf einem Gerät mit anderem BANK_SECRETS_KEY eingespielt.
  const originalKey = process.env.BANK_SECRETS_KEY;
  process.env.BANK_SECRETS_KEY = randomBytes(32).toString('hex');
  try {
    assert.equal(openSecret(connection.session_ref_enc).ok, false, 'die Kennungen sind nicht mehr lesbar');
    const access = await call('GET', '/bank/access', undefined, { id: ADMIN });
    assert.equal(access.status, 200);
    assert.equal(access.body.data.configured, true);
    assert.equal(access.body.data.unreadable, true, 'Haushaltszugang: neu eintragen');

    // Die Kennungen sind unlesbar: Verbindung und Konto zeigen „Freigabe erneuern“ (abgelaufen), kein Abruf.
    const listed = await call('GET', '/bank/connections');
    const shown = listed.body.data.find((/** @type {any} */ c) => c.id === connection.id);
    assert.equal(shown.state, 'expired', 'Freigabe erneuern');
    assert.equal(shown.accounts[0].state, 'expired');
    const failed = await call('POST', '/bank/sync', { account_id: account.id });
    assert.equal(failed.status, 409);
    assert.equal(failed.body.reason, 'bank_consent_expired', 'Freigabe erneuern, nicht „Zugang ungültig“');

    // Der Administrator trägt den Zugang neu ein; die Freigabe selbst bleibt unlesbar.
    const entered = await call('PUT', '/bank/access', { application_id: fake.applicationId, private_key: fake.privateKeyPem }, { id: ADMIN });
    assert.equal(entered.status, 200, entered.text);
    assert.equal(entered.body.data.unreadable, false);
    const stillFailing = await call('POST', '/bank/sync', { account_id: account.id });
    assert.equal(stillFailing.status, 409);
    assert.equal(stillFailing.body.reason, 'bank_consent_expired', 'Freigabe erneuern');

    // Erneuern über den Freigabe-Ablauf stellt die Kennungen unter dem neuen Schlüssel her.
    const started = await call('POST', '/bank/flows', { kind: 'renew', connection_id: connection.id });
    assert.equal(started.status, 201, started.text);
    const back = await fake.authorize(started.body.data.redirect_to);
    await call('GET', `/bank/callback?${new URLSearchParams({ state: String(back.state), code: String(back.code) })}`);
    const done = await call('POST', `/bank/flows/${started.body.data.flow_id}/complete`);
    assert.equal(done.status, 200, done.text);
    const renewed = database.prepare('SELECT account_ref_enc FROM budget_bank_accounts WHERE id = ?').get(account.id);
    assert.ok(openSecret(renewed.account_ref_enc).ok);
    const ok = await call('POST', '/bank/sync', { account_id: account.id });
    const okJob = await waitForSync(ok.body.data.job_id);
    assert.equal(okJob?.summary.failed, 0);
  } finally {
    process.env.BANK_SECRETS_KEY = originalKey;
  }
  assert.ok(bankEntries() >= entriesBefore, 'alle Buchungen bleiben');
  assert.equal(count('budget_bank_rules'), rulesBefore, 'alle Regeln bleiben');
});
