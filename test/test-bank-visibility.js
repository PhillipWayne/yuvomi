/**
 * Modul: Bank-Integration - Suite visibility (Grundfälle, Pflichtenheft B13)
 * Zweck: Eine private Bank-Buchung von Person A verrät Person B - auch als
 *        Administrator - weder Händler noch Verwendungszweck noch Kategorie:
 *        in Buchungsliste, Ledger-Suche, globaler Suche, CSV-Export,
 *        Dashboard und REST (auch mit API-Token ohne Sitzung). Dazu die neuen
 *        Felder der Buchungen (`origin`, `merchant`, `remittance`,
 *        `bank_booking_date`, `category_manual`, `bank_matched`, nie
 *        `bank_match_prev`), die Filter `merchant` (auch `__none__`,
 *        `__private__`), `from`/`to`, `origin` und `category=__unassigned__`,
 *        `category_manual` bei einer Kategorieänderung von Hand und das
 *        Kennzeichen `bank` an den Konten.
 *        Die Buchungen entstehen hier direkt in der Datenbank, so wie die
 *        Übernahme (B7) sie schreibt; der Wechsel geteilt -> privat -> geteilt
 *        über alle Lesewege folgt mit der Querschnittsprüfung.
 * Ausführen: npm run test:bank-visibility
 */

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
process.env.DB_PATH = ':memory:';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudgetApp } from './budget-app.js';

const dbmod = await import('../server/db.js');
const db = dbmod.get();
const { runTableSearch } = await import('../server/services/search.js');
const { budgetOverviewSlice } = await import('../server/services/budget-slices.ts');

/** @typedef {{ id: number, role: string }} Actor */
/** @typedef {{ status: number, text: string, body: any }} Answer */

const user = (/** @type {string} */ name, /** @type {string} */ role) => db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, \'x\', ?)',
).run(name, name.toUpperCase(), role).lastInsertRowid;
const A = Number(user('anna', 'member'));
const B = Number(user('ben', 'member'));
const ADMIN = Number(user('root', 'admin'));
const MEMBER_B = { id: B, role: 'member' };
const ADMIN_ACTOR = { id: ADMIN, role: 'admin' };
const OWNER = { id: A, role: 'member' };

/** @param {'shared' | 'personal'} mode */
function setMode(mode) {
  db.prepare(`INSERT INTO sync_config (key, value) VALUES ('budget_mode', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(mode);
}

// --- Bestand: zwei Konten, eine Verbindung, Buchungen wie nach einer Übernahme ---

const NOW = '2026-11-18T12:00:00Z';
const account = (/** @type {string} */ name, /** @type {string | null} */ key = null) => Number(db.prepare(
  'INSERT INTO budget_accounts (name, type, created_by, bank_account_key) VALUES (?, \'checking\', ?, ?)',
).run(name, A, key).lastInsertRowid);
const GIRO = account('Giro Anna', 'key-giro');
const OLD = account('Altes Konto', 'key-old'); // verbunden gewesen, Verbindung getrennt
const CASH = account('Bargeld');
const connection = Number(db.prepare(`
  INSERT INTO budget_bank_connections (owner_id, provider, institution_name, consent_granted_at, consent_valid_until, created_at, updated_at)
  VALUES (?, 'enablebanking', 'Sparkasse Test', ?, '2027-05-01', ?, ?)
`).run(A, NOW, NOW, NOW).lastInsertRowid);
db.prepare(`
  INSERT INTO budget_bank_accounts (connection_id, budget_account_id, account_ref_enc, iban, account_key, currency, visibility, last_sync_at)
  VALUES (?, ?, 'v1:x:y:z', 'DE02120300000000202051', 'key-giro', 'EUR', 'private', ?)
`).run(connection, GIRO, NOW);
const RULE = Number(db.prepare(`
  INSERT INTO budget_bank_rules (owner_id, term, field, category, sort_order, created_at, updated_at)
  VALUES (?, 'REWE', 'merchant', 'food', 1, ?, ?)
`).run(A, NOW, NOW).lastInsertRowid);

/**
 * @param {Record<string, unknown>} fields
 * @returns {number}
 */
function entry(fields) {
  /** @type {Record<string, unknown>} */
  const row = {
    title: 'Buchung', amount: -10, category: 'food', subcategory: '', date: '2026-11-03', account_id: CASH,
    created_by: A, owner_id: A, visibility: 'shared', origin: 'manual', merchant: null, remittance: null,
    bank_booking_date: null, rule_id: null, bank_match_prev: null, ...fields,
  };
  const cols = Object.keys(row);
  return Number(db.prepare(`INSERT INTO budget_entries (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => row[c])).lastInsertRowid);
}

// Privates verbundenes Konto: die Buchung steht für andere auf "Nur Betrag".
const PRIVATE_BANK = entry({
  title: 'REWE Markt GmbH', amount: -50, category: 'food', account_id: GIRO, visibility: 'shared_amount',
  origin: 'bank', merchant: 'REWE Markt GmbH', remittance: 'Kartenzahlung Filiale 4711', bank_booking_date: '2026-11-03',
  rule_id: RULE,
});
// Eine eigene Buchung von A, mit einem Bankumsatz des privaten Kontos abgeglichen.
const MATCHED = entry({
  title: 'Strom', amount: -80, category: 'housing', account_id: GIRO, visibility: 'shared_amount', date: '2026-11-05',
  merchant: 'Stadtwerke Musterstadt', remittance: 'Abschlag Strom November', bank_booking_date: '2026-11-05',
  bank_match_prev: JSON.stringify({
    date: '2026-11-04', is_pending: 1, visibility: 'shared',
    txn: { amount: -80, booking_date: '2026-11-05', merchant: 'Stadtwerke Musterstadt', remittance: 'Abschlag Strom November' },
  }),
});
// Ein Umsatz eines geteilten Kontos ohne passende Regel.
const UNASSIGNED = entry({
  title: 'Aral Tankstelle', amount: -40, category: '__unassigned__', date: '2026-11-07', visibility: 'shared',
  origin: 'bank', merchant: 'Aral Tankstelle', remittance: 'Tanken', bank_booking_date: '2026-11-07',
});
// Eine Bank-Buchung im Vormonat, für den Zeitraum-Filter.
const OCTOBER = entry({
  title: 'Bäckerei', amount: -5, category: 'food', date: '2026-10-30', visibility: 'shared',
  origin: 'bank', merchant: 'Bäckerei Korn', remittance: 'Brötchen', bank_booking_date: '2026-10-30',
});
// Von Hand eingetragen, ohne Händler: eine geteilte von A, eine von B.
const MANUAL_A = entry({ title: 'Kino', amount: -12, category: 'food', date: '2026-11-10' });
const MANUAL_B = entry({ title: 'Miete', amount: -700, category: 'housing', date: '2026-11-01', created_by: B, owner_id: B });

/** Was die Person nie zu sehen bekommen darf, wenn sie nicht A ist. */
const SECRETS = ['REWE', 'Kartenzahlung', '4711', 'Stadtwerke', 'Abschlag'];

// --- HTTP ---------------------------------------------------------------------

let actor = OWNER;
let tokenAuth = false;
const app = await createBudgetApp({
  mount: ['budget'],
  auth: (req, _res, next) => {
    req.authUserId = actor.id;
    req.authRole = actor.role;
    // Ein API-Token setzt authUserId, eine Sitzung gibt es dann nicht.
    req.session = tokenAuth ? {} : { userId: actor.id };
    next();
  },
});
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const BASE = `http://127.0.0.1:${server.address().port}/api/v1/budget`;
test.after(() => new Promise((resolve) => server.close(resolve)));

/**
 * @param {Actor} as
 * @param {string} path
 * @param {{ method?: string, body?: string }} [init]
 * @returns {Promise<Answer>}
 */
async function call(as, path, init = {}) {
  actor = as;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = null; }
  return { status: res.status, text, body };
}
/** @param {Actor} as @param {string} query */
const list = async (as, query) => {
  const res = await call(as, `/?scope=household&${query}`);
  assert.equal(res.status, 200, res.text);
  return res;
};
/** @param {Answer} res @returns {number[]} */
const ids = (res) => res.body.data.map((/** @type {any} */ r) => r.id).sort((/** @type {number} */ x, /** @type {number} */ y) => x - y);
const sorted = (/** @type {number[]} */ ...values) => values.sort((x, y) => x - y);
/** @param {Answer} res @param {number} id */
const row = (res, id) => res.body.data.find((/** @type {any} */ r) => r.id === id);

/** @param {string} text @param {string} where */
function assertNoSecrets(text, where) {
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `${where} verrät "${secret}"`);
  assert.ok(!text.includes('bank_match_prev'), `${where} gibt bank_match_prev aus`);
}

// --- Maskierung über die Lesewege ---------------------------------------------

test('Liste: B und Admin sehen die private Bank-Buchung nur mit Datum, Betrag und Konto', async () => {
  setMode('personal');
  for (const as of [MEMBER_B, ADMIN_ACTOR]) {
    const res = await list(as, 'month=2026-11');
    assertNoSecrets(res.text, `Liste (${as.role})`);
    const masked = row(res, PRIVATE_BANK);
    assert.ok(masked, 'der Betrag zählt, die Zeile bleibt stehen');
    assert.equal(masked.amount, -50);
    assert.equal(masked.date, '2026-11-03');
    assert.equal(masked.account_id, GIRO);
    assert.equal(masked.details_hidden, true);
    assert.equal(masked.title, '');
    assert.equal(masked.category, '__private__');
    assert.equal(masked.merchant, null);
    assert.equal(masked.remittance, null);
    assert.equal(masked.rule_id, null);
    const matched = row(res, MATCHED);
    assert.equal(matched.merchant, null);
    assert.equal(matched.remittance, null);
    assert.equal(matched.category, '__private__');
  }
});

test('REST mit API-Token (ohne Sitzung): dieselbe Maske für den Admin', async () => {
  setMode('personal');
  tokenAuth = true;
  try {
    const res = await list(ADMIN_ACTOR, 'month=2026-11');
    assertNoSecrets(res.text, 'Liste über Token');
    assert.equal(row(res, PRIVATE_BANK).details_hidden, true);
  } finally { tokenAuth = false; }
});

test('Liste: A sieht ihre Buchung vollständig mit den neuen Feldern, ohne bank_match_prev', async () => {
  setMode('personal');
  const res = await list(OWNER, 'month=2026-11');
  assert.ok(!res.text.includes('bank_match_prev'));
  const own = row(res, PRIVATE_BANK);
  assert.equal(own.details_hidden, undefined);
  assert.equal(own.title, 'REWE Markt GmbH');
  assert.equal(own.category, 'food');
  assert.equal(own.origin, 'bank');
  assert.equal(own.merchant, 'REWE Markt GmbH');
  assert.equal(own.remittance, 'Kartenzahlung Filiale 4711');
  assert.equal(own.bank_booking_date, '2026-11-03');
  assert.equal(own.category_manual, 0);
  assert.equal(own.rule_id, RULE);
  assert.equal(own.bank_matched, false);
  const matched = row(res, MATCHED);
  assert.equal(matched.origin, 'manual');
  assert.equal(matched.bank_matched, true);
  assert.equal(matched.merchant, 'Stadtwerke Musterstadt');
  const manual = row(res, MANUAL_A);
  assert.equal(manual.origin, 'manual');
  assert.equal(manual.merchant, null);
  assert.equal(manual.bank_matched, false);
});

test('Ledger-Suche: Händler und Verwendungszweck finden nur für A', async () => {
  setMode('personal');
  for (const q of ['REWE', 'Kartenzahlung', 'stadtwerke', 'Abschlag']) {
    for (const as of [MEMBER_B, ADMIN_ACTOR]) {
      const res = await call(as, `/?scope=household&q=${encodeURIComponent(q)}`);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, [], `${q} trifft für ${as.role} nichts`);
    }
  }
  const byRemittance = await call(OWNER, '/?scope=household&q=kartenzahlung');
  assert.deepEqual(byRemittance.body.data.map((/** @type {any} */ r) => r.id), [PRIVATE_BANK], 'der Verwendungszweck wird durchsucht');
  assert.ok(!byRemittance.text.includes('bank_match_prev'));
  const byMerchant = await call(OWNER, '/?scope=household&q=aral');
  assert.deepEqual(byMerchant.body.data.map((/** @type {any} */ r) => r.id), [UNASSIGNED]);
  const shared = await call(MEMBER_B, '/?scope=household&q=Tanken');
  assert.deepEqual(shared.body.data.map((/** @type {any} */ r) => r.id), [UNASSIGNED], 'geteilte Bank-Buchungen findet auch B');
});

test('Globale Suche: keine Treffer über verborgene Händler oder Verwendungszwecke', () => {
  setMode('personal');
  for (const userId of [B, ADMIN]) {
    for (const q of ['REWE', 'Kartenzahlung', 'Stadtwerke', 'Abschlag']) {
      assert.deepEqual(runTableSearch(db, q, userId).budget, [], `${q} für ${userId}`);
    }
  }
  const own = runTableSearch(db, 'Kartenzahlung', A).budget;
  assert.equal(own.length, 1);
  assert.equal(own[0].id, PRIVATE_BANK);
  assert.match(String(own[0].excerpt), /Kartenzahlung/, 'ein Treffer außerhalb des Titels trägt den Ausschnitt');
  assert.deepEqual(Object.keys(own[0]).sort(), ['amount', 'date', 'excerpt', 'id', 'title']);
});

test('CSV-Export: Merchant und Reference am Ende, für B und Admin leer', async () => {
  setMode('personal');
  for (const as of [MEMBER_B, ADMIN_ACTOR]) {
    const res = await call(as, '/export?scope=household&month=2026-11');
    assert.equal(res.status, 200);
    assertNoSecrets(res.text, `Export (${as.role})`);
    const lines = res.text.replace(/^﻿/, '').split('\n');
    assert.equal(lines[0], 'Date,Title,Amount,Category,Subcategory,Recurring,Status,Created by,Merchant,Reference');
    const masked = lines.find((line) => line.startsWith('2026-11-03') && line.includes('-50.00'));
    assert.equal(masked, '2026-11-03,"Private entry",-50.00,Private,,No,Booked,"ANNA","",""');
    assert.ok(!lines.some((line) => line.includes(',food,') && line.includes('-50.00')), 'die Kategorie bleibt verborgen');
  }
  const own = await call(OWNER, '/export?scope=household&month=2026-11');
  assert.match(own.text, /\n2026-11-03,"REWE Markt GmbH",-50\.00,food,,No,Booked,"ANNA","REWE Markt GmbH","Kartenzahlung Filiale 4711"/);
  assert.match(own.text, /\n2026-11-10,"Kino",-12\.00,food,,No,Booked,"ANNA","",""/);
});

test('Dashboard: B und Admin sehen nichts von der privaten Buchung', () => {
  setMode('personal');
  for (const userId of [B, ADMIN]) {
    const tile = budgetOverviewSlice(db, /** @type {any} */ ({ userId }), /** @type {any} */ ({}), { month: '2026-11' });
    const text = JSON.stringify(tile);
    assertNoSecrets(text, `Dashboard (${userId})`);
    assert.ok(!tile.budget.topExpenses.some((t) => t.category === 'food'), 'keine Kategorie aus Annas Buchungen');
  }
  const own = budgetOverviewSlice(db, /** @type {any} */ ({ userId: A }), /** @type {any} */ ({}), { month: '2026-11' });
  assert.ok(own.budget.topExpenses.some((t) => t.category === 'food'));
});

test('Gemeinsames Budget: alle sehen alles, auch Händler und Verwendungszweck (FA-006)', async () => {
  setMode('shared');
  try {
    const res = await list(MEMBER_B, 'month=2026-11');
    const visible = row(res, PRIVATE_BANK);
    assert.equal(visible.merchant, 'REWE Markt GmbH');
    assert.equal(visible.remittance, 'Kartenzahlung Filiale 4711');
    assert.equal(visible.category, 'food');
    assert.ok(!res.text.includes('bank_match_prev'));
  } finally { setMode('personal'); }
});

// --- Filter ------------------------------------------------------------------

test('Filter merchant: echter Händler, __none__ und __private__ aus Sicht der Person', async () => {
  setMode('personal');
  assert.deepEqual(ids(await list(OWNER, `month=2026-11&merchant=${encodeURIComponent('REWE Markt GmbH')}`)), [PRIVATE_BANK]);
  assert.deepEqual(ids(await list(MEMBER_B, `month=2026-11&merchant=${encodeURIComponent('REWE Markt GmbH')}`)), [],
    'ein verborgener Händler trifft für B nichts');
  assert.deepEqual(ids(await list(ADMIN_ACTOR, 'month=2026-11&merchant=__private__')), sorted(PRIVATE_BANK, MATCHED));
  assert.deepEqual(ids(await list(OWNER, 'month=2026-11&merchant=__private__')), [], 'eigene Buchungen sind nie verborgen');
  assert.deepEqual(ids(await list(OWNER, 'month=2026-11&merchant=__none__')), sorted(MANUAL_A, MANUAL_B));
  assert.deepEqual(ids(await list(MEMBER_B, 'month=2026-11&merchant=__none__')), sorted(MANUAL_A, MANUAL_B),
    'die verborgenen Buchungen laufen unter __private__, nicht unter __none__');
});

test('Filter origin: bank und manual', async () => {
  setMode('personal');
  assert.deepEqual(ids(await list(OWNER, 'month=2026-11&origin=bank')), sorted(PRIVATE_BANK, UNASSIGNED));
  assert.deepEqual(ids(await list(OWNER, 'month=2026-11&origin=manual')), sorted(MATCHED, MANUAL_A, MANUAL_B));
  const refused = await call(OWNER, '/?month=2026-11&origin=import');
  assert.equal(refused.status, 400, 'ein unbekannter Wert ist ein Fehler des Schemas');
});

test('Filter from/to: genau die Buchungen des Zeitraums, auch über den Monatswechsel', async () => {
  setMode('personal');
  assert.deepEqual(ids(await list(OWNER, 'from=2026-10-26&to=2026-11-03')), sorted(OCTOBER, MANUAL_B, PRIVATE_BANK));
  assert.deepEqual(ids(await list(OWNER, 'from=2026-10-26&to=2026-11-30&origin=bank&merchant=Aral%20Tankstelle')), [UNASSIGNED],
    'Zeitraum, Herkunft und Händler wirken zusammen');
  assert.deepEqual(ids(await list(OWNER, 'from=2026-11-04&to=2026-11-06&month=2026-10')), [MATCHED], 'from/to gehen vor month');
  for (const query of ['from=2026-11-01', 'to=2026-11-30', 'from=2026-11-30&to=2026-11-01', 'from=2025-01-01&to=2026-11-30']) {
    const res = await call(OWNER, `/?${query}`);
    assert.equal(res.status, 400, query);
    assert.equal(typeof res.body.error, 'string');
  }
  const year = await list(OWNER, 'from=2026-01-01&to=2026-12-31&origin=bank');
  assert.deepEqual(ids(year), sorted(PRIVATE_BANK, UNASSIGNED, OCTOBER), 'ein ganzes Jahr der Statistik passt');
});

test('Filter category=__unassigned__: genau die Bank-Buchungen ohne Regel und ohne Wahl von Hand', async () => {
  setMode('personal');
  assert.deepEqual(ids(await list(OWNER, 'month=2026-11&category=__unassigned__')), [UNASSIGNED]);
  assert.deepEqual(ids(await list(MEMBER_B, 'month=2026-11&category=__unassigned__')), [UNASSIGNED]);
});

// --- Kategorie von Hand -------------------------------------------------------

test('Kategorie von Hand: setzt category_manual nur an Bank-Buchungen und nur bei Änderung', async () => {
  setMode('personal');
  const put = (/** @type {number} */ id, /** @type {object} */ body) => call(OWNER, `/${id}`, { method: 'PUT', body: JSON.stringify(body) });

  const unchanged = await put(UNASSIGNED, { title: 'Aral', category: '__unassigned__' });
  assert.equal(unchanged.status, 200, unchanged.text);
  assert.equal(unchanged.body.data.category, '__unassigned__', 'die unveränderte Kategorie wird angenommen');
  assert.equal(unchanged.body.data.category_manual, 0);
  assert.equal(unchanged.body.data.merchant, 'Aral Tankstelle');
  assert.ok(!unchanged.text.includes('bank_match_prev'));

  const refused = await put(UNASSIGNED, { category: '__private__' });
  assert.equal(refused.status, 400, 'ein reservierter Schlüssel ist keine wählbare Kategorie');

  const changed = await put(UNASSIGNED, { category: 'food' });
  assert.equal(changed.status, 200, changed.text);
  assert.equal(changed.body.data.category, 'food');
  assert.equal(changed.body.data.category_manual, 1);
  assert.deepEqual(ids(await list(OWNER, 'month=2026-11&category=__unassigned__')), [], 'nicht mehr "Nicht zugeordnet"');

  const manual = await put(MANUAL_A, { category: 'housing' });
  assert.equal(manual.status, 200);
  assert.equal(manual.body.data.category_manual, 0, 'eine von Hand eingetragene Buchung bleibt bei 0');

  const matched = await put(MATCHED, { title: 'Strom November' });
  assert.equal(matched.status, 200);
  assert.equal(matched.body.data.bank_matched, true);
  assert.ok(!matched.text.includes('bank_match_prev'));
});

// --- Konten -------------------------------------------------------------------

test('Konten: bank {linked, last_sync_at, is_owner, disconnected} für alle Betrachter', async () => {
  setMode('personal');
  for (const as of [OWNER, MEMBER_B, ADMIN_ACTOR]) {
    const res = await call(as, '/accounts');
    assert.equal(res.status, 200);
    assert.ok(!res.text.includes('bank_account_key') && !res.text.includes('key-giro'), 'der Schlüssel aus der IBAN bleibt im Server');
    const byId = new Map(res.body.data.accounts.map((/** @type {any} */ a) => [a.id, a]));
    assert.deepEqual(byId.get(GIRO).bank, { linked: true, last_sync_at: NOW, is_owner: as.id === A, disconnected: false });
    assert.deepEqual(byId.get(OLD).bank, { linked: false, last_sync_at: null, is_owner: false, disconnected: true });
    assert.deepEqual(byId.get(CASH).bank, { linked: false, last_sync_at: null, is_owner: false, disconnected: false });
  }
  const created = await call(OWNER, '/accounts', { method: 'POST', body: JSON.stringify({ name: 'Neu' }) });
  assert.equal(created.status, 201);
  assert.deepEqual(created.body.data.bank, { linked: false, last_sync_at: null, is_owner: false, disconnected: false });
  const updated = await call(OWNER, `/accounts/${GIRO}`, { method: 'PUT', body: JSON.stringify({ name: 'Giro' }) });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.body.data.bank.linked, true);
});
