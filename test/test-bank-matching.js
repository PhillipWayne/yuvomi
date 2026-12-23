/**
 * Modul: Bank-Integration - Suite matching (B7 Abgleich, B11 Abo-Verlängerung)
 * Zweck: Prüft den automatischen Abgleich nach FA-016 gegen echtes SQLite:
 *        erwartete Buchung einer Serie, von Hand eingetragene Buchung (Summe
 *        steigt nicht), zu großer Abstand, Gleichstand, Abo-Zahlung (das Abo
 *        gilt als bezahlt und rückt vor), bereits verbundene Buchung; dazu der
 *        eindeutig kleinste Abstand, im selben Lauf verbundene Buchungen,
 *        Reihenfolge nach Buchungsdatum, die Ausschlüsse der Kandidaten
 *        (anderes Konto, Umbuchung, Bank-Buchung, pausiertes Abo) und die
 *        Regeln bei privatem und geteiltem Konto (A-13 bis A-15).
 * Ausführen: npm run test:bank-matching
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { startBankImportHarness, txn } from './bank-import-harness.js';

const h = await startBankImportHarness();
const { database, OWNER, OTHER, call, linkAccount, importTxns, entriesOn, entry } = h;
test.after(() => h.close());

/**
 * Eine von Hand eingetragene Buchung direkt in der Datenbank.
 * @param {{ accountId: number, title?: string, amount: number, date: string, category?: string,
 *   ownerId?: number, visibility?: string, isPending?: number }} e
 */
function manualEntry(e) {
  const owner = e.ownerId ?? OWNER;
  return Number(database.prepare(`
    INSERT INTO budget_entries (title, amount, category, date, created_by, owner_id, visibility, account_id, is_pending)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(e.title ?? 'Hand', e.amount, e.category ?? 'food', e.date, owner, owner, e.visibility ?? 'shared',
    e.accountId, e.isPending ?? 0).lastInsertRowid);
}

/** @param {any} row */
const prevOf = (row) => JSON.parse(row.bank_match_prev);

test('FA-016: erwartete Mietzahlung einer Serie wird mit dem Umsatz vom Folgetag verbunden', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const created = await call('POST', '/', {
    title: 'Miete', amount: -950, category: 'housing', date: '2026-11-01',
    is_recurring: 1, recurrence_confirm: 1, account_id: budgetAccountId,
  });
  assert.equal(created.status, 201);

  const result = importTxns(bankAccountId, [txn({ ref: 'rent-12', date: '2026-12-02', cents: -95000, counterparty: 'Hausverwaltung' })]);
  assert.equal(result.matched, 1);
  assert.equal(result.created, 0);

  // Die Liste des Monats legt die Vorkommen der Serie wie immer an - der
  // verlegte Fälligkeitstag darf dabei kein zweites entstehen lassen.
  const list = await call('GET', `/?month=2026-12&account_id=${budgetAccountId}`);
  assert.equal(list.status, 200);
  const december = entriesOn(budgetAccountId).filter((r) => r.date.startsWith('2026-12'));
  assert.equal(december.length, 1, 'genau eine Buchung "Miete" im Dezember');
  const [rent] = december;
  assert.equal(rent.title, 'Miete');
  assert.equal(rent.is_pending, 0, 'gilt als gebucht');
  assert.equal(rent.date, '2026-12-02');
  assert.equal(rent.bank_booking_date, '2026-12-02');
  assert.equal(rent.merchant, 'Hausverwaltung');
  assert.ok(rent.bank_match_prev, 'Kennzeichen "mit Bankumsatz abgeglichen"');
  assert.equal(rent.due_date, '2026-12-01', 'der Fälligkeitstag der Serie bleibt erhalten');
  assert.equal(rent.origin, 'manual');
  const prev = prevOf(rent);
  assert.equal(prev.date, '2026-12-01');
  assert.equal(prev.is_pending, 1);
  assert.deepEqual(prev.txn, { amount: -950, booking_date: '2026-12-02', merchant: 'Hausverwaltung', remittance: null });
  const register = database.prepare('SELECT * FROM budget_bank_transactions WHERE entry_id = ?').get(rent.id);
  assert.equal(register.kind, 'matched');
  assert.ok(list.body.data.filter((/** @type {any} */ r) => r.title === 'Miete').length === 1, 'die Liste zeigt sie einmal');
});

test('FA-016: von Hand eingetragenes "Tanken" bleibt eine Buchung in Mobilität, die Ausgaben im November steigen nicht', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, title: 'Tanken', amount: -60, date: '2026-11-10', category: 'transport' });
  database.prepare('INSERT INTO budget_entry_responsibles (entry_id, user_id) VALUES (?, ?)').run(id, OTHER);
  const before = (await call('GET', '/summary?month=2026-11')).body.data.expenses;

  const result = importTxns(bankAccountId, [txn({ ref: 'fuel', date: '2026-11-12', cents: -6000, counterparty: 'Aral', remittance: 'Kartenzahlung' })]);
  assert.equal(result.matched, 1);
  assert.equal(entriesOn(budgetAccountId).length, 1, 'keine zweite Buchung');
  const row = entry(id);
  assert.equal(row.category, 'transport', 'Kategorie bleibt');
  assert.equal(row.title, 'Tanken', 'Titel bleibt');
  assert.deepEqual(database.prepare('SELECT user_id FROM budget_entry_responsibles WHERE entry_id = ?').all(id), [{ user_id: OTHER }],
    'Verantwortliche bleiben');
  assert.equal(row.date, '2026-11-12', 'Buchungsdatum der Bank');
  assert.equal(row.merchant, 'Aral');
  assert.equal(row.remittance, 'Kartenzahlung');
  const after = (await call('GET', '/summary?month=2026-11')).body.data.expenses;
  assert.equal(after, before, 'die Summe der Ausgaben im November steigt nicht');
});

test('FA-016: neun Tage Abstand - nicht verbunden, der Umsatz wird neue Buchung', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, amount: -60, date: '2026-11-01' });
  const result = importTxns(bankAccountId, [txn({ ref: 'far', date: '2026-11-10', cents: -6000 })]);
  assert.equal(result.matched, 0);
  assert.equal(result.created, 1);
  assert.equal(entry(id).bank_match_prev, null);
  assert.equal(entriesOn(budgetAccountId).length, 2);
});

test('FA-016: fünf Tage Abstand verbinden noch, sechs nicht', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const five = manualEntry({ accountId: budgetAccountId, amount: -7, date: '2026-11-01' });
  const six = manualEntry({ accountId: budgetAccountId, amount: -8, date: '2026-11-01' });
  importTxns(bankAccountId, [
    txn({ ref: 'five', date: '2026-11-06', cents: -700 }),
    txn({ ref: 'six', date: '2026-11-07', cents: -800 }),
  ]);
  assert.ok(entry(five).bank_match_prev, 'fünf Kalendertage: verbunden');
  assert.equal(entry(six).bank_match_prev, null, 'sechs Kalendertage: nicht verbunden');
});

test('FA-016: zwei gleich gute Buchungen über -20,00 € - nicht verbunden, neue Buchung', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const a = manualEntry({ accountId: budgetAccountId, amount: -20, date: '2026-11-05' });
  const b = manualEntry({ accountId: budgetAccountId, amount: -20, date: '2026-11-05' });
  const result = importTxns(bankAccountId, [txn({ ref: 'tie', date: '2026-11-05', cents: -2000 })]);
  assert.equal(result.matched, 0);
  assert.equal(result.created, 1);
  assert.equal(entry(a).bank_match_prev, null);
  assert.equal(entry(b).bank_match_prev, null);
  assert.equal(entriesOn(budgetAccountId).length, 3);
});

test('FA-016: unter mehreren gewinnt die eine mit dem eindeutig kleinsten Abstand', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const far = manualEntry({ accountId: budgetAccountId, amount: -40, date: '2026-11-03' });
  const near = manualEntry({ accountId: budgetAccountId, amount: -40, date: '2026-11-06' });
  const result = importTxns(bankAccountId, [txn({ ref: 'near', date: '2026-11-05', cents: -4000 })]);
  assert.equal(result.matched, 1);
  assert.ok(entry(near).bank_match_prev);
  assert.equal(entry(far).bank_match_prev, null);
});

test('FA-016: gleicher Betrag auf den Cent - 12,98 € passt nicht zu 12,99 €', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, amount: -12.99, date: '2026-11-15' });
  importTxns(bankAccountId, [txn({ ref: 'cent', date: '2026-11-15', cents: -1298 })]);
  assert.equal(entry(id).bank_match_prev, null);
  importTxns(bankAccountId, [txn({ ref: 'cent-ok', date: '2026-11-15', cents: -1299 })]);
  assert.ok(entry(id).bank_match_prev, 'mit gleichem Betrag in Cent verbunden');
});

test('FA-016: erwartete Abo-Zahlung über -12,99 € wird verbunden, das Abo zeigt die Zahlung als erfolgt', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const created = await call('POST', '/subscriptions', {
    name: 'Streaming', amount: 12.99, currency: 'EUR', billing_cycle: 'monthly',
    next_payment_date: '2026-11-15', account_id: budgetAccountId, reminder_enabled: true, reminder_days: 2,
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const sub = created.body.data;
  const paidEntryId = sub.budget_entry_id;
  assert.ok(paidEntryId);

  const result = importTxns(bankAccountId, [txn({ ref: 'stream-11', date: '2026-11-16', cents: -1299, counterparty: 'Streaming GmbH' })]);
  assert.equal(result.matched, 1);
  assert.equal(result.created, 0);
  assert.deepEqual(result.renewedSubscriptions, [sub.id]);

  const paid = entry(paidEntryId);
  assert.equal(paid.date, '2026-11-16');
  assert.equal(paid.is_pending, 0);
  assert.equal(paid.merchant, 'Streaming GmbH');
  assert.equal(paid.category, 'subscriptions');
  const prev = prevOf(paid);
  assert.deepEqual(prev.subscription, {
    id: sub.id, next_payment_date: '2026-11-15', occurrences_done: 0,
    budget_entry_id: paidEntryId, enabled: 1, completed_at: null,
  });

  const after = (await call('GET', '/subscriptions')).body.data.subscriptions.find((/** @type {any} */ s) => s.id === sub.id);
  assert.equal(after.next_payment_date, '2026-12-15', 'die nächste Zahlung ist dran');
  assert.equal(after.occurrences_done, 1, 'eine Zahlung gezählt');
  assert.notEqual(after.budget_entry_id, paidEntryId, 'die bezahlte Buchung ist abgekoppelt');
  const next = entry(after.budget_entry_id);
  assert.equal(next.date, '2026-12-15');
  assert.equal(next.amount, -12.99);
  const reminder = database.prepare("SELECT remind_at FROM reminders WHERE entity_type = 'subscription' AND entity_id = ?").get(sub.id);
  assert.match(String(reminder.remind_at), /^2026-12-13/, 'die Erinnerung rückt mit');
  const register = database.prepare('SELECT kind, entry_id FROM budget_bank_transactions WHERE entry_id = ?').get(paidEntryId);
  assert.equal(register.kind, 'matched');
});

test('FA-016: zwei Zahlungen desselben Abos in einem Abruf - beide verbunden, kein Doppel neben der nächsten Zahlung', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const sub = (await call('POST', '/subscriptions', {
    name: 'Cloud', amount: 4.99, currency: 'EUR', billing_cycle: 'monthly',
    next_payment_date: '2026-10-15', account_id: budgetAccountId,
  })).body.data;
  const result = importTxns(bankAccountId, [
    txn({ ref: 'cloud-10', date: '2026-10-16', cents: -499 }),
    txn({ ref: 'cloud-11', date: '2026-11-14', cents: -499 }),
  ]);
  assert.equal(result.matched, 2);
  assert.equal(result.created, 0);
  assert.deepEqual(result.renewedSubscriptions, [sub.id, sub.id]);
  const after = database.prepare('SELECT next_payment_date, occurrences_done, budget_entry_id FROM budget_subscriptions WHERE id = ?').get(sub.id);
  assert.equal(after.next_payment_date, '2026-12-15');
  assert.equal(after.occurrences_done, 2);
  const rows = entriesOn(budgetAccountId);
  assert.deepEqual(rows.map((r) => r.date), ['2026-10-16', '2026-11-14', '2026-12-15'], 'zwei bezahlte und die nächste Zahlung');
  assert.equal(rows.filter((r) => r.origin === 'bank').length, 0);
});

test('FA-016: eine bereits mit einem Bankumsatz verbundene Buchung wird nicht noch einmal verbunden', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, amount: -30, date: '2026-11-20' });
  assert.equal(importTxns(bankAccountId, [txn({ ref: 'first', date: '2026-11-20', cents: -3000 })]).matched, 1);
  const prevBefore = entry(id).bank_match_prev;

  const second = importTxns(bankAccountId, [txn({ ref: 'second', date: '2026-11-21', cents: -3000 })]);
  assert.equal(second.matched, 0);
  assert.equal(second.created, 1);
  assert.equal(entry(id).bank_match_prev, prevBefore, 'die erste Verbindung bleibt unverändert');
  assert.equal(entriesOn(budgetAccountId).length, 2);
});

test('FA-016: im selben Lauf verbundene Buchung ist kein Kandidat mehr; der frühere Umsatz zuerst', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, amount: -9.5, date: '2026-11-12' });
  // Absteigend geliefert: verbunden wird trotzdem nach Buchungsdatum aufsteigend.
  const result = importTxns(bankAccountId, [
    txn({ ref: 'late', date: '2026-11-13', cents: -950 }),
    txn({ ref: 'early', date: '2026-11-11', cents: -950 }),
  ]);
  assert.equal(result.matched, 1);
  assert.equal(result.created, 1);
  assert.equal(entry(id).date, '2026-11-11', 'der frühere Umsatz ist verbunden');
  const created = entriesOn(budgetAccountId).filter((r) => r.origin === 'bank');
  assert.equal(created.length, 1);
  assert.equal(created[0].date, '2026-11-13');
});

test('FA-016: erwartete Einzelbuchung (is_pending) ist Kandidat und gilt danach als gebucht', () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const id = manualEntry({ accountId: budgetAccountId, amount: -250, date: '2026-11-05', isPending: 1 });
  importTxns(bankAccountId, [txn({ ref: 'craft', date: '2026-11-07', cents: -25000 })]);
  assert.equal(entry(id).is_pending, 0);
  assert.equal(prevOf(entry(id)).is_pending, 1);
});

test('FA-016: keine Kandidaten sind Buchungen anderer Konten, Umbuchungen, Bank-Buchungen und Buchungen pausierter Abos', async () => {
  const { bankAccountId, budgetAccountId } = linkAccount();
  const otherAccount = linkAccount();
  const elsewhere = manualEntry({ accountId: otherAccount.budgetAccountId, amount: -11, date: '2026-11-04' });
  const transferA = manualEntry({ accountId: budgetAccountId, amount: -12, date: '2026-11-04' });
  const transferB = manualEntry({ accountId: otherAccount.budgetAccountId, amount: 12, date: '2026-11-04' });
  database.prepare('UPDATE budget_entries SET transfer_entry_id = ? WHERE id = ?').run(transferB, transferA);
  database.prepare('UPDATE budget_entries SET transfer_entry_id = ? WHERE id = ?').run(transferA, transferB);
  importTxns(bankAccountId, [txn({ ref: 'bank-row', date: '2026-11-04', cents: -1300 })]);
  const bankRow = entriesOn(budgetAccountId).find((r) => r.origin === 'bank');
  const sub = (await call('POST', '/subscriptions', {
    name: 'Pausiert', amount: 14, currency: 'EUR', billing_cycle: 'monthly',
    next_payment_date: '2026-11-04', account_id: budgetAccountId,
  })).body.data;
  // Ein Abo, das pausiert wurde, während seine Buchung noch steht (Altbestand).
  database.prepare('UPDATE budget_subscriptions SET enabled = 0 WHERE id = ?').run(sub.id);

  const result = importTxns(bankAccountId, [
    txn({ ref: 'x-11', date: '2026-11-04', cents: -1100 }),
    txn({ ref: 'x-12', date: '2026-11-04', cents: -1200 }),
    txn({ ref: 'x-13', date: '2026-11-04', cents: -1300 }),
    txn({ ref: 'x-14', date: '2026-11-04', cents: -1400 }),
  ]);
  assert.equal(result.matched, 0);
  assert.equal(result.created, 4);
  assert.equal(entry(elsewhere).bank_match_prev, null);
  assert.equal(entry(transferA).bank_match_prev, null);
  assert.equal(entry(bankRow.id).bank_match_prev, null);
  assert.equal(entry(sub.budget_entry_id).bank_match_prev, null);
});

test('A-13 bis A-15: privates Konto gleicht nur Buchungen des Eigentümers ab, und die erhalten "Nur Betrag"', () => {
  h.setBudgetMode('personal');
  try {
    const { bankAccountId, budgetAccountId } = linkAccount({ visibility: 'private' });
    const foreign = manualEntry({ accountId: budgetAccountId, amount: -15, date: '2026-11-08', ownerId: OTHER });
    const own = manualEntry({ accountId: budgetAccountId, amount: -16, date: '2026-11-08', visibility: 'shared' });
    const result = importTxns(bankAccountId, [
      txn({ ref: 'p-15', date: '2026-11-08', cents: -1500, counterparty: 'Apotheke' }),
      txn({ ref: 'p-16', date: '2026-11-09', cents: -1600, counterparty: 'Buchladen' }),
    ]);
    assert.equal(result.matched, 1);
    assert.equal(result.created, 1);
    assert.equal(entry(foreign).bank_match_prev, null, 'die Buchung der anderen Person bleibt unberührt');
    assert.equal(entry(foreign).merchant, null, 'sie bekommt keinen Händler des privaten Kontos');
    assert.equal(entry(own).visibility, 'shared_amount', 'die eigene Buchung erhält "Nur Betrag"');
    assert.equal(prevOf(entry(own)).visibility, 'shared', 'die vorherige Sichtbarkeit ist gemerkt');
    const created = entriesOn(budgetAccountId).find((r) => r.origin === 'bank');
    assert.equal(created.visibility, 'shared_amount');
    assert.equal(created.owner_id, OWNER);
  } finally {
    h.setBudgetMode('shared');
  }
});

test('A-13 bis A-15: geteiltes Konto gleicht auch Buchungen anderer ab; die behalten ihre Sichtbarkeit', () => {
  h.setBudgetMode('personal');
  try {
    const { bankAccountId, budgetAccountId } = linkAccount({ visibility: 'shared' });
    const foreign = manualEntry({ accountId: budgetAccountId, amount: -17, date: '2026-11-08', ownerId: OTHER, visibility: 'shared_amount' });
    const own = manualEntry({ accountId: budgetAccountId, amount: -18, date: '2026-11-08', visibility: 'private' });
    const result = importTxns(bankAccountId, [
      txn({ ref: 's-17', date: '2026-11-08', cents: -1700 }),
      txn({ ref: 's-18', date: '2026-11-08', cents: -1800 }),
    ]);
    assert.equal(result.matched, 2);
    assert.equal(entry(foreign).visibility, 'shared_amount', 'die Buchung der anderen Person behält ihre Sichtbarkeit');
    assert.equal(entry(foreign).owner_id, OTHER, 'und ihre Eigentümerin');
    assert.equal(entry(own).visibility, 'shared', 'die eigene erhält die Sichtbarkeit des Kontos');
  } finally {
    h.setBudgetMode('shared');
  }
});
