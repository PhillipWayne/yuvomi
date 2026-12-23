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
 *        Übernahme (B7) sie schreibt.
 *        Querschnitt (NFA-011, FA-005, FA-006, am Ende der Datei): Wechsel
 *        geteilt -> privat -> geteilt mit einer abgeglichenen Buchung des
 *        Eigentümers, einer abgeglichenen Buchung der zweiten Person und einer
 *        übernommenen Buchung; je Leseweg ein Test (Liste, Monatsübersicht,
 *        Statistik, Monatsplan, Hinweise, Zusammenfassung des Abrufs, Konten,
 *        Suche, Dashboard, Export, REST mit Token, MCP), jeweils für die
 *        zweite Person und den Administrator, dazu der Wechsel des Budget-Modus.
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
const { resolveRequestModuleAccess } = await import('../server/authorize/index.ts');
const { default: mcpRouter } = await import('../server/mcp/server.js');
const app = await createBudgetApp({
  mount: ['budget'],
  auth: (req, _res, next) => {
    // `Bearer user-<id>`: ein Integrationstoken der Person, auch für den Selbstaufruf des MCP-Endpunkts.
    const bearer = /^Bearer user-(\d+)$/.exec(String(req.headers.authorization ?? ''));
    if (bearer) {
      req.authUserId = Number(bearer[1]);
      req.authRole = Number(bearer[1]) === ADMIN ? 'admin' : 'member';
      req.authMethod = 'api_token';
      req.authScopes = null;
      req.sessionModuleAccess = resolveRequestModuleAccess(db, req);
      req.session = {};
      return next();
    }
    req.authUserId = actor.id;
    req.authRole = actor.role;
    // Ein API-Token setzt authUserId, eine Sitzung gibt es dann nicht.
    req.session = tokenAuth ? {} : { userId: actor.id };
    return next();
  },
  after: [['/mcp', mcpRouter]],
});
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const BASE = `${ORIGIN}/api/v1/budget`;
process.env.MCP_INTERNAL_BASE_URL = ORIGIN;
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

// =============================================================================
// Querschnitt (NFA-011, FA-005, FA-006): geteilt -> privat -> geteilt über alle Lesewege
// =============================================================================
//
// Ein verbundenes Konto von A mit drei Bank-Buchungen: eine eigene von A
// abgeglichen, eine von B abgeglichen und eine neu übernommene. Jeder Test
// geht den Wechsel durch und prüft nach jedem Schritt EINEN Leseweg für B und
// den Administrator: Bei "privat" keine verborgene Angabe, bei "geteilt" alles
// wieder da (sonst wäre "nichts gefunden" auch ein leerer Test).

const { importAccountTransactions } = await import('../server/services/bank/import.ts');
const { accountKeyForIban } = await import('../server/services/bank/normalize.ts');
const { currentMonthKey } = await import('../server/services/budget-limits.ts');
const { waitForSync } = await import('../server/services/bank/sync-jobs.ts');

const MONTH = currentMonthKey(db);
const DAY = `${MONTH}-01`;
/** Händler und Verwendungszwecke der Bank, die bei "privat" für andere verborgen sind. */
const HIDDEN = ['Zebra', 'Quokka', 'Sternwarte', 'Okular', 'Gondel', 'Kahn-5150'];
/** Die Kategorie, die nur Annas verborgene Buchungen tragen. */
const SECRET_CATEGORY = 'leisure';
const VIEWERS = /** @type {const} */ ([['zweite Person', MEMBER_B], ['Administrator', ADMIN_ACTOR]]);

/** @type {{ bankAccountId: number, budgetAccountId: number, entries: { own: number, foreign: number, created: number } }} */
let X = /** @type {any} */ (null);
/** @type {'shared' | 'private'} */
let phase = 'shared';

/** @param {number} owner @param {string} name @param {string} iban */
function linkedAccount(owner, name, iban) {
  const budgetAccountId = Number(db.prepare(
    "INSERT INTO budget_accounts (name, type, created_by, bank_account_key) VALUES (?, 'checking', ?, ?)",
  ).run(name, owner, accountKeyForIban(iban)).lastInsertRowid);
  const connectionId = Number(db.prepare(`
    INSERT INTO budget_bank_connections (owner_id, provider, institution_name, consent_granted_at, consent_valid_until, created_at, updated_at)
    VALUES (?, 'enablebanking', 'Sparkasse Test', ?, '2099-01-01T00:00:00Z', ?, ?)
  `).run(owner, NOW, NOW, NOW).lastInsertRowid);
  const bankAccountId = Number(db.prepare(`
    INSERT INTO budget_bank_accounts (connection_id, budget_account_id, account_ref_enc, iban, account_key, currency, visibility)
    VALUES (?, ?, 'v1:x:y:z', ?, ?, 'EUR', 'shared')
  `).run(connectionId, budgetAccountId, iban, accountKeyForIban(iban)).lastInsertRowid);
  return { bankAccountId, budgetAccountId };
}

/** @param {'shared' | 'private'} to */
async function switchTo(to) {
  if (phase === to) return;
  const res = await call(OWNER, `/bank/accounts/${X.bankAccountId}`, { method: 'PATCH', body: JSON.stringify({ visibility: to }) });
  assert.equal(res.status, 200, res.text);
  phase = to;
}

/**
 * Geteilt -> privat -> geteilt; `check` läuft nach jedem Schritt.
 * @param {(now: 'shared' | 'private') => Promise<void> | void} check
 */
async function cycle(check) {
  setMode('personal');
  await switchTo('shared');
  await check('shared');
  await switchTo('private');
  await check('private');
  await switchTo('shared');
  await check('shared');
}

/** @param {string} text @param {'shared' | 'private'} now @param {string} where @param {string[]} [visibleWhenShared] */
function assertHidden(text, now, where, visibleWhenShared = ['Zebra', 'Gondel']) {
  assert.ok(!text.includes('bank_match_prev'), `${where} gibt bank_match_prev aus`);
  if (now === 'private') {
    for (const word of HIDDEN) assert.ok(!text.includes(word), `${where}: "${word}" ist bei "privat" sichtbar`);
  } else {
    for (const word of visibleWhenShared) assert.ok(text.includes(word), `${where}: "${word}" fehlt bei "geteilt"`);
  }
}

/** @param {string} text @param {'shared' | 'private'} now @param {string} where */
function assertCategory(text, now, where) {
  if (now === 'private') assert.ok(!text.includes(SECRET_CATEGORY), `${where}: die Kategorie ist bei "privat" sichtbar`);
  else assert.ok(text.includes(SECRET_CATEGORY), `${where}: die Kategorie fehlt bei "geteilt"`);
}

test('Querschnitt: Ausgangslage - ein verbundenes Konto von A, zwei abgeglichene und eine übernommene Buchung', async () => {
  for (const table of ['budget_bank_transactions', 'budget_bank_rules', 'budget_bank_accounts', 'budget_bank_connections', 'budget_entries', 'budget_plans']) {
    db.prepare(`DELETE FROM ${table}`).run();
  }
  setMode('personal');
  const x = linkedAccount(A, 'Giro Anna Zwei', 'DE00000000000000009001');
  db.prepare(`INSERT INTO budget_bank_rules (owner_id, term, field, category, sort_order, created_at, updated_at)
              VALUES (?, 'Gondel', 'merchant', ?, 1, ?, ?)`).run(A, SECRET_CATEGORY, NOW, NOW);
  const own = entry({ title: 'Eigene Zahlung', amount: -60, category: SECRET_CATEGORY, date: DAY, account_id: x.budgetAccountId });
  const foreign = entry({ title: 'Ben Zahlung', amount: -17, category: 'health', date: DAY, account_id: x.budgetAccountId, created_by: B, owner_id: B });
  const result = importAccountTransactions(db, {
    bankAccountId: x.bankAccountId,
    balance: null,
    transactions: [
      { entryReference: 'q-1', bookingDate: DAY, valueDate: DAY, amountCents: -6000, currency: 'EUR', counterparty: 'Zebra Tierbedarf', remittance: 'Futter Quokka-77' },
      { entryReference: 'q-2', bookingDate: DAY, valueDate: DAY, amountCents: -1700, currency: 'EUR', counterparty: 'Sternwarte Obscura', remittance: 'Okular-9921' },
      { entryReference: 'q-3', bookingDate: DAY, valueDate: DAY, amountCents: -7000, currency: 'EUR', counterparty: 'Gondel Verleih', remittance: 'Kahn-5150' },
    ],
  });
  assert.equal(result.matched, 2, 'beide Handbuchungen wurden abgeglichen');
  assert.equal(result.created, 1);
  const created = Number(db.prepare("SELECT id FROM budget_entries WHERE origin = 'bank' AND account_id = ?").get(x.budgetAccountId).id);
  X = { ...x, entries: { own, foreign, created } };
  const own1 = db.prepare('SELECT merchant FROM budget_entries WHERE id = ?').get(foreign);
  assert.equal(own1.merchant, 'Sternwarte Obscura', 'geteilt: die abgeglichene Buchung von B trägt den Händler');
  // Ein Haushaltsplan, der nur mit den verborgenen Buchungen überschritten wird: 60 + 70 = 130 > 100.
  assert.equal((await call(OWNER, '/plans/leisure', { method: 'PUT', body: JSON.stringify({ amount: 100 }) })).status, 200);
  phase = 'shared';
});

test('Querschnitt Liste: bei "privat" nur Datum, Betrag und Konto, bei "geteilt" wieder alles; A sieht immer alles', async () => {
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      const res = await list(as, `month=${MONTH}`);
      assertHidden(res.text, now, `Liste (${name})`);
      assertCategory(res.text, now, `Liste (${name})`);
      for (const id of Object.values(X.entries)) assert.ok(row(res, id), 'jede Zeile bleibt stehen, der Betrag zählt');
      assert.equal(row(res, X.entries.created).amount, -70);
      assert.equal(row(res, X.entries.created).details_hidden, now === 'private' ? true : undefined);
      const foreign = row(res, X.entries.foreign);
      assert.equal(foreign.title, 'Ben Zahlung', 'Titel und Kategorie der Buchung von B bleiben');
      assert.equal(foreign.category, 'health');
      assert.equal(foreign.merchant, now === 'private' ? null : 'Sternwarte Obscura');
      assert.equal(foreign.remittance, now === 'private' ? null : 'Okular-9921');
    }
    const own = await list(OWNER, `month=${MONTH}`);
    assert.equal(row(own, X.entries.created).merchant, 'Gondel Verleih', 'A sieht ihre Buchung in jedem Schritt');
    assert.equal(row(own, X.entries.own).merchant, 'Zebra Tierbedarf');
    assert.equal(row(own, X.entries.created).category, SECRET_CATEGORY);
    assert.ok(!own.text.includes('bank_match_prev'));
  });
});

test('Querschnitt Monatsübersicht: die Kategorie der verborgenen Buchungen bleibt verborgen, die Summe zählt weiter', async () => {
  /** @type {number | null} */
  let expenses = null;
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      const res = await call(as, `/summary?month=${MONTH}&scope=household`);
      assert.equal(res.status, 200, res.text);
      assertHidden(res.text, now, `Monatsübersicht (${name})`, []);
      assertCategory(res.text, now, `Monatsübersicht (${name})`);
      expenses ??= res.body.data.expenses;
      assert.equal(res.body.data.expenses, expenses, `Monatsübersicht (${name}): die Ausgaben zählen in jedem Schritt gleich`);
      if (now === 'private') assert.ok(res.body.data.byCategory.some((/** @type {any} */ c) => c.category === '__private__'), 'Sammelposten');
    }
    const own = await call(OWNER, `/summary?month=${MONTH}&scope=household`);
    assert.ok(own.text.includes(SECRET_CATEGORY), 'A sieht ihre Kategorie in jedem Schritt');
    assert.equal(own.body.data.expenses, expenses);
  });
  assert.equal(Math.abs(Number(expenses)), 147);
});

test('Querschnitt Statistik: Händler und Kategorie nur im Sammelposten, Summen gleich', async () => {
  /** @type {number | null} */
  let expenses = null;
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      const res = await call(as, `/stats?month=${MONTH}&scope=household`);
      assert.equal(res.status, 200, res.text);
      assertHidden(res.text, now, `Statistik (${name})`);
      assertCategory(JSON.stringify(res.body.data.byCategory), now, `Statistik (${name})`);
      const sum = res.body.data.byMerchant.reduce((/** @type {number} */ s, /** @type {any} */ m) => s + m.expenses, 0);
      expenses ??= sum;
      assert.equal(sum, expenses, `Statistik (${name}): die Händlersumme zählt in jedem Schritt gleich`);
      const merchants = res.body.data.byMerchant.map((/** @type {any} */ m) => m.merchant);
      if (now === 'private') assert.ok(merchants.includes('__private__'));
      else assert.ok(merchants.includes('Gondel Verleih') && merchants.includes('Zebra Tierbedarf'));
    }
    const own = await call(OWNER, `/stats?month=${MONTH}&scope=household`);
    assert.ok(own.text.includes('Gondel Verleih'), 'A sieht ihre Händler in jedem Schritt');
  });
});

test('Querschnitt Monatsplan: private Umsätze anderer zählen in keiner Kategorie mit', async () => {
  /** @param {any} as */
  const spent = async (as) => {
    const res = await call(as, `/plans?month=${MONTH}&scope=household`);
    assert.equal(res.status, 200, res.text);
    assert.ok(!res.text.includes('bank_match_prev'));
    for (const word of HIDDEN) assert.ok(!res.text.includes(word), word);
    return res.body.data.plans.find((/** @type {any} */ p) => p.category === SECRET_CATEGORY).actual;
  };
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) assert.equal(await spent(as), now === 'private' ? 0 : 130, `Monatsplan (${name}) bei ${now}`);
    assert.equal(await spent(OWNER), 130, 'A sieht in jedem Schritt ihren Stand');
  });
});

test('Querschnitt Hinweise: der Hinweis auf Überschreitung erscheint nur, wo die Person die Buchungen sehen darf', async () => {
  /** @param {any} as */
  const notices = async (as) => {
    const res = await call(as, '/limits/notices');
    assert.equal(res.status, 200, res.text);
    for (const word of HIDDEN) assert.ok(!res.text.includes(word), word);
    return res.body.data.limits.filter((/** @type {any} */ n) => n.category === SECRET_CATEGORY && n.kind === 'household');
  };
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      const found = await notices(as);
      if (now === 'private') assert.deepEqual(found, [], `Hinweis (${name}) bei privat`);
      else assert.deepEqual(found.map((/** @type {any} */ n) => [n.spent, n.over_by]), [[130, 30]], `Hinweis (${name}) bei geteilt`);
    }
    assert.equal((await notices(OWNER)).length, 1, 'A erhält den Hinweis in jedem Schritt');
  });
});

test('Querschnitt Zusammenfassung des Abrufs: Hinweise nach dem Stand der abrufenden Person, fremde Abrufe unlesbar', async () => {
  const benAccount = db.prepare('SELECT 1 FROM budget_bank_accounts ba JOIN budget_bank_connections c ON c.id = ba.connection_id WHERE c.owner_id = ?').get(B)
    ? null : linkedAccount(B, 'Giro Ben', 'DE00000000000000009002');
  assert.ok(benAccount !== undefined);
  /** @param {number} as @returns {Promise<{ jobId: string, body: any }>} */
  const run = async (as) => {
    const started = await call({ id: as, role: as === ADMIN ? 'admin' : 'member' }, '/bank/sync', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(started.status, 202, started.text);
    const job = await waitForSync(started.body.data.job_id);
    assert.equal(job?.status, 'done');
    const view = await call({ id: as, role: as === ADMIN ? 'admin' : 'member' }, `/bank/sync/${started.body.data.job_id}`);
    assert.equal(view.status, 200);
    return { jobId: started.body.data.job_id, body: view.body.data };
  };
  await cycle(async (now) => {
    const own = await run(A);
    assert.ok(own.body.notices.some((/** @type {any} */ n) => n.category === SECRET_CATEGORY), 'A: der Hinweis steht in ihrer Zusammenfassung');
    const ben = await run(B);
    const text = JSON.stringify(ben.body);
    for (const word of HIDDEN) assert.ok(!text.includes(word), `Zusammenfassung von B enthält "${word}"`);
    assert.equal(ben.body.notices.filter((/** @type {any} */ n) => n.category === SECRET_CATEGORY).length, now === 'private' ? 0 : 1,
      `Zusammenfassung von B bei ${now}`);
    // Der Abruf einer anderen Person ist weder lesbar noch startbar - auch nicht für den Administrator.
    for (const [, as] of VIEWERS) {
      assert.equal((await call(as, `/bank/sync/${own.jobId}`)).status, 404);
    }
    const admin = await call(ADMIN_ACTOR, '/bank/sync', { method: 'POST', body: JSON.stringify({}) });
    assert.equal(admin.status, 403, 'der Administrator ruft keine Konten anderer ab');
  });
});

test('Querschnitt Konten: Kennzeichen ohne verborgene Angaben, in jedem Schritt gleich', async () => {
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      const res = await call(as, '/accounts');
      assert.equal(res.status, 200);
      assertHidden(res.text, now, `Konten (${name})`, []);
      for (const leak of ['bank_account_key', 'DE00000000000000009001', 'account_ref']) assert.ok(!res.text.includes(leak), `Konten (${name}) verrät ${leak}`);
      const mine = res.body.data.accounts.find((/** @type {any} */ a) => a.id === X.budgetAccountId);
      assert.deepEqual(mine.bank, { linked: true, last_sync_at: mine.bank.last_sync_at, is_owner: false, disconnected: false });
    }
  });
});

test('Querschnitt Suche: Liste und globale Suche finden verborgene Angaben nur bei "geteilt"', async () => {
  await cycle(async (now) => {
    for (const q of ['Zebra', 'Quokka', 'Sternwarte', 'Okular', 'Gondel', 'Kahn']) {
      for (const [name, as] of VIEWERS) {
        const res = await call(as, `/?scope=household&q=${encodeURIComponent(q)}`);
        assert.equal(res.status, 200);
        assert.equal(res.body.data.length, now === 'private' ? 0 : 1, `Suche "${q}" (${name}) bei ${now}`);
        assert.ok(!res.text.includes('bank_match_prev'));
        const global = runTableSearch(db, q, as.id).budget;
        assert.equal(global.length, now === 'private' ? 0 : 1, `globale Suche "${q}" (${name}) bei ${now}`);
      }
    }
    assert.equal((await call(OWNER, `/?scope=household&q=${encodeURIComponent('Gondel')}`)).body.data.length, 1, 'A findet ihre Buchung in jedem Schritt');
    assert.equal(runTableSearch(db, 'Kahn', A).budget.length, 1);
  });
});

test('Querschnitt Dashboard: Kacheln ohne Händler und Kategorie, die Ausgaben zählen weiter', async () => {
  /** @type {Map<number, number>} */
  const totals = new Map();
  await cycle((now) => {
    for (const [name, as] of VIEWERS) {
      const tile = budgetOverviewSlice(db, /** @type {any} */ ({ userId: as.id }), /** @type {any} */ ({}), { month: MONTH });
      const text = JSON.stringify(tile);
      assertHidden(text, now, `Dashboard (${name})`, []);
      assert.ok(!JSON.stringify(tile.budget.topExpenses).includes(SECRET_CATEGORY), `Dashboard (${name}) zeigt die Kategorie von A bei ${now}`);
      if (!totals.has(as.id)) totals.set(as.id, tile.budget.expenses);
      assert.equal(tile.budget.expenses, totals.get(as.id), `Dashboard (${name}): die Ausgaben zählen in jedem Schritt gleich`);
    }
    const own = budgetOverviewSlice(db, /** @type {any} */ ({ userId: A }), /** @type {any} */ ({}), { month: MONTH });
    assert.ok(own.budget.topExpenses.some((/** @type {any} */ t) => t.category === SECRET_CATEGORY), 'A sieht ihre Kategorie in jedem Schritt');
  });
});

test('Querschnitt Export: Händler und Verwendungszweck leer, Beträge bleiben', async () => {
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      const res = await call(as, `/export?scope=household&month=${MONTH}`);
      assert.equal(res.status, 200);
      assertHidden(res.text, now, `Export (${name})`);
      assertCategory(res.text, now, `Export (${name})`);
      for (const amount of ['-60.00', '-17.00', '-70.00']) assert.ok(res.text.includes(amount), `Export (${name}) bei ${now} trägt ${amount}`);
    }
    const own = await call(OWNER, `/export?scope=household&month=${MONTH}`);
    assert.ok(own.text.includes('Gondel Verleih') && own.text.includes('Kahn-5150'));
  });
});

/**
 * Eine Anfrage mit Integrationstoken der Person, ohne Sitzung.
 * @param {number} userId @param {string} path
 */
async function viaToken(userId, path) {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer user-${userId}` } });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return text;
}

/** Die Daten einer Antwort ohne das Echo der Anfrage (die Suche gibt `q` zurück); Dateien bleiben, wie sie sind. @param {string} text */
function withoutEcho(text) {
  try { return JSON.stringify(JSON.parse(text).data ?? null); } catch { return text; }
}

test('Querschnitt REST mit API-Token (ohne Sitzung): dieselbe Maske auf jedem Weg', async () => {
  const paths = [
    `/?scope=household&month=${MONTH}`, `/summary?month=${MONTH}&scope=household`, `/stats?month=${MONTH}&scope=household`,
    `/plans?month=${MONTH}&scope=household`, '/limits/notices', '/accounts', `/export?scope=household&month=${MONTH}`,
    '/?scope=household&q=Gondel', '/?scope=household&q=Zebra',
  ];
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      for (const path of paths) {
        const text = withoutEcho(await viaToken(as.id, path));
        assert.ok(!text.includes('bank_match_prev'), `${path} (${name})`);
        if (now === 'private') for (const word of HIDDEN) assert.ok(!text.includes(word), `${path} (${name}): "${word}" bei privat`);
      }
      assert.ok((await viaToken(as.id, `/?scope=household&month=${MONTH}`)).includes(now === 'private' ? '"details_hidden":true' : 'Gondel Verleih'));
    }
    assert.ok((await viaToken(A, `/?scope=household&month=${MONTH}`)).includes('Gondel Verleih'), 'A über Token: alles');
  });
});

test('Querschnitt MCP: call_api_operation liefert der zweiten Person und dem Administrator nichts Verborgenes', async () => {
  /** @param {number} userId @param {string} path @param {Record<string, string>} query */
  const mcp = async (userId, path, query) => {
    const res = await fetch(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer user-${userId}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'call_api_operation', arguments: { method: 'GET', path, query } } }),
    });
    assert.equal(res.status, 200);
    const answer = await res.json();
    assert.equal(answer.result?.isError, false, JSON.stringify(answer));
    return JSON.stringify(answer);
  };
  const reads = /** @type {const} */ ([
    ['/api/v1/budget', { scope: 'household', month: MONTH }],
    ['/api/v1/budget/summary', { scope: 'household', month: MONTH }],
    ['/api/v1/budget/stats', { scope: 'household', month: MONTH }],
    ['/api/v1/budget/plans', { scope: 'household', month: MONTH }],
    ['/api/v1/budget/limits/notices', {}],
    ['/api/v1/budget/accounts', {}],
  ]);
  await cycle(async (now) => {
    for (const [name, as] of VIEWERS) {
      for (const [path, query] of reads) {
        const text = await mcp(as.id, path, query);
        assert.ok(!text.includes('bank_match_prev'), `${path} (${name})`);
        if (now === 'private') for (const word of HIDDEN) assert.ok(!text.includes(word), `MCP ${path} (${name}): "${word}" bei privat`);
      }
      const ledger = await mcp(as.id, '/api/v1/budget', { scope: 'household', month: MONTH });
      assert.equal(ledger.includes('Gondel Verleih'), now === 'shared', `MCP-Liste (${name}) bei ${now}`);
    }
    assert.ok((await mcp(A, '/api/v1/budget', { scope: 'household', month: MONTH })).includes('Gondel Verleih'), 'A über MCP: alles');
  });
});

test('Querschnitt Budget-Modus (FA-006): im gemeinsamen Budget sehen alle alles, zurück sind die Angaben wieder verborgen', async () => {
  setMode('personal');
  await switchTo('private');
  const hiddenNow = await list(MEMBER_B, `month=${MONTH}`);
  assertHidden(hiddenNow.text, 'private', 'Liste bei getrennten Budgets');

  setMode('shared');
  for (const [name, as] of VIEWERS) {
    const res = await list(as, `month=${MONTH}`);
    assertHidden(res.text, 'shared', `Liste im gemeinsamen Budget (${name})`);
    assertCategory(res.text, 'shared', `Liste im gemeinsamen Budget (${name})`);
    assert.equal(row(res, X.entries.created).merchant, 'Gondel Verleih');
    assert.equal((await call(as, '/limits/notices')).body.data.limits.some((/** @type {any} */ n) => n.category === SECRET_CATEGORY), true, 'auch der Hinweis');
    assertHidden((await call(as, `/export?scope=household&month=${MONTH}`)).text, 'shared', `Export im gemeinsamen Budget (${name})`);
  }
  // Privat lässt sich nur bei getrennten Budgets wählen.
  const refused = await call(OWNER, `/bank/accounts/${X.bankAccountId}`, { method: 'PATCH', body: JSON.stringify({ visibility: 'shared' }) });
  assert.equal(refused.status, 200);
  const again = await call(OWNER, `/bank/accounts/${X.bankAccountId}`, { method: 'PATCH', body: JSON.stringify({ visibility: 'private' }) });
  assert.ok([400, 409].includes(again.status), `privat im gemeinsamen Budget: ${again.status} ${again.text}`);
  phase = 'shared';

  // Zurück zu getrennten Budgets und "privat": wieder verborgen.
  setMode('personal');
  await switchTo('private');
  for (const [name, as] of VIEWERS) assertHidden((await list(as, `month=${MONTH}`)).text, 'private', `Liste nach dem Rückwechsel (${name})`);
  await switchTo('shared');
});
