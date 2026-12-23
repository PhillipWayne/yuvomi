/**
 * Modul: Bank-Integration - Suite ui (B14, Einstellungen)
 * Zweck: Prüft die Bankverbindung in den Haushaltseinstellungen (FA-001) und die Bestätigung vor dem
 *        Umstellen auf gemeinsames Budget (FA-006, OP-09): Sichtbarkeit nur für Administratoren,
 *        Sätze zu den Fehlern des Servers, Bestätigung nur bei privaten verbundenen Konten mit deren
 *        Anzahl, Texte unter settings.bank.* in allen 27 Sprachen und keine Zugangsdaten im Speicher
 *        der Seite nach dem Speichern.
 * Ausführen: npm run test:bank-ui
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const LOCALES = new URL('../public/locales/', import.meta.url);
const read = (/** @type {string} */ path) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** Die Stubs des Loaders lesen ihre Vorgaben aus globalThis. */
const g = /** @type {any} */ (globalThis);

const { SETTINGS_SECTIONS } = await import('../public/settings/registry.ts');
const bank = await import('../public/settings/pages/admin-bank.ts');
const options = await import('../public/settings/pages/modules-options.ts');

test.afterEach(() => {
  delete g.__apiStub;
  delete g.__confirmModal;
});

test('nur Administratoren sehen den Bereich', async () => {
  const section = SETTINGS_SECTIONS.find((entry) => entry.id === 'admin-bank');
  assert.ok(section, 'der Abschnitt ist registriert');
  assert.equal(section.adminOnly, true);
  assert.equal(bank.isBankSettingsVisible({ role: 'admin' }), true);
  assert.equal(bank.isBankSettingsVisible({ role: 'member' }), false);
  assert.equal(bank.isBankSettingsVisible(null), false);

  let requests = 0;
  g.__apiStub = { get: async () => { requests += 1; return { data: {} }; } };
  let replaced = 0;
  await bank.render(/** @type {any} */ ({ replaceChildren: () => { replaced += 1; } }), { user: { role: 'member' } });
  assert.equal(requests, 0, 'ein Mitglied löst keine Anfrage aus');
  assert.equal(replaced, 1, 'und bekommt keinen Inhalt');
});

test('Fehler des Servers werden am Feld oder als Satz gezeigt', () => {
  const rejected = (/** @type {string} */ field) => ({ data: { reason: 'bank_access_rejected', params: { field } } });
  assert.deepEqual(bank.bankSaveFailure(rejected('application_id')),
    { field: 'application_id', message: 'settings.bank.errorApplicationId' });
  assert.deepEqual(bank.bankSaveFailure(rejected('private_key')),
    { field: 'private_key', message: 'settings.bank.errorPrivateKey' });
  assert.deepEqual(bank.bankSaveFailure(rejected('anything')).field, 'application_id');
  assert.deepEqual(bank.bankSaveFailure({ data: { reason: 'bank_service_unreachable' } }),
    { field: null, message: 'settings.bank.errorUnreachable' });
  assert.equal(bank.bankSaveFailure({ data: { reason: 'bank_service_rate_limited' } }).message, 'settings.bank.errorRateLimited');
  assert.equal(bank.bankSaveFailure({ data: { reason: 'bank_service_error' } }).message, 'settings.bank.errorService');
  assert.equal(bank.bankSaveFailure({ data: { reason: 'bank_session_required' } }).message, 'settings.bank.errorSession');
});

test('das Datum kommt als Tag, ein leerer Wert als nichts', () => {
  assert.equal(bank.bankDay('2026-12-23 10:11:12'), '2026-12-23');
  assert.equal(bank.bankDay('2026-12-23T10:11:12.000Z'), '2026-12-23');
  assert.equal(bank.bankDay(null), '');
  assert.equal(bank.bankDay('gestern'), '');
});

test('die Warnung vor dem Umstellen nennt die Zahl und erscheint nur bei privaten Konten', async () => {
  /** @type {Array<{ message: string, opts: any }>} */
  const asked = [];
  g.__confirmModal = async (/** @type {string} */ message, /** @type {any} */ opts) => { asked.push({ message, opts }); return true; };

  assert.equal(await options.confirmSharedBudget(0), true);
  assert.equal(asked.length, 0, 'ohne private Konten keine Rückfrage');

  assert.equal(await options.confirmSharedBudget(3), true);
  assert.equal(asked.length, 1, 'genau eine Rückfrage');
  assert.match(asked[0].opts.detail, /settings\.bank\.modeSwitchWarning/);
  assert.match(asked[0].opts.detail, /"count":3/, 'sie nennt die Anzahl');
  assert.equal(asked[0].opts.danger, true);

  g.__confirmModal = async () => false;
  assert.equal(await options.confirmSharedBudget(2), false, 'Abbrechen belässt den Modus');
});

test('die Zahl privater verbundener Konten kommt vom Server, Unbrauchbares zählt als keine', async () => {
  g.__apiStub = { get: async (/** @type {string} */ path) => { assert.equal(path, '/budget/bank/access'); return { data: { private_accounts: 4 } }; } };
  assert.equal(await bank.privateBankAccountCount(), 4);
  g.__apiStub = { get: async () => ({ data: { private_accounts: 'x' } }) };
  assert.equal(await bank.privateBankAccountCount(), 0);
  g.__apiStub = { get: async () => { throw new Error('offline'); } };
  await assert.rejects(() => bank.privateBankAccountCount(), 'ein Fehler wird nicht zu "keine"');
});

test('die Seite hält keine Zugangsdaten außerhalb des Formulars', () => {
  const source = read('../public/settings/pages/admin-bank.ts');
  assert.match(source, /applicationId\.value = ''/, 'die Eingabe wird nach dem Speichern geleert');
  assert.match(source, /privateKey\.value = ''/);
  assert.doesNotMatch(source, /localStorage|sessionStorage/, 'nichts davon im Browser-Speicher');
  assert.doesNotMatch(source, /value="\$\{esc\(access\./, 'kein Wert aus der Antwort in einem Feld');
  assert.match(source, /type="text"[\s\S]*readonly/, 'nur die Rücksprungadresse ist schreibgeschützt vorbelegt');
});

test('settings.bank.* steht in allen 27 Sprachen mit denselben Schlüsseln und Platzhaltern', () => {
  const files = readdirSync(LOCALES).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 27);
  const de = JSON.parse(read('../public/locales/de.json')).settings.bank;
  const keys = Object.keys(de).sort();
  assert.ok(keys.length >= 30);
  const placeholders = (/** @type {string} */ text) => (String(text).match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const file of files) {
    const section = JSON.parse(read(`../public/locales/${file}`)).settings.bank;
    assert.ok(section, `${file}: settings.bank fehlt`);
    assert.deepEqual(Object.keys(section).sort(), keys, `${file}: Schlüssel weichen ab`);
    for (const key of keys) {
      assert.ok(String(section[key]).trim(), `${file}: ${key} ist leer`);
      assert.equal(placeholders(section[key]), placeholders(de[key]), `${file}: ${key} Platzhalter`);
    }
  }
});

test('jeder Schlüssel, den die Seiten lesen, existiert', () => {
  const de = JSON.parse(read('../public/locales/de.json')).settings.bank;
  for (const path of ['../public/settings/pages/admin-bank.ts', '../public/settings/pages/modules-options.ts', '../public/settings/registry.ts']) {
    for (const match of read(path).matchAll(/settings\.bank\.(\w+)/g)) {
      assert.ok(match[1] in de, `${path}: settings.bank.${match[1]} fehlt in de.json`);
    }
  }
});
