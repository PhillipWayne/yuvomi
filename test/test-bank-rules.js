/**
 * Modul: Bank-Integration - Suite rules (B9 Regeln verwalten)
 * Zweck: Prüft FA-012, FA-014 und FA-015 sowie die Reihenfolge nach FA-013
 *        und NFA-012 gegen echtes SQLite über die Routen: Anlegen und Liste,
 *        Fehler am Feld, Ändern, Löschen (Buchungen bleiben), fremde Regeln
 *        (Person B sieht und ändert nichts von Person A), ungültige Regeln
 *        nach gelöschter Kategorie, unassigned_matches, apply nur auf eigene
 *        nicht zugeordnete Buchungen ohne Handwahl und die AMAZON-Reihenfolge
 *        beim nächsten Abruf.
 * Ausführen: npm run test:bank-rules
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { startBankImportHarness, txn } from './bank-import-harness.js';

const h = await startBankImportHarness();
const { database, OWNER, OTHER, call, linkAccount, importTxns, entry } = h;
test.after(() => h.close());

let seq = 0;
/** Eine Regel über die Route. @param {Record<string, unknown>} body @param {number} [as] */
const createRule = (body, as = OWNER) => call('POST', '/bank/rules', body, as);
/** Übernimmt einen Umsatz und liefert die Buchung. @param {number} bankAccountId @param {string} merchant @param {string | null} [remittance] */
function importOne(bankAccountId, merchant, remittance = null) {
  seq += 1;
  importTxns(bankAccountId, [txn({ ref: `r-${seq}`, date: '2026-12-02', cents: -1000 - seq, counterparty: merchant, remittance })]);
  return database.prepare('SELECT * FROM budget_entries WHERE origin = ? ORDER BY id DESC LIMIT 1').get('bank');
}
const ids = (/** @type {any} */ res) => res.body.data.map((/** @type {any} */ r) => r.id);

test('FA-012: Regel aus der Buchung "REWE Markt GmbH": Händler als Suchbegriff, gekürzt gespeichert', async () => {
  const { bankAccountId } = linkAccount();
  const row = importOne(bankAccountId, 'REWE Markt GmbH');
  // Die Vorbelegung des Dialogs kommt aus der Buchung, wie die Liste sie liefert.
  const list = await call('GET', '/?month=2026-12&scope=household');
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const listed = list.body.data.find((/** @type {any} */ e) => e.id === row.id);
  assert.equal(listed.merchant, 'REWE Markt GmbH');
  assert.equal(listed.category, '__unassigned__');
  // Unverändert übernommen ist der Begriff gültig ...
  const full = await call('POST', '/bank/rules', { term: listed.merchant, field: 'merchant', category: 'food' });
  assert.equal(full.status, 201);
  assert.equal(full.body.data.unassigned_matches, 1);
  // ... und gekürzt auf "REWE" ebenso; er passt weiter auf dieselbe Buchung.
  const short = await call('PUT', `/bank/rules/${full.body.data.id}`, { term: listed.merchant.slice(0, 4), field: 'merchant', category: 'food' });
  assert.equal(short.status, 200);
  assert.equal(short.body.data.term, 'REWE');
  assert.equal(short.body.data.unassigned_matches, 1);
  assert.equal((await call('POST', `/bank/rules/${full.body.data.id}/apply`)).body.data.applied, 1);
  assert.equal(entry(row.id).category, 'food');
});

test('FA-012: Regel REWE im Händler erscheint in der Regelliste', async () => {
  const res = await createRule({ term: 'REWE', field: 'merchant', category: 'food' });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.unassigned_matches, 0);
  const list = await call('GET', '/bank/rules');
  assert.equal(list.status, 200);
  const rule = list.body.data.find((/** @type {any} */ r) => r.id === res.body.data.id);
  assert.equal(rule.term, 'REWE');
  assert.equal(rule.field, 'merchant');
  assert.equal(rule.category, 'food');
  assert.equal(rule.valid, true);
});

test('FA-012: Fehler am Feld, nichts wird gespeichert', async () => {
  const before = (await call('GET', '/bank/rules')).body.data.length;
  /** @type {Array<[Record<string, unknown>, string, string]>} */
  const cases = [
    [{ field: 'merchant', category: 'food' }, 'term', 'bank_rule_term_invalid'],
    [{ term: ' a ', field: 'merchant', category: 'food' }, 'term', 'bank_rule_term_invalid'],
    [{ term: 'x'.repeat(101), field: 'merchant', category: 'food' }, 'term', 'bank_rule_term_invalid'],
    [{ term: 'Aral', field: 'amount', category: 'food' }, 'field', 'bank_rule_field_invalid'],
    [{ term: 'Aral', field: 'both' }, 'category', 'bank_rule_category_invalid'],
    [{ term: 'Aral', field: 'both', category: 'gibt-es-nicht' }, 'category', 'bank_rule_category_invalid'],
    [{ term: 'Aral', field: 'both', category: '__unassigned__' }, 'category', 'bank_rule_category_invalid'],
    [{ term: 'Aral', field: 'both', category: 'food', subcategory: 'gibt-es-nicht' }, 'subcategory', 'bank_rule_subcategory_invalid'],
  ];
  for (const [body, field, reason] of cases) {
    const res = await createRule(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.reason, reason);
    assert.equal(res.body.params.field, field);
  }
  assert.equal((await call('GET', '/bank/rules')).body.data.length, before);
});

test('FA-012: Suchbegriff mit 2 und 100 Zeichen ist gültig, Einnahmenkategorie ebenso', async () => {
  assert.equal((await createRule({ term: 'ab', field: 'both', category: 'food' })).status, 201);
  assert.equal((await createRule({ term: 'y'.repeat(100), field: 'remittance', category: 'food' })).status, 201);
  assert.equal((await createRule({ term: 'Gehalt', field: 'remittance', category: 'Erwerbseinkommen' })).status, 201);
});

test('Unterkategorie muss zur Kategorie passen', async () => {
  database.prepare("INSERT INTO budget_subcategories (key, category_key, name) VALUES ('sub_food_a', 'food', 'A'), ('sub_trans_a', 'transport', 'A2')").run();
  const ok = await createRule({ term: 'Bäcker', field: 'merchant', category: 'food', subcategory: 'sub_food_a' });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.data.subcategory, 'sub_food_a');
  const bad = await createRule({ term: 'Bäcker', field: 'merchant', category: 'food', subcategory: 'sub_trans_a' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.params.field, 'subcategory');
});

test('FA-012: Person B sieht und ändert keine Regeln von Person A (NFA-012)', async () => {
  const mine = await createRule({ term: 'GEHEIM', field: 'merchant', category: 'food' });
  const id = mine.body.data.id;
  const theirs = await call('GET', '/bank/rules', undefined, OTHER);
  assert.equal(theirs.status, 200);
  assert.deepEqual(theirs.body.data, []);
  const put = await call('PUT', `/bank/rules/${id}`, { term: 'Fremd', field: 'merchant', category: 'food' }, OTHER);
  assert.equal(put.status, 404);
  assert.equal(put.body.reason, 'bank_rule_not_found');
  assert.equal((await call('DELETE', `/bank/rules/${id}`, undefined, OTHER)).status, 404);
  assert.equal((await call('POST', `/bank/rules/${id}/apply`, undefined, OTHER)).status, 404);
  const reorder = await call('PUT', '/bank/rules/order', { ids: [id] }, OTHER);
  assert.equal(reorder.status, 400);
  const row = database.prepare('SELECT * FROM budget_bank_rules WHERE id = ?').get(id);
  assert.equal(row.term, 'GEHEIM');
  assert.equal(row.owner_id, OWNER);
  // eigene Regeln von B entstehen unabhängig
  assert.equal((await createRule({ term: 'EIGEN', field: 'merchant', category: 'food' }, OTHER)).status, 201);
  assert.equal((await call('GET', '/bank/rules')).body.data.some((/** @type {any} */ r) => r.term === 'EIGEN'), false);
});

test('Ändern: Felder werden geprüft, unassigned_matches kommt mit', async () => {
  const { bankAccountId } = linkAccount();
  importOne(bankAccountId, 'Zalando Shop');
  const created = await createRule({ term: 'Nix', field: 'merchant', category: 'food' });
  const id = created.body.data.id;
  const bad = await call('PUT', `/bank/rules/${id}`, { term: '', field: 'merchant', category: 'food' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.params.field, 'term');
  const put = await call('PUT', `/bank/rules/${id}`, { term: 'zalando', field: 'merchant', category: 'shopping_clothing' });
  assert.equal(put.status, 200);
  assert.equal(put.body.data.term, 'zalando');
  assert.equal(put.body.data.unassigned_matches, 1);
});

test('FA-014: zwölf Aral-Buchungen unter Nicht zugeordnet stehen nach apply unter Mobilität', async () => {
  const { bankAccountId } = linkAccount();
  const aral = [];
  for (let i = 0; i < 12; i += 1) aral.push(importOne(bankAccountId, 'Aral Tankstelle').id);
  const other = importOne(bankAccountId, 'Kaufland');
  const res = await createRule({ term: 'Aral', field: 'merchant', category: 'transport' });
  assert.equal(res.body.data.unassigned_matches, 12);
  const applied = await call('POST', `/bank/rules/${res.body.data.id}/apply`);
  assert.equal(applied.status, 200);
  assert.equal(applied.body.data.applied, 12);
  for (const id of aral) {
    const row = entry(id);
    assert.equal(row.category, 'transport');
    assert.equal(row.rule_id, res.body.data.id);
    assert.equal(row.category_manual, 0);
  }
  assert.equal(entry(other.id).category, '__unassigned__');
  assert.equal(res.body.data.unassigned_matches, 12);
  assert.equal((await call('PUT', `/bank/rules/${res.body.data.id}`, { term: 'Aral', field: 'merchant', category: 'transport' })).body.data.unassigned_matches, 0);
});

test('FA-014: bereits zugeordnete Aral-Buchung bleibt unter Lebensmittel', async () => {
  const { bankAccountId } = linkAccount();
  const row = importOne(bankAccountId, 'Aral Station');
  database.prepare("UPDATE budget_entries SET category = 'food' WHERE id = ?").run(row.id);
  const rule = await createRule({ term: 'Aral Station', field: 'merchant', category: 'transport' });
  assert.equal(rule.body.data.unassigned_matches, 0);
  const applied = await call('POST', `/bank/rules/${rule.body.data.id}/apply`);
  assert.equal(applied.body.data.applied, 0);
  assert.equal(entry(row.id).category, 'food');
});

test('FA-015: von Hand auf Wohnen gestellte REWE-Buchung bleibt bei apply und Abruf', async () => {
  const { bankAccountId } = linkAccount();
  const row = importOne(bankAccountId, 'REWE Markt Hand');
  // Von Hand über die Eintrags-Route: das setzt category_manual (FA-015)
  const put = await call('PUT', `/${row.id}`, { category: 'housing' });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(entry(row.id).category_manual, 1);
  const rule = await createRule({ term: 'REWE Markt Hand', field: 'merchant', category: 'food' });
  assert.equal(rule.body.data.unassigned_matches, 0);
  await call('POST', `/bank/rules/${rule.body.data.id}/apply`);
  assert.equal(entry(row.id).category, 'housing');
  // erneuter Abruf derselben Umsätze ändert nichts
  importTxns(bankAccountId, [txn({ ref: `r-${seq}`, date: '2026-12-02', cents: -1000 - seq, counterparty: 'REWE Markt Hand' })]);
  assert.equal(entry(row.id).category, 'housing');
});

test('apply: fremde Buchungen und fremde Konten werden nicht angefasst', async () => {
  const mineAccount = linkAccount();
  const theirAccount = linkAccount({ ownerId: OTHER });
  const mine = importOne(mineAccount.bankAccountId, 'Lidl Nord');
  const theirs = importOne(theirAccount.bankAccountId, 'Lidl Nord');
  const rule = await createRule({ term: 'lidl', field: 'both', category: 'food' });
  assert.equal(rule.body.data.unassigned_matches, 1);
  assert.equal((await call('POST', `/bank/rules/${rule.body.data.id}/apply`)).body.data.applied, 1);
  assert.equal(entry(mine.id).category, 'food');
  assert.equal(entry(theirs.id).category, '__unassigned__');
});

test('Suchfeld: Verwendungszweck wird nur bei remittance und both durchsucht', async () => {
  const { bankAccountId } = linkAccount();
  importOne(bankAccountId, 'Shop A', 'Rechnung Sonderposten 77');
  const m = await createRule({ term: 'sonderposten', field: 'merchant', category: 'food' });
  const r = await createRule({ term: 'SONDERPOSTEN', field: 'remittance', category: 'food' });
  const b = await createRule({ term: 'Sonderposten', field: 'both', category: 'food' });
  assert.equal(m.body.data.unassigned_matches, 0);
  assert.equal(r.body.data.unassigned_matches, 1);
  assert.equal(b.body.data.unassigned_matches, 1);
});

test('FA-012: Löschen lässt zugeordnete Buchungen in ihrer Kategorie', async () => {
  const { bankAccountId } = linkAccount();
  const rule = await createRule({ term: 'Edeka Süd', field: 'merchant', category: 'food' });
  const row = importOne(bankAccountId, 'Edeka Süd');
  assert.equal(row.category, 'food');
  assert.equal(row.rule_id, rule.body.data.id);
  const del = await call('DELETE', `/bank/rules/${rule.body.data.id}`);
  assert.equal(del.status, 200);
  assert.equal(entry(row.id).category, 'food');
  assert.equal(entry(row.id).rule_id, null);
  assert.equal(entry(row.id).category_manual, 0);
  assert.equal((await call('GET', '/bank/rules')).body.data.some((/** @type {any} */ r) => r.id === rule.body.data.id), false);
  assert.equal((await call('DELETE', `/bank/rules/${rule.body.data.id}`)).status, 404);
});

test('gelöschte Kategorie: Regel ist ungültig, wirkt nicht und apply sagt 409', async () => {
  database.prepare("INSERT INTO budget_categories (key, name, type) VALUES ('temp_cat', 'Temp', 'expense')").run();
  const { bankAccountId } = linkAccount();
  const rule = await createRule({ term: 'Tempshop', field: 'merchant', category: 'temp_cat' });
  database.prepare("DELETE FROM budget_categories WHERE key = 'temp_cat'").run();
  const listed = (await call('GET', '/bank/rules')).body.data.find((/** @type {any} */ r) => r.id === rule.body.data.id);
  assert.equal(listed.valid, false);
  assert.equal(importOne(bankAccountId, 'Tempshop').category, '__unassigned__');
  const applied = await call('POST', `/bank/rules/${rule.body.data.id}/apply`);
  assert.equal(applied.status, 409);
  assert.equal(applied.body.reason, 'bank_rule_invalid');
});

test('FA-013: Reihenfolgewechsel wirkt beim nächsten Abruf (AMAZON)', async () => {
  const { bankAccountId } = linkAccount();
  const one = await createRule({ term: 'AMAZON', field: 'merchant', category: 'shopping_clothing' });
  const two = await createRule({ term: 'AMAZON PRIME', field: 'merchant', category: 'subscriptions' });
  const order = (await call('GET', '/bank/rules')).body.data.map((/** @type {any} */ r) => r.id);
  assert.ok(order.indexOf(one.body.data.id) < order.indexOf(two.body.data.id));
  assert.equal(importOne(bankAccountId, 'AMAZON PRIME').category, 'shopping_clothing');

  const swapped = order.filter((/** @type {number} */ i) => i !== two.body.data.id);
  swapped.splice(swapped.indexOf(one.body.data.id), 0, two.body.data.id);
  const res = await call('PUT', '/bank/rules/order', { ids: swapped });
  assert.equal(res.status, 200);
  assert.deepEqual(ids(res), swapped);
  assert.equal(importOne(bankAccountId, 'AMAZON PRIME').category, 'subscriptions');
});

test('Reihenfolge: unvollständige, doppelte oder fremde Kennungen werden abgelehnt', async () => {
  const own = (await call('GET', '/bank/rules')).body.data.map((/** @type {any} */ r) => r.id);
  const before = own.join();
  for (const bad of [own.slice(1), [...own, own[0]], [...own.slice(1), 999999]]) {
    const res = await call('PUT', '/bank/rules/order', { ids: bad });
    assert.equal(res.status, 400);
    assert.equal(res.body.reason, 'bank_rule_order_invalid');
  }
  // kein Feld-Array: schon das Schema der Anfrage lehnt ab
  assert.equal((await call('PUT', '/bank/rules/order', { ids: 'x' })).status, 400);
  assert.equal((await call('PUT', '/bank/rules/order', {})).status, 400);
  assert.equal(ids(await call('GET', '/bank/rules')).join(), before);
});
