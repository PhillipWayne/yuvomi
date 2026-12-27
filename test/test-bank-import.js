/**
 * Modul: Bank-Integration - Suite import (B7 Übernahme eines Kontos)
 * Zweck: Prüft die Übernahme gebuchter Umsätze gegen echtes SQLite:
 *        FA-010 normale Buchung mit Herkunft Bank (Titel, Verwendungszweck,
 *        Monatsübersicht, Liste, Suche; Änderungen bleiben; gelöscht bleibt
 *        gelöscht; erst gebucht wird übernommen), FA-011 keine Doppel
 *        (gleicher Zeitraum, unterbrochener Abruf, zwei echte gleiche
 *        Umsätze, erneuerte Freigabe und neu verbundenes Konto), FA-013
 *        Regeln (erste passende, Reihenfolge, NFC und Groß/Klein, nur eigene
 *        und gültige, sonst "Nicht zugeordnet" mit Filter), FA-015 von Hand
 *        gewählte Kategorie, FA-008 ältestes Datum und Anzahl, Abruf-Stand und
 *        Saldo, FA-004 Anfangsbestand eines neuen Budget-Kontos und
 *        NFA-006: 2.000 Umsätze unter 30 Sekunden.
 * Ausführen: npm run test:bank-import
 */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import { startBankImportHarness, txn } from './bank-import-harness.js';

const h = await startBankImportHarness();
const { database, OWNER, OTHER, call, linkAccount, importTxns, entriesOn, entry, addRule } = h;
test.after(() => h.close());

const { runTableSearch } = await import('../server/services/search.js');
const { BankImportAccountMissingError } = await import('../server/services/bank/import.ts');
const { accountKeyForIban, normalizeTransactions, shiftDay } = await import('../server/services/bank/normalize.ts');

// Jede Prüfung beginnt ohne Regeln; die Regeln einer Prüfung gelten nur dort.
test.beforeEach(() => { database.prepare('DELETE FROM budget_bank_rules').run(); });

/** @param {number} budgetAccountId */
const bankEntries = (budgetAccountId) => entriesOn(budgetAccountId).filter((r) => r.origin === 'bank');
/** @param {number} budgetAccountId @returns {number} */
const registerCount = (budgetAccountId) => database.prepare(
  'SELECT COUNT(*) AS n FROM budget_bank_transactions WHERE budget_account_id = ?',
).get(budgetAccountId).n;
/** @param {number} bankAccountId @returns {any} */
const linked = (bankAccountId) => database.prepare('SELECT * FROM budget_bank_accounts WHERE id = ?').get(bankAccountId);

/** 40 verschiedene Umsätze im November 2026. */
function forty() {
  return Array.from({ length: 40 }, (_, i) => txn({
    ref: `nov-${i}`, date: `2026-11-${String(1 + (i % 28)).padStart(2, '0')}`, cents: -(100 + i * 7),
    counterparty: `Händler ${i % 5}`, remittance: `Einkauf ${i}`,
  }));
}

test('FA-010: "-23,40 €, 03.11.2026, REWE Markt GmbH, Kartenzahlung" wird eine Ausgabe mit Titel, Verwendungszweck und Herkunft Bank', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const result = importTxns(bankAccountId, [txn({
    ref: 'rewe-1', date: '2026-11-03', cents: -2340, counterparty: 'REWE Markt GmbH', remittance: 'Kartenzahlung',
  })]);
  assert.equal(result.created, 1);
  assert.equal(result.unassigned, 1);
  assert.equal(result.from, '2026-11-03');
  assert.equal(result.to, '2026-11-03');
  const [row] = bankEntries(budgetAccountId);
  assert.equal(row.amount, -23.4);
  assert.equal(row.date, '2026-11-03');
  assert.equal(row.bank_booking_date, '2026-11-03');
  assert.equal(row.title, 'REWE Markt GmbH');
  assert.equal(row.merchant, 'REWE Markt GmbH');
  assert.equal(row.remittance, 'Kartenzahlung');
  assert.equal(row.origin, 'bank', 'Kennzeichen "von der Bank übernommen"');
  assert.equal(row.owner_id, OWNER);
  assert.equal(row.created_by, OWNER);
  assert.equal(row.visibility, 'shared');
  assert.equal(row.is_pending, 0);
  assert.equal(row.category, '__unassigned__');
  assert.equal(row.category_manual, 0);
  assert.equal(row.bank_match_prev, null);

  const list = await call('GET', `/?month=2026-11&account_id=${budgetAccountId}`);
  assert.equal(list.status, 200);
  const listed = list.body.data.find((/** @type {any} */ r) => r.id === row.id);
  assert.ok(listed, 'die Buchungsliste zeigt sie');
  assert.equal(listed.origin, 'bank');
  const summary = (await call('GET', `/summary?month=2026-11&account_id=${budgetAccountId}`)).body.data;
  assert.equal(Math.abs(summary.expenses), 23.4, 'die Monatsübersicht zählt sie');
  const found = runTableSearch(database, 'REWE Markt', OWNER).budget;
  assert.ok(found.some((/** @type {any} */ r) => r.id === row.id), 'die Suche findet sie');
});

test('FA-010: Titel ohne Händler aus den ersten 100 Zeichen des Verwendungszwecks, ohne beides "Bankumsatz"', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const long = `Miete Dezember ${'x'.repeat(200)}`;
  importTxns(bankAccountId, [
    txn({ ref: 't-1', date: '2026-11-04', cents: -1000, remittance: long }),
    txn({ ref: 't-2', date: '2026-11-05', cents: 2500 }),
  ]);
  const [fromRemittance, plain] = bankEntries(budgetAccountId);
  assert.equal(fromRemittance.title, long.slice(0, 100));
  assert.equal(fromRemittance.remittance, long, 'der Verwendungszweck bleibt ganz (höchstens 500 Zeichen)');
  assert.equal(plain.title, 'Bankumsatz', 'übersetzter Text in der Sprache des Haushalts');
  assert.equal(plain.amount, 25, 'Eingang mit positivem Betrag');
});

test('FA-010: Änderungen an Titel und Kategorie bleiben nach weiteren Abrufen erhalten', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const txns = [txn({ ref: 'edit-1', date: '2026-11-06', cents: -4999, counterparty: 'Baumarkt' })];
  importTxns(bankAccountId, txns);
  const [row] = bankEntries(budgetAccountId);
  const put = await call('PUT', `/${row.id}`, {
    title: 'Regal', amount: row.amount, category: 'housing', subcategory: '', date: row.date, account_id: budgetAccountId,
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  const again = importTxns(bankAccountId, txns);
  assert.equal(again.skipped, 1);
  assert.equal(again.created, 0);
  const after = entry(row.id);
  assert.equal(after.title, 'Regal');
  assert.equal(after.category, 'housing');
  assert.equal(bankEntries(budgetAccountId).length, 1);
});

test('FA-010: eine gelöschte übernommene Buchung entsteht beim erneuten Abruf nicht wieder', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const txns = [
    txn({ ref: 'del-1', date: '2026-11-07', cents: -500 }),
    txn({ date: '2026-11-07', cents: -600, counterparty: 'Ohne Referenz' }),
  ];
  importTxns(bankAccountId, txns);
  for (const row of bankEntries(budgetAccountId)) {
    assert.equal((await call('DELETE', `/${row.id}`)).status, 204);
  }
  const again = importTxns(bankAccountId, txns);
  assert.equal(again.created, 0);
  assert.equal(again.skipped, 2);
  assert.equal(bankEntries(budgetAccountId).length, 0, 'auch ohne Referenz der Bank nicht wieder angelegt');
  assert.equal(registerCount(budgetAccountId), 2, 'das Register behält beide Kennungen');
});

test('FA-010: übernommen wird, was gebucht geliefert wird - ein später gebuchter Umsatz beim nächsten Abruf', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const booked = txn({ ref: 'b-1', date: '2026-11-08', cents: -100 });
  // Der vorgemerkte Umsatz kommt beim ersten Abruf nicht (B1 liefert nur gebuchte).
  importTxns(bankAccountId, [booked]);
  assert.equal(bankEntries(budgetAccountId).length, 1);
  const later = importTxns(bankAccountId, [booked, txn({ ref: 'b-2', date: '2026-11-09', cents: -200 })]);
  assert.equal(later.created, 1);
  assert.equal(later.skipped, 1);
  assert.equal(bankEntries(budgetAccountId).length, 2);
});

test('FA-011: 40 übernommene Umsätze, derselbe Zeitraum erneut abgerufen - es bleiben 40', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  assert.equal(importTxns(bankAccountId, forty()).created, 40);
  const again = importTxns(bankAccountId, forty());
  assert.equal(again.created, 0);
  assert.equal(again.skipped, 40);
  assert.equal(bankEntries(budgetAccountId).length, 40);
});

test('FA-011, NFA-023: ein mitten in der Verarbeitung unterbrochener Abruf hinterlässt nichts, die Wiederholung legt jeden Umsatz genau einmal an', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  // Bricht beim 21. Registereintrag dieses Kontos ab, wie ein Absturz mitten im Schreiben.
  database.exec(`CREATE TEMP TRIGGER interrupt_import BEFORE INSERT ON budget_bank_transactions
    WHEN (SELECT COUNT(*) FROM budget_bank_transactions WHERE budget_account_id = ${budgetAccountId}) >= 20
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
  try {
    assert.throws(() => importTxns(bankAccountId, forty(), { balance: { amount: 10, date: '2026-11-30' } }), /interrupted/);
  } finally {
    database.exec('DROP TRIGGER interrupt_import');
  }
  assert.equal(entriesOn(budgetAccountId).length, 0, 'keine halbe Übernahme');
  assert.equal(registerCount(budgetAccountId), 0);
  assert.equal(linked(bankAccountId).last_sync_at, null, 'kein Abruf-Stand');
  assert.equal(linked(bankAccountId).imported_count, 0);

  assert.equal(importTxns(bankAccountId, forty()).created, 40);
  const keys = database.prepare('SELECT COUNT(DISTINCT entry_id) AS n FROM budget_bank_transactions WHERE budget_account_id = ?').get(budgetAccountId).n;
  assert.equal(keys, 40);
  assert.equal(bankEntries(budgetAccountId).length, 40, 'jeder Umsatz genau einmal');
});

test('FA-011: ein fehlerhafter Umsatz des Adapters bricht ab, ohne etwas zu schreiben', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const broken = [...forty(), { ...txn({ ref: 'broken', date: '2026-11-30', cents: -1 }), bookingDate: '30.11.2026' }];
  assert.throws(() => importTxns(bankAccountId, broken), TypeError);
  assert.equal(entriesOn(budgetAccountId).length, 0);
});

test('FA-011: zwei verschiedene Umsätze mit gleichem Tag, Betrag und Händler ergeben zwei Buchungen', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const same = { date: '2026-11-10', cents: -350, counterparty: 'Bäckerei', remittance: 'Kartenzahlung' };
  // Mit Referenz der Bank: zwei Referenzen, zwei Buchungen.
  importTxns(bankAccountId, [txn({ ...same, ref: 'bake-1' }), txn({ ...same, ref: 'bake-2' })]);
  // Ohne Referenz: die laufende Nummer in der Antwort trennt sie.
  importTxns(bankAccountId, [txn(same), txn(same)]);
  assert.equal(bankEntries(budgetAccountId).length, 4);
  // Ein erneuter Abruf derselben Antworten ändert nichts.
  importTxns(bankAccountId, [txn({ ...same, ref: 'bake-1' }), txn({ ...same, ref: 'bake-2' })]);
  importTxns(bankAccountId, [txn(same), txn(same)]);
  assert.equal(bankEntries(budgetAccountId).length, 4);
  // Dieselbe Referenz zweimal in einer Antwort ist ein Umsatz.
  importTxns(bankAccountId, [txn({ ...same, ref: 'bake-3' }), txn({ ...same, ref: 'bake-3' })]);
  assert.equal(bankEntries(budgetAccountId).length, 5);
});

test('FA-011: die Kennung hängt am Konto (IBAN), nicht an der Kennung der Freigabe', () => {
  const key = accountKeyForIban('DE12 3456 7890 1234 5678 90');
  assert.equal(key, accountKeyForIban('de12345678901234567890'), 'normalisierte IBAN');
  const [a] = normalizeTransactions(key, [txn({ ref: 'r', date: '2026-11-01', cents: -1 })]);
  const [b] = normalizeTransactions(accountKeyForIban('DE99000000000000000000'), [txn({ ref: 'r', date: '2026-11-01', cents: -1 })]);
  assert.notEqual(a.txnKey, b.txnKey, 'gleiche Referenz auf zwei Konten: zwei Kennungen');
});

test('FA-011, FA-023, FA-024: nach erneuerter Freigabe und nach Trennen und neuem Verbinden entstehen keine Doppel', () => {
  const first = linkAccount({ iban: 'DE55500000000000000001' });
  importTxns(first.bankAccountId, forty());
  // Erneuern: neue Kennung des Kontos in der neuen Session, sonst nichts.
  database.prepare("UPDATE budget_bank_accounts SET account_ref_enc = 'v1:renewed' WHERE id = ?").run(first.bankAccountId);
  assert.equal(importTxns(first.bankAccountId, forty()).created, 0);
  // Trennen (Konto-Zeile und Verbindung weg) und dasselbe Konto neu verbinden.
  database.prepare('DELETE FROM budget_bank_accounts WHERE id = ?').run(first.bankAccountId);
  database.prepare('DELETE FROM budget_bank_connections WHERE id = ?').run(first.connectionId);
  const again = linkAccount({ iban: 'DE55500000000000000001', budgetAccountId: first.budgetAccountId });
  const result = importTxns(again.bankAccountId, [...forty(), txn({ ref: 'new-after-reconnect', date: '2026-12-01', cents: -5 })]);
  assert.equal(result.created, 1);
  assert.equal(result.skipped, 40);
  assert.equal(bankEntries(first.budgetAccountId).length, 41);
});

test('FA-011: ein getrenntes Konto nimmt nichts mehr an', () => {
  const { bankAccountId, connectionId } = linkAccount();
  database.prepare('DELETE FROM budget_bank_accounts WHERE id = ?').run(bankAccountId);
  database.prepare('DELETE FROM budget_bank_connections WHERE id = ?').run(connectionId);
  assert.throws(() => importTxns(bankAccountId, forty()), BankImportAccountMissingError);
});

test('FA-013: die Regel "REWE" → Lebensmittel ordnet "REWE Markt GmbH" zu', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const ruleId = addRule({ term: 'REWE', category: 'food', subcategory: 'groceries', sortOrder: 1 });
  const result = importTxns(bankAccountId, [txn({ ref: 'r-1', date: '2026-11-11', cents: -1234, counterparty: 'REWE Markt GmbH' })]);
  assert.equal(result.unassigned, 0);
  const [row] = bankEntries(budgetAccountId);
  assert.equal(row.category, 'food');
  assert.equal(row.subcategory, 'groceries');
  assert.equal(row.rule_id, ruleId);
});

test('FA-013: bei mehreren passenden Regeln gilt die erste; nach dem Tausch der Reihenfolge die andere', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const amazon = addRule({ term: 'AMAZON', category: 'shopping_clothing', sortOrder: 1 });
  const prime = addRule({ term: 'AMAZON PRIME', category: 'subscriptions', sortOrder: 2 });
  importTxns(bankAccountId, [txn({ ref: 'a-1', date: '2026-11-12', cents: -899, counterparty: 'AMAZON PRIME' })]);
  database.prepare('UPDATE budget_bank_rules SET sort_order = 2 WHERE id = ?').run(amazon);
  database.prepare('UPDATE budget_bank_rules SET sort_order = 1 WHERE id = ?').run(prime);
  importTxns(bankAccountId, [txn({ ref: 'a-2', date: '2026-12-12', cents: -899, counterparty: 'AMAZON PRIME' })]);
  const [first, second] = bankEntries(budgetAccountId);
  assert.equal(first.category, 'shopping_clothing', 'erste Regel: Einkauf');
  assert.equal(second.category, 'subscriptions', 'nach dem Tausch: Abonnements');
  assert.equal(entry(first.id).category, 'shopping_clothing', 'die frühere Buchung bleibt, wie sie ist');
});

test('FA-013: enthält, ohne Groß/Klein, nach NFC; Suchfeld Händler, Verwendungszweck oder beides', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  addRule({ term: 'café', category: 'leisure', sortOrder: 1 });
  addRule({ term: 'miete', field: 'remittance', category: 'housing', sortOrder: 2 });
  addRule({ term: 'aral', field: 'merchant', category: 'transport', sortOrder: 3 });
  addRule({ term: 'Strom', field: 'both', category: 'housing', subcategory: 'utilities', sortOrder: 4 });
  importTxns(bankAccountId, [
    txn({ ref: 'n-1', date: '2026-11-13', cents: -420, counterparty: 'CAFÉ ZENTRAL' }),
    txn({ ref: 'n-2', date: '2026-11-13', cents: -95000, counterparty: 'Hausverwaltung', remittance: 'MIETE Dezember' }),
    txn({ ref: 'n-3', date: '2026-11-13', cents: -1000, counterparty: 'Kiosk', remittance: 'aral' }),
    txn({ ref: 'n-4', date: '2026-11-13', cents: -8000, counterparty: 'Stadtwerke', remittance: 'Abschlag STROM' }),
  ]);
  const byRef = bankEntries(budgetAccountId);
  assert.equal(byRef.find((r) => r.amount === -4.2).category, 'leisure', 'zerlegtes é passt nach NFC');
  assert.equal(byRef.find((r) => r.amount === -950).category, 'housing', 'Verwendungszweck, ohne Groß/Klein');
  assert.equal(byRef.find((r) => r.amount === -10).category, '__unassigned__', 'nur im Händler gesucht');
  const power = byRef.find((r) => r.amount === -80);
  assert.equal(power.category, 'housing');
  assert.equal(power.subcategory, 'utilities');
});

test('FA-013: es gelten nur die Regeln des Eigentümers und nur gültige Regeln', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  addRule({ ownerId: OTHER, term: 'Kino', category: 'leisure', sortOrder: 1 });
  database.prepare("INSERT INTO budget_categories (key, name, type) VALUES ('gone_soon', 'Weg', 'expense')").run();
  addRule({ term: 'Buch', category: 'gone_soon', sortOrder: 1 });
  addRule({ term: 'Buch', category: 'food', subcategory: 'nicht-da', sortOrder: 2 });
  addRule({ term: 'Buch', category: 'education', sortOrder: 3 });
  database.prepare("DELETE FROM budget_categories WHERE key = 'gone_soon'").run();
  importTxns(bankAccountId, [
    txn({ ref: 'o-1', date: '2026-11-14', cents: -1100, counterparty: 'Kino am Markt' }),
    txn({ ref: 'o-2', date: '2026-11-14', cents: -1500, counterparty: 'Buchhandlung' }),
  ]);
  const rows = bankEntries(budgetAccountId);
  assert.equal(rows.find((r) => r.amount === -11).category, '__unassigned__', 'die Regel einer anderen Person gilt nicht');
  assert.equal(rows.find((r) => r.amount === -15).category, 'education', 'Regeln ohne gültige Kategorie werden übersprungen');
});

test('FA-013: der Filter "Nicht zugeordnet" zeigt genau die übernommenen Buchungen ohne passende Regel', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  addRule({ term: 'REWE', category: 'food', sortOrder: 1 });
  database.prepare("INSERT INTO budget_entries (title, amount, category, date, created_by, owner_id, account_id) VALUES ('Hand', -3.33, 'food', '2026-10-15', ?, ?, ?)")
    .run(OWNER, OWNER, budgetAccountId);
  const result = importTxns(bankAccountId, [
    txn({ ref: 'u-1', date: '2026-10-15', cents: -100, counterparty: 'REWE City' }),
    txn({ ref: 'u-2', date: '2026-10-16', cents: -200, counterparty: 'Unbekannt' }),
    txn({ ref: 'u-3', date: '2026-10-17', cents: -300 }),
  ]);
  assert.equal(result.unassigned, 2);
  const list = await call('GET', `/?month=2026-10&account_id=${budgetAccountId}&category=__unassigned__`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.data.map((/** @type {any} */ r) => r.amount).sort(), [-3, -2].sort());
});

test('FA-013, FA-007: über "Nicht zugeordnet" findet eine andere Person keine Buchung eines privaten Kontos', async () => {
  h.setBudgetMode('personal');
  try {
    const { bankAccountId, budgetAccountId } = linkAccount({ visibility: 'private' });
    importTxns(bankAccountId, [txn({ ref: 'priv-1', date: '2026-09-15', cents: -777, counterparty: 'Geheim' })]);
    const path = `/?month=2026-09&account_id=${budgetAccountId}&scope=household&category=`;
    const own = await call('GET', `${path}__unassigned__`, undefined, OWNER);
    assert.deepEqual(own.body.data.map((/** @type {any} */ r) => r.amount), [-7.77], 'der Eigentümer findet sie');
    const foreign = await call('GET', `${path}__unassigned__`, undefined, OTHER);
    assert.equal(foreign.status, 200);
    assert.deepEqual(foreign.body.data, [], 'die andere Person nicht');
    const bucket = await call('GET', `${path}__private__`, undefined, OTHER);
    assert.deepEqual(bucket.body.data.map((/** @type {any} */ r) => r.amount), [-7.77], 'sie zählt dort unter dem Sammelposten');
  } finally {
    h.setBudgetMode('shared');
  }
});

test('FA-015: eine von Hand auf Wohnen gestellte Buchung bleibt dort, auch nach neuer Regel und erneutem Abruf', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const txns = [txn({ ref: 'm-1', date: '2026-11-15', cents: -2000, counterparty: 'REWE' })];
  importTxns(bankAccountId, txns);
  const [row] = bankEntries(budgetAccountId);
  // So setzt die Route eine Kategorie von Hand an einer Bank-Buchung (FA-015).
  database.prepare("UPDATE budget_entries SET category = 'housing', category_manual = 1 WHERE id = ?").run(row.id);
  addRule({ term: 'REWE', category: 'food', sortOrder: 1 });
  const again = importTxns(bankAccountId, txns);
  assert.equal(again.skipped, 1);
  const after = entry(row.id);
  assert.equal(after.category, 'housing');
  assert.equal(after.category_manual, 1);
  assert.equal(after.rule_id, null);
});

test('FA-008, FA-009: ältester Umsatz, Anzahl, Zeitpunkt des Abrufs und Saldo am verbundenen Konto', () => {
  const { bankAccountId } = linkAccount();
  const now = new Date('2026-12-20T08:30:00Z');
  importTxns(bankAccountId, forty(), { balance: { amount: 812.345, date: '2026-12-19' }, now });
  let row = linked(bankAccountId);
  assert.equal(row.oldest_booking_date, '2026-11-01');
  assert.equal(row.imported_count, 40);
  assert.equal(row.last_sync_at, '2026-12-20T08:30:00Z');
  assert.equal(row.bank_balance, 812.35);
  assert.equal(row.bank_balance_at, '2026-12-19');

  const later = new Date('2026-12-21T09:00:00Z');
  importTxns(bankAccountId, [...forty(), txn({ ref: 'oct', date: '2026-10-02', cents: -1 })], { balance: null, now: later });
  row = linked(bankAccountId);
  assert.equal(row.oldest_booking_date, '2026-10-02', 'ein älterer Umsatz rückt das Datum vor');
  assert.equal(row.imported_count, 41, 'nur neue zählen hinzu');
  assert.equal(row.last_sync_at, '2026-12-21T09:00:00Z');
  assert.equal(row.bank_balance, null, 'ohne Saldo der Bank steht keiner da');

  importTxns(bankAccountId, [], { now: new Date('2026-12-22T09:00:00Z') });
  row = linked(bankAccountId);
  assert.equal(row.last_sync_at, '2026-12-22T09:00:00Z', 'auch ein Abruf ohne neue Umsätze zählt');
  assert.equal(row.oldest_booking_date, '2026-10-02');
});

test('FA-004: neues Budget-Konto zeigt nach der Übernahme den Saldo der Bank (1.234,56 €)', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const result = importTxns(bankAccountId, [
    txn({ ref: 'f-1', date: '2026-11-20', cents: -10000 }),
    txn({ ref: 'f-2', date: '2026-11-25', cents: 5000 }),
    txn({ ref: 'f-3', date: '2026-12-01', cents: -1999 }),
  ], { balance: { amount: 1234.56, date: '2026-12-01' }, alignStartingBalance: true, now: new Date('2026-12-02T12:00:00Z') });
  assert.equal(result.startingBalanceAligned, true);
  const accounts = (await call('GET', '/accounts')).body.data;
  const account = (Array.isArray(accounts) ? accounts : accounts.accounts).find((/** @type {any} */ a) => a.id === budgetAccountId);
  assert.equal(account.current_balance, 1234.56);
  assert.equal(account.starting_balance, 1304.55);
});

test('FA-004: vorhandenes Budget-Konto und Konto ohne Saldo behalten ihren Anfangsbestand', () => {
  const existing = Number(database.prepare(
    "INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by) VALUES ('Alt', 'checking', 1000, 'EUR', ?)",
  ).run(OWNER).lastInsertRowid);
  const a = linkAccount({ budgetAccountId: existing });
  const kept = importTxns(a.bankAccountId, [txn({ ref: 'e-1', date: '2026-11-20', cents: -100 })], { balance: { amount: 1050, date: null } });
  assert.equal(kept.startingBalanceAligned, false);
  assert.equal(database.prepare('SELECT starting_balance FROM budget_accounts WHERE id = ?').get(existing).starting_balance, 1000);

  const b = linkAccount();
  const none = importTxns(b.bankAccountId, [txn({ ref: 'e-2', date: '2026-11-20', cents: -100 })], { balance: null, alignStartingBalance: true });
  assert.equal(none.startingBalanceAligned, false, 'ohne Saldo bleibt der Anfangsbestand (R-08)');
  assert.equal(database.prepare('SELECT starting_balance FROM budget_accounts WHERE id = ?').get(b.budgetAccountId).starting_balance, 0);
});

test('NFA-006: 2.000 Umsätze mit Regeln und Abgleich dauern unter 30 Sekunden', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  for (let i = 0; i < 20; i += 1) addRule({ term: `Laden ${i}`, category: 'food', sortOrder: i + 1 });
  const insert = database.prepare("INSERT INTO budget_entries (title, amount, category, date, created_by, owner_id, account_id) VALUES ('Hand', ?, 'food', ?, ?, ?, ?)");
  for (let i = 0; i < 200; i += 1) {
    insert.run(-(1000 + i) / 100, `2025-${String(1 + (i % 12)).padStart(2, '0')}-10`, OWNER, OWNER, budgetAccountId);
  }
  const txns = Array.from({ length: 2000 }, (_, i) => txn({
    ref: i % 3 === 0 ? null : `perf-${i}`,
    date: `2025-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
    cents: i < 200 ? -(1000 + i) : -(i + 1),
    counterparty: `Laden ${i % 40} GmbH`,
    remittance: `Kartenzahlung ${i} ${'Verwendungszweck '.repeat(8)}`,
  }));
  const started = performance.now();
  const result = importTxns(bankAccountId, txns, { balance: { amount: 5000, date: '2025-12-31' }, alignStartingBalance: true });
  const seconds = (performance.now() - started) / 1000;
  assert.equal(result.created + result.matched, 2000);
  assert.ok(result.matched > 0, 'der Abgleich lief mit');
  assert.ok(seconds < 30, `2.000 Umsätze in ${seconds.toFixed(2)} s`);
});

// ---------------------------------------------------------------------------
// B8: Abruf auf Knopfdruck (FA-009, FA-025, NFA-008, NFA-023)
// ---------------------------------------------------------------------------

const { startFakeEnableBanking } = await import('./fake-enablebanking.js');
const { createEnableBankingProvider } = await import('../server/services/bank/providers/enablebanking.ts');
const { saveAccess } = await import('../server/services/bank/access.ts');
const { sealSecret } = await import('../server/services/bank/secret-box.ts');
const { startSync, waitForSync } = await import('../server/services/bank/sync-jobs.ts');
const { get } = await import('../server/db.js');

const fake = await startFakeEnableBanking();
process.env.ENABLEBANKING_API_URL = fake.url;
test.after(() => fake.close());
const provider = createEnableBankingProvider({ baseUrl: fake.url });
await saveAccess(get(), { application_id: fake.applicationId, private_key: fake.privateKeyPem }, OWNER, provider);

/** Ein gebuchter Umsatz im Format des Dienstes. @param {string} ref @param {string} date @param {string} amount */
const raw = (ref, date, amount) => ({
  entry_reference: ref, status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount, currency: 'EUR' },
  booking_date: date, value_date: date, creditor: { name: `Laden ${ref}` }, remittance_information: [`Kauf ${ref}`],
});

/**
 * Verbindet wie B5 und legt die verbundenen Konten an.
 * @param {string[]} keys @param {{ ownerId?: number, validUntil?: string, keep?: boolean }} [opts]
 */
async function connect(keys, opts = {}) {
  if (!opts.keep) database.prepare('DELETE FROM budget_bank_connections').run(); // gleiche IBAN je Prüfung
  fake.grantNext(keys);
  const { url } = await provider.startAuthorization(fake.credentials, {
    institution: 'Sparkasse KölnBonn', redirectUrl: 'https://yuvomi.example/cb', state: 'b'.repeat(64),
    validUntil: new Date(Date.now() + 80 * 86_400_000).toISOString(),
  });
  const back = await fake.authorize(url);
  const session = await provider.createSession(fake.credentials, String(back.code));
  return session.accounts.map((a) => linkAccount({
    ownerId: opts.ownerId, iban: String(a.iban), accountRefEnc: sealSecret(a.accountRef),
    sessionRefEnc: sealSecret(session.sessionRef), validUntil: opts.validUntil,
  }));
}

/** @param {string} jobId @param {number} [as] */
async function finished(jobId, as = OWNER) {
  const done = await waitForSync(jobId);
  assert.equal(done?.status, 'done');
  const res = await call('GET', `/bank/sync/${jobId}`, undefined, as);
  assert.equal(res.status, 200);
  return res.body.data;
}

test('FA-009: ohne Anstoß fragt Yuvomi die Attrappe nie; Nicht-Eigentümer erhalten 403', async () => {
  const [a] = await connect(['giro']);
  const before = fake.requests.length;
  await new Promise((resolve) => { setTimeout(resolve, 300); });
  assert.equal(fake.requests.length, before, 'kein Takt, kein Zeitplan');
  assert.equal((await call('POST', '/bank/sync', { account_id: a.bankAccountId }, OTHER)).status, 403);
  assert.equal((await call('POST', '/bank/sync', {}, OTHER)).status, 403);
  assert.equal(fake.requests.length, before, 'ein abgelehnter Anstoß fragt nichts an');
  const started = await call('POST', '/bank/sync', { account_id: a.bankAccountId });
  assert.equal(started.status, 202);
  await waitForSync(started.body.data.job_id);
  assert.equal((await call('GET', `/bank/sync/${started.body.data.job_id}`, undefined, OTHER)).status, 404, 'nur der Starter liest');
});

test('FA-008, FA-009: drei neue Umsätze ergeben "3 neu"; der Erstabruf fragt den längsten Zeitraum, der nächste ab last_sync_at - 7 Tage', async () => {
  fake.setTransactions('giro', [raw('N-1', '2026-11-02', '10.00'), raw('N-2', '2026-11-03', '20.00'), raw('N-3', '2026-11-04', '30.00')]);
  const [a] = await connect(['giro']);
  const res = await call('POST', '/bank/sync', { account_id: a.bankAccountId });
  assert.equal(res.status, 202);
  const job = await finished(res.body.data.job_id);
  assert.equal(job.accounts[0].status, 'done');
  assert.equal(job.accounts[0].created, 3);
  assert.equal(job.accounts[0].unassigned, 3);
  assert.equal(job.accounts[0].from, '2026-11-02');
  assert.equal(job.accounts[0].to, '2026-11-04');
  assert.equal(job.summary.created, 3);
  assert.equal(bankEntries(a.budgetAccountId).length, 3);
  assert.equal(linked(a.bankAccountId).imported_count, 3);
  const firstFetch = fake.requestsTo('transactions').at(-1);
  assert.equal(firstFetch?.query.strategy, 'longest');

  const again = await call('POST', '/bank/sync', { account_id: a.bankAccountId });
  const second = await finished(again.body.data.job_id);
  assert.equal(second.accounts[0].created, 0, 'bekannte Kennungen sind keine neuen Umsätze');
  const lastFetch = fake.requestsTo('transactions').at(-1);
  assert.equal(lastFetch?.query.strategy, undefined);
  const expected = shiftDay(linked(a.bankAccountId).last_sync_at.slice(0, 10), -7);
  assert.ok(lastFetch?.query.date_from && lastFetch.query.date_from <= expected, 'ab last_sync_at minus 7 Tage');
  assert.equal(bankEntries(a.budgetAccountId).length, 3);
});

test('FA-004: der Auftrag nennt je Konto Namen, Budget-Konto und die Abweichung zum Saldo der Bank', async () => {
  fake.setTransactions('giro', [raw('G-1', '2026-11-02', '10.00'), raw('G-2', '2026-11-03', '20.00')]);
  const [a] = await connect(['giro']);
  const { name } = /** @type {{ name: string }} */ (database.prepare('SELECT name FROM budget_accounts WHERE id = ?').get(a.budgetAccountId));
  const job = await finished((await call('POST', '/bank/sync', { account_id: a.bankAccountId })).body.data.job_id);
  const [result] = job.accounts;
  assert.equal(result.budget_account_id, a.budgetAccountId);
  assert.equal(result.name, name);
  // Saldo der Attrappe 1.234,56 €; in Yuvomi 0 € Anfangsbestand und -30 € Umsätze.
  assert.equal(result.balance_gap, 1264.56);

  database.prepare('UPDATE budget_accounts SET starting_balance = 1264.56 WHERE id = ?').run(a.budgetAccountId);
  const again = await finished((await call('POST', '/bank/sync', { account_id: a.bankAccountId })).body.data.job_id);
  assert.equal(again.accounts[0].balance_gap, 0, 'angeglichen ist keine Abweichung mehr');

  const [usd] = await connect(['usd']);
  const none = await finished((await call('POST', '/bank/sync', { account_id: usd.bankAccountId })).body.data.job_id);
  assert.equal(none.accounts[0].balance_gap, null, 'ohne Saldo der Bank keine Abweichung');
});

test('FA-025: Fehler eines von zwei Konten lässt das andere übernehmen', async () => {
  fake.setTransactions('giro', [raw('F-1', '2026-11-02', '10.00')]);
  fake.setTransactions('joint', [raw('F-2', '2026-11-05', '5.00'), raw('F-3', '2026-11-06', '6.00')]);
  const [giro, joint] = await connect(['giro', 'joint']);
  fake.failNext({ endpoint: 'transactions', kind: 'rate_limited', retryAfter: '30' });
  const res = await call('POST', '/bank/sync', {});
  assert.equal(res.status, 202);
  const job = await finished(res.body.data.job_id);
  const [first, second] = job.accounts;
  assert.equal(first.account_id, giro.bankAccountId);
  assert.equal(first.status, 'error');
  assert.deepEqual(first.error, { reason: 'bank_service_rate_limited', retryAfter: '30' });
  assert.equal(second.account_id, joint.bankAccountId);
  assert.equal(second.status, 'done');
  assert.equal(second.created, 2);
  assert.equal(job.summary.failed, 1);
  assert.equal(bankEntries(giro.budgetAccountId).length, 0, 'das fehlgeschlagene Konto bleibt unberührt');
  assert.equal(linked(giro.bankAccountId).last_sync_at, null);
  assert.equal(bankEntries(joint.budgetAccountId).length, 2);
});

test('NFA-023: ein Abruf, der mitten in den Seiten abbricht, hinterlässt nichts; der wiederholte legt jeden Umsatz genau einmal an', async () => {
  fake.setPageSize(3);
  fake.setTransactions('giro', Array.from({ length: 8 }, (_, i) => raw(`P-${i}`, `2026-11-${String(10 + i)}`, `${i + 1}.00`)));
  const [a] = await connect(['giro']);
  fake.failNext({ endpoint: 'transactions', kind: 'drop', page: 2 });
  const broken = await finished((await call('POST', '/bank/sync', { account_id: a.bankAccountId })).body.data.job_id);
  assert.equal(broken.accounts[0].status, 'error');
  assert.equal(broken.accounts[0].error.reason, 'bank_service_unreachable');
  assert.equal(entriesOn(a.budgetAccountId).length, 0, 'kein halber Zustand');
  assert.equal(registerCount(a.budgetAccountId), 0);
  assert.equal(linked(a.bankAccountId).last_sync_at, null);
  assert.equal(linked(a.bankAccountId).imported_count, 0);

  const repeated = await finished((await call('POST', '/bank/sync', { account_id: a.bankAccountId })).body.data.job_id);
  assert.equal(repeated.accounts[0].created, 8);
  const third = await finished((await call('POST', '/bank/sync', { account_id: a.bankAccountId })).body.data.job_id);
  assert.equal(third.accounts[0].created, 0);
  assert.equal(bankEntries(a.budgetAccountId).length, 8);
  assert.equal(registerCount(a.budgetAccountId), 8);
  fake.setPageSize(3);
});

test('FA-023, FA-025: abgelaufene oder nicht freigegebene Freigabe ruft nicht ab', async () => {
  const [lapsed] = await connect(['giro'], { validUntil: '2026-01-01' });
  const [notGranted] = await connect(['joint'], { keep: true });
  database.prepare('UPDATE budget_bank_accounts SET account_ref_enc = NULL WHERE id = ?').run(notGranted.bankAccountId);
  const before = fake.requests.length;
  const expired = await call('POST', '/bank/sync', { account_id: lapsed.bankAccountId });
  assert.equal(expired.status, 409);
  assert.equal(expired.body.reason, 'bank_consent_expired');
  const denied = await call('POST', '/bank/sync', { account_id: notGranted.bankAccountId });
  assert.equal(denied.status, 409);
  assert.equal(denied.body.reason, 'bank_account_not_granted');
  assert.equal(fake.requests.length, before, 'es wurde nichts abgerufen');

  // Meldet der Dienst die Freigabe als abgelaufen, wird sie als widerrufen geführt.
  const [live] = await connect(['giro']);
  const sessionId = fake.sessionIds().at(-1);
  fake.expireSession(String(sessionId));
  const res = await call('POST', '/bank/sync', { account_id: live.bankAccountId });
  const job = await finished(res.body.data.job_id);
  assert.equal(job.accounts[0].error.reason, 'bank_consent_expired');
  assert.ok(database.prepare('SELECT revoked_at FROM budget_bank_connections WHERE id = ?').get(live.connectionId).revoked_at);
  assert.equal((await call('POST', '/bank/sync', { account_id: live.bankAccountId })).status, 409);
});

test('Höchstens ein Auftrag je Person: ein zweiter Start liefert den laufenden', async () => {
  fake.setTransactions('giro', [raw('O-1', '2026-11-02', '1.00')]);
  const [a] = await connect(['giro']);
  const first = startSync(get(), OWNER, { accountId: a.bankAccountId });
  const second = startSync(get(), OWNER, { accountId: a.bankAccountId });
  assert.equal(second.jobId, first.jobId);
  assert.equal(second.reused, true);
  await waitForSync(first.jobId);
  assert.notEqual(startSync(get(), OWNER, { accountId: a.bankAccountId }).jobId, first.jobId, 'danach ein neuer Auftrag');
});

test('NFA-008: eine andere Route antwortet während eines großen Abrufs ohne Verzögerung', async () => {
  fake.setPageSize(100);
  fake.setTransactions('giro', Array.from({ length: 1500 }, (_, i) => raw(`L-${i}`, `2026-10-${String(1 + (i % 28)).padStart(2, '0')}`, `${i + 1}.00`)));
  const [a] = await connect(['giro']);
  const started = await call('POST', '/bank/sync', { account_id: a.bankAccountId });
  const jobId = started.body.data.job_id;
  const latencies = [];
  for (let running = true; running;) {
    const t0 = performance.now();
    const res = await call('GET', '/bank/status');
    latencies.push(performance.now() - t0);
    assert.equal(res.status, 200);
    running = (await call('GET', `/bank/sync/${jobId}`)).body.data.status === 'running';
    if (running) await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  const job = await finished(jobId);
  assert.equal(job.accounts[0].created, 1500);
  assert.ok(latencies.length >= 2, `Antworten während des Abrufs: ${latencies.length}`);
  const worst = Math.max(...latencies);
  assert.ok(worst < 1000, `längste Antwortzeit ${worst.toFixed(0)} ms`);
  fake.setPageSize(3);
});
