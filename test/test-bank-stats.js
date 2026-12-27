/**
 * Modul: Bank-Integration - Suite stats (Pflichtenheft B13, FA-007, FA-018, NFA-007)
 * Zweck: GET /budget/stats liefert `byMerchant` ({merchant, expenses, count}, nur
 *        Ausgaben, größte Summe zuerst, Sammelposten `__none__` und
 *        `__private__`) und `count` je Kategorie. Summe der Kategorien = Summe
 *        der Händler = Ausgaben; private Beträge anderer stehen nur unter
 *        `__private__`. Jahresstatistik mit 20.000 Buchungen unter 2 s.
 * Ausführen: npm run test:bank-stats
 */

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
process.env.DB_PATH = ':memory:';

import test from 'node:test';
import assert from 'node:assert/strict';
import { createBudgetApp } from './budget-app.js';

const dbmod = await import('../server/db.js');
const db = dbmod.get();

const user = (/** @type {string} */ name) => Number(db.prepare(
  'INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, \'x\', \'member\')',
).run(name, name.toUpperCase()).lastInsertRowid);
const A = user('anna');
const B = user('ben');
const account = Number(db.prepare(
  'INSERT INTO budget_accounts (name, type, created_by) VALUES (\'Giro\', \'checking\', ?)',
).run(A).lastInsertRowid);

/** @param {'shared' | 'personal'} mode */
function setMode(mode) {
  db.prepare(`INSERT INTO sync_config (key, value) VALUES ('budget_mode', ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(mode);
}

const insert = db.prepare(`
  INSERT INTO budget_entries (title, amount, category, subcategory, date, account_id, created_by, owner_id, visibility, origin, merchant)
  VALUES (?, ?, ?, '', ?, ?, ?, ?, ?, 'bank', ?)
`);
/** @param {number} amount @param {string | null} merchant @param {{ category?: string, date?: string, owner?: number, visibility?: string }} [o] */
const book = (amount, merchant, o = {}) => insert.run(
  merchant || 'Buchung', amount, o.category || 'food', o.date || '2026-11-10', account, A, o.owner || A, o.visibility || 'shared', merchant,
);

let actor = A;
const app = await createBudgetApp({
  mount: ['budget'],
  auth: (req, _res, next) => { req.authUserId = actor; req.authRole = 'member'; req.session = { userId: actor }; next(); },
});
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
const BASE = `http://127.0.0.1:${server.address().port}/api/v1/budget`;
test.after(() => new Promise((resolve) => server.close(resolve)));

/** @param {number} as @param {string} query */
async function stats(as, query) {
  actor = as;
  const res = await fetch(`${BASE}/stats?scope=household&${query}`);
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));
  return body.data;
}
const sum = (/** @type {any[]} */ rows, /** @type {string} */ key) => rows.reduce((s, r) => s + r[key], 0);

test('bank-stats: drei REWE-Buchungen ergeben 100,00 € in 3 Buchungen', async () => {
  setMode('shared');
  book(-20, 'REWE'); book(-30, 'REWE'); book(-50, 'REWE');
  book(-40, 'Aral', { category: 'transport' });
  book(500, 'Arbeitgeber', { category: 'Erwerbseinkommen' }); // Einnahme zählt nicht
  const data = await stats(A, 'range=month&anchor=2026-11-15');
  assert.deepEqual(data.byMerchant, [
    { merchant: 'REWE', expenses: -100, count: 3 },
    { merchant: 'Aral', expenses: -40, count: 1 },
  ]);
  const food = data.byCategory.find((/** @type {any} */ c) => c.category === 'food');
  assert.equal(food.count, 3);
});

test('bank-stats: Kategorien = Händler = Ausgaben, Privates nur unter __private__', async () => {
  setMode('personal');
  book(-25, 'Geheim GmbH', { owner: B, visibility: 'shared_amount', category: 'leisure' });
  book(-15, null); // ohne Händler
  book(-12, 'Eigener Laden', { owner: A, visibility: 'private' });
  const data = await stats(A, 'range=month&anchor=2026-11-15');
  const merchants = data.byMerchant.map((/** @type {any} */ m) => m.merchant);
  assert.ok(!merchants.includes('Geheim GmbH'));
  assert.equal(data.byMerchant.find((/** @type {any} */ m) => m.merchant === '__private__').expenses, -25);
  assert.equal(data.byMerchant.find((/** @type {any} */ m) => m.merchant === '__none__').count, 1);
  assert.equal(sum(data.byMerchant, 'expenses'), data.totals.expenses);
  assert.equal(sum(data.byCategory, 'expenses'), data.totals.expenses);
  assert.ok(!data.byCategory.some((/** @type {any} */ c) => c.category === 'leisure'));
  const sorted = data.byMerchant.map((/** @type {any} */ m) => m.expenses);
  assert.deepEqual(sorted, [...sorted].sort((x, y) => x - y));
  // Ben sieht den eigenen Betrag unter dem Namen, Anna nicht.
  assert.ok(!JSON.stringify(data).includes('Geheim'));
  const mine = await stats(B, 'range=month&anchor=2026-11-15');
  assert.equal(mine.byMerchant.find((/** @type {any} */ m) => m.merchant === 'Geheim GmbH').expenses, -25);
});

test('bank-stats: Woche und Jahr, Vorperioden bleiben draußen', async () => {
  setMode('shared');
  book(-7, 'Bäckerei', { date: '2026-03-02' });
  const year = await stats(A, 'range=year&anchor=2026-06-01');
  assert.equal(year.byMerchant.find((/** @type {any} */ m) => m.merchant === 'Bäckerei').count, 1);
  const week = await stats(A, 'range=week&anchor=2026-11-10');
  assert.ok(!week.byMerchant.some((/** @type {any} */ m) => m.merchant === 'Bäckerei'));
  assert.equal(sum(week.byMerchant, 'expenses'), week.totals.expenses);
});

test('bank-stats: Jahresstatistik mit 20.000 Buchungen unter 2 s', async () => {
  setMode('shared');
  db.exec('DELETE FROM budget_entries');
  const cats = ['food', 'transport', 'leisure', 'housing'];
  db.transaction(() => {
  for (let i = 0; i < 20000; i++) {
    const month = String(1 + (i % 12)).padStart(2, '0');
    const day = String(1 + (i % 28)).padStart(2, '0');
    book(-(1 + (i % 90)), i % 10 === 0 ? null : `Händler ${i % 400}`, { category: cats[i % 4], date: `2027-${month}-${day}` });
  }
  })();
  const t0 = performance.now();
  const data = await stats(A, 'range=year&anchor=2027-06-15');
  const ms = performance.now() - t0;
  assert.ok(ms < 2000, `Jahresstatistik dauerte ${Math.round(ms)} ms`);
  assert.equal(sum(data.byMerchant, 'count'), 20000);
  assert.equal(sum(data.byMerchant, 'expenses'), data.totals.expenses);
  assert.equal(sum(data.byCategory, 'expenses'), data.totals.expenses);
});
