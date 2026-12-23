/**
 * Modul: Bank-Integration - Suite limits (B10 Grenzen und Hinweise)
 * Zweck: Prüft FA-019, FA-020 und FA-021 sowie den Ablaufhinweis aus FA-022
 *        gegen echtes SQLite über die Routen (`/limits/*`, `/plans`,
 *        `/summary`, `/bank/sync/:jobId`) mit zwei Personen, beide
 *        Administratoren (NFA-011 ohne Vorrecht):
 *          - Haushaltsgrenzen aus dem Monatsplan, Stand je Person im Bereich
 *            Haushalt; gemeinsames Budget gleich für alle, getrennte Budgets
 *            mit geteilten Buchungen aller und eigenen privaten, nie privaten
 *            anderer (der private Umsatz löst nur bei A einen Hinweis aus);
 *            ein Hinweis je Kategorie, nur im laufenden Monat, nicht ohne Plan.
 *          - Persönliche Grenzen nur bei getrennten Budgets, nur eigene
 *            private verbundene Konten, nur für die Person selbst; im
 *            gemeinsamen Modus abgelehnt.
 *          - Zusammenfassung des Abrufs mit dem Stand des Starters; Ausblenden
 *            nur für die Person und den Monat, ältere Zeilen gehen beim
 *            Schreiben; Ausblenden reicht mit Leserecht.
 *          - Ablaufhinweis ab sieben Tagen vor dem letzten Tag der Freigabe.
 * Ausführen: npm run test:bank-limits
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { startBankImportHarness, txn } from './bank-import-harness.js';

const h = await startBankImportHarness();
const { database, OWNER: A, OTHER: B, call, linkAccount, importTxns, setBudgetMode, addRule } = h;
test.after(() => h.close());

const limits = await import('../server/services/budget-limits.ts');
const { currentMonthKey, consentNotices, dismissNotice, noticesFor } = limits;
const { sessionModuleAccessRequirement, tokenAllows } = await import('../server/scopes.js');

const MONTH = currentMonthKey(database);
const DAY = `${MONTH}-01`;

/** Der Monat `n` Monate nach `ym` (YYYY-MM). @param {string} ym @param {number} n */
function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
const PREVIOUS = shiftMonth(MONTH, -1);
const NEXT = shiftMonth(MONTH, 1);

const CASH = Number(database.prepare(
  "INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by) VALUES ('Kasse', 'cash', 0, 'EUR', ?)",
).run(A).lastInsertRowid);

let seq = 0;

/**
 * Eine von Hand eingetragene Ausgabe.
 * @param {{ owner?: number, amount: number, category?: string, visibility?: string, date?: string }} spec
 */
function manual(spec) {
  const owner = spec.owner ?? A;
  return Number(database.prepare(`
    INSERT INTO budget_entries (title, amount, category, subcategory, date, account_id, created_by, owner_id, visibility)
    VALUES ('Einkauf', ?, ?, '', ?, ?, ?, ?, ?)
  `).run(-Math.abs(spec.amount), spec.category ?? 'food', spec.date ?? DAY, CASH, owner, owner, spec.visibility ?? 'shared').lastInsertRowid);
}

/**
 * Übernimmt einen Umsatz; die Regel der Person ordnet ihn der Kategorie zu.
 * @param {number} bankAccountId @param {number} euros @param {string} merchant @param {string} [date]
 */
function importSpend(bankAccountId, euros, merchant, date = DAY) {
  seq += 1;
  return importTxns(bankAccountId, [txn({ ref: `lim-${seq}`, date, cents: -Math.round(euros * 100), counterparty: merchant })]);
}

/** Regeln je Person: REWE → Lebensmittel, KINO → Freizeit. */
function rules() {
  for (const owner of [A, B]) {
    addRule({ ownerId: owner, term: 'REWE', category: 'food', sortOrder: 1 });
    addRule({ ownerId: owner, term: 'KINO', category: 'leisure', sortOrder: 2 });
  }
}

/** @param {number} as @returns {Promise<any>} */
async function notices(as) {
  const res = await call('GET', '/limits/notices', undefined, as);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
}

/** @param {number} as @param {string} category @param {'household' | 'personal'} [kind] */
async function noticeOf(as, category, kind = 'household') {
  return (await notices(as)).limits.filter((/** @type {any} */ n) => n.category === category && n.kind === kind);
}

/** @param {number} as @param {string} category @param {string} [scope] @returns {Promise<any>} */
async function planRow(as, category, scope = 'household') {
  const res = await call('GET', `/plans?month=${MONTH}&scope=${scope}`, undefined, as);
  assert.equal(res.status, 200);
  return res.body.data.plans.find((/** @type {any} */ p) => p.category === category);
}

test.beforeEach(() => {
  for (const table of ['budget_entries', 'budget_plans', 'budget_personal_limits', 'budget_limit_dismissals', 'budget_bank_rules', 'budget_bank_connections']) {
    database.prepare(`DELETE FROM ${table}`).run();
  }
  setBudgetMode('shared');
  rules();
});

// ---------------------------------------------------------------------------
// FA-019: Ausgabengrenzen des Haushalts mit Hinweis
// ---------------------------------------------------------------------------

const LEBENSMITTEL = { kind: 'household', category: 'food', month: MONTH, limit: 400, spent: 410, over_by: 10 };

test('FA-019: gemeinsames Budget, 380 € + übernommene 30 € → alle Mitglieder sehen "410,00 € von 400,00 €, 10,00 € überschritten"', async () => {
  assert.equal((await call('PUT', '/plans/food', { amount: 400 })).status, 200);
  manual({ owner: B, amount: 380 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'shared' });
  assert.deepEqual(await noticeOf(A, 'food'), [], 'vor dem Umsatz keine Überschreitung');
  importSpend(bankAccountId, 30, 'REWE Markt GmbH');
  assert.deepEqual(await noticeOf(A, 'food'), [LEBENSMITTEL]);
  assert.deepEqual(await noticeOf(B, 'food'), [LEBENSMITTEL]);
});

test('FA-019: getrennte Budgets, Umsatz von einem geteilten Konto → A und B sehen beide den Hinweis', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ owner: A, amount: 200 });
  manual({ owner: B, amount: 180 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'shared' });
  importSpend(bankAccountId, 30, 'REWE Markt GmbH');
  assert.deepEqual(await noticeOf(A, 'food'), [LEBENSMITTEL]);
  assert.deepEqual(await noticeOf(B, 'food'), [LEBENSMITTEL]);
});

test('FA-019: getrennte Budgets, privater Umsatz von A → nur A sieht den Hinweis; B sieht 380 € von 400 € und hat die 30 € in den Ausgaben', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ owner: A, amount: 200 });
  manual({ owner: B, amount: 180 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  importSpend(bankAccountId, 30, 'REWE Markt GmbH');

  assert.deepEqual(await noticeOf(A, 'food'), [LEBENSMITTEL]);
  assert.deepEqual(await noticeOf(B, 'food'), [], 'kein Hinweis bei B (auch als Administrator)');
  const forB = await planRow(B, 'food');
  assert.equal(forB.actual, 380);
  assert.equal(forB.planned, 400);
  assert.equal(forB.over, false);
  const summary = await call('GET', `/summary?month=${MONTH}&scope=household`, undefined, B);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.data.expenses, -410, 'die 30 € zählen in den Ausgaben des Monats von B');
  // Der Hinweis gilt für den ganzen Haushalt aus Sicht von A, auch wenn A
  // im Monatsplan gerade nur die eigenen Buchungen zeigt (230 €).
  assert.equal((await planRow(A, 'food', 'mine')).actual, 230);
  assert.equal((await noticeOf(A, 'food'))[0].spent, 410);
});

test('FA-019, NFA-011: beliebige private Umsätze von A ändern bei B weder Stand noch Hinweis irgendeiner Kategorie', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 400 });
  await call('PUT', '/plans/leisure', { amount: 50 });
  await call('PUT', '/plans/transport', { amount: 10 });
  manual({ owner: B, amount: 395 });
  manual({ owner: B, amount: 20, category: 'transport' });
  const plansOfB = async () => (await call('GET', `/plans?month=${MONTH}&scope=household`, undefined, B)).body.data.plans;
  const beforePlans = await plansOfB();
  const beforeNotices = await notices(B);
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  importSpend(bankAccountId, 30, 'REWE Markt GmbH');
  importSpend(bankAccountId, 75.5, 'KINO am Markt');
  importSpend(bankAccountId, 12, 'Unbekannt GmbH'); // nicht zugeordnet
  assert.deepEqual(await plansOfB(), beforePlans);
  assert.deepEqual(await notices(B), beforeNotices);
  const ofA = (await notices(A)).limits.map((/** @type {any} */ n) => n.category).sort();
  assert.deepEqual(ofA, ['food', 'leisure', 'transport'], 'bei A lösen dieselben Umsätze Hinweise aus');
});

test('FA-019: ein weiterer Umsatz aktualisiert den bestehenden Hinweis statt einen zweiten zu bringen', async () => {
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ amount: 380 });
  const { bankAccountId } = linkAccount({ visibility: 'shared' });
  importSpend(bankAccountId, 30, 'REWE Markt GmbH');
  assert.deepEqual(await noticeOf(A, 'food'), [LEBENSMITTEL]);
  importSpend(bankAccountId, 15.25, 'REWE City');
  assert.deepEqual(await noticeOf(A, 'food'), [{ ...LEBENSMITTEL, spent: 425.25, over_by: 25.25 }]);
});

test('FA-019: eine Kategorie ohne geplanten Betrag bringt keinen Hinweis', async () => {
  await call('PUT', '/plans/food', { amount: 400 });
  const { bankAccountId } = linkAccount({ visibility: 'shared' });
  importSpend(bankAccountId, 999, 'KINO Palast');
  assert.deepEqual((await notices(A)).limits, []);
});

test('FA-019: eine Überschreitung in einem vergangenen Monat bringt keinen Hinweis, auch nicht nach nachträglicher Übernahme', async () => {
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ amount: 390, date: `${PREVIOUS}-10` });
  const { bankAccountId } = linkAccount({ visibility: 'shared' });
  importSpend(bankAccountId, 30, 'REWE Markt GmbH', `${PREVIOUS}-12`);
  assert.deepEqual((await notices(A)).limits, []);
  assert.deepEqual((await notices(B)).limits, []);
});

test('FA-019: der laufende Monat richtet sich nach der Zeitzone des Haushalts', () => {
  database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('household_timezone', 'Pacific/Kiritimati')").run();
  try {
    // 31. um 20:00 UTC ist in UTC+14 schon der Erste des Folgemonats.
    assert.equal(currentMonthKey(database, new Date('2026-08-31T20:00:00Z')), '2026-09');
  } finally {
    database.prepare("DELETE FROM sync_config WHERE key = 'household_timezone'").run();
  }
});

// ---------------------------------------------------------------------------
// FA-020: Persönliche Ausgabengrenzen für private Konten
// ---------------------------------------------------------------------------

test('FA-020: A setzt "Freizeit 100,00 €" und sieht den Stand ihrer privaten Ausgaben dagegen', async () => {
  setBudgetMode('personal');
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  const put = await call('PUT', '/limits/personal/leisure', { amount: 100 });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.deepEqual(put.body.data, { category: 'leisure', amount: 100 });
  importSpend(bankAccountId, 40, 'KINO am Markt');
  const res = await call('GET', '/limits/personal');
  assert.equal(res.status, 200);
  assert.equal(res.body.data.month, MONTH);
  assert.deepEqual(res.body.data.limits, [
    { category: 'leisure', amount: 100, spent: 40, remaining: 60, ratio: 0.4, over: false, dismissed: false },
  ]);
});

test('FA-020: 95 € + privater Umsatz über 10 € → A erhält "Freizeit: 105,00 € von 100,00 €, 5,00 € überschritten", B keinen Hinweis', async () => {
  setBudgetMode('personal');
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  await call('PUT', '/limits/personal/leisure', { amount: 100 });
  importSpend(bankAccountId, 95, 'KINO am Markt');
  assert.deepEqual(await noticeOf(A, 'leisure', 'personal'), []);
  importSpend(bankAccountId, 10, 'KINO am Markt');
  assert.deepEqual(await noticeOf(A, 'leisure', 'personal'), [
    { kind: 'personal', category: 'leisure', month: MONTH, limit: 100, spent: 105, over_by: 5 },
  ]);
  assert.deepEqual((await notices(B)).limits, [], 'B erhält keinen Hinweis');
});

test('FA-020: Ausgaben von A auf einem geteilten Konto zählen nicht zur persönlichen Grenze, Buchungen anderer ebenso nicht', async () => {
  setBudgetMode('personal');
  const priv = linkAccount({ ownerId: A, visibility: 'private' });
  const shared = linkAccount({ ownerId: A, visibility: 'shared' });
  await call('PUT', '/limits/personal/leisure', { amount: 100 });
  importSpend(priv.bankAccountId, 20, 'KINO am Markt');
  importSpend(shared.bankAccountId, 500, 'KINO am Markt');
  manual({ owner: A, amount: 300, category: 'leisure' }); // von Hand, ohne Bankkonto
  // Eine Buchung von B auf dem privaten Konto von A (abgeglichen, als das Konto noch geteilt war).
  database.prepare(`
    INSERT INTO budget_entries (title, amount, category, subcategory, date, account_id, created_by, owner_id, visibility)
    VALUES ('Fremd', -70, 'leisure', '', ?, ?, ?, ?, 'shared')
  `).run(DAY, priv.budgetAccountId, B, B);
  const res = await call('GET', '/limits/personal');
  assert.equal(res.body.data.limits[0].spent, 20);
  assert.deepEqual(await noticeOf(A, 'leisure', 'personal'), []);
});

test('FA-020: B sieht die persönlichen Grenzen von A weder bei den Grenzen noch im Monatsplan, ändert und löscht sie nicht', async () => {
  setBudgetMode('personal');
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  await call('PUT', '/limits/personal/leisure', { amount: 100 });
  importSpend(bankAccountId, 150, 'KINO am Markt');
  const ofB = await call('GET', '/limits/personal', undefined, B);
  assert.equal(ofB.status, 200);
  assert.deepEqual(ofB.body.data.limits, []);
  const plansOfB = await call('GET', `/plans?month=${MONTH}&scope=household`, undefined, B);
  assert.equal(JSON.stringify(plansOfB.body).includes('leisure'), false, 'kein Wort von Freizeit im Monatsplan von B');
  const del = await call('DELETE', '/limits/personal/leisure', undefined, B);
  assert.equal(del.status, 404);
  assert.equal(del.body.reason, 'budget_limit_not_found');
  assert.equal((await call('PUT', '/limits/personal/leisure', { amount: 999 }, B)).status, 200, 'B legt eine eigene Grenze an');
  const ofA = await call('GET', '/limits/personal');
  assert.deepEqual(ofA.body.data.limits.map((/** @type {any} */ l) => [l.category, l.amount]), [['leisure', 100]]);
  assert.deepEqual(await noticeOf(B, 'leisure', 'personal'), [], 'B hat keine privaten Freizeit-Ausgaben');
});

test('FA-020: im gemeinsamen Budget werden persönliche Grenzen nicht angeboten (409) und nie berechnet', async () => {
  setBudgetMode('personal');
  await call('PUT', '/limits/personal/leisure', { amount: 10 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  importSpend(bankAccountId, 50, 'KINO am Markt');
  setBudgetMode('shared');
  for (const [method, path, body] of /** @type {Array<[string, string, unknown]>} */ ([
    ['GET', '/limits/personal', undefined],
    ['PUT', '/limits/personal/leisure', { amount: 100 }],
    ['DELETE', '/limits/personal/leisure', undefined],
    ['POST', '/limits/notices/dismiss', { kind: 'personal', category: 'leisure' }],
  ])) {
    const res = await call(method, path, body);
    assert.equal(res.status, 409, `${method} ${path}`);
    assert.equal(res.body.reason, 'budget_limit_personal_mode_required');
  }
  assert.deepEqual((await notices(A)).limits.filter((/** @type {any} */ n) => n.kind === 'personal'), []);
  assert.equal(database.prepare('SELECT amount FROM budget_personal_limits WHERE user_id = ?').get(A).amount, 10, 'nichts geändert');
});

test('FA-020: Grenze nur für Ausgabenkategorien und mit einem Betrag über 0, Fehler am Feld', async () => {
  setBudgetMode('personal');
  /** @type {Array<[string, unknown, number, string, string]>} */
  const cases = [
    ['gibt-es-nicht', { amount: 10 }, 400, 'budget_limit_category_invalid', 'category'],
    ['Erwerbseinkommen', { amount: 10 }, 400, 'budget_limit_category_invalid', 'category'],
    ['__private__', { amount: 10 }, 400, 'budget_limit_category_invalid', 'category'],
    ['leisure', { amount: 0 }, 400, 'budget_limit_amount_invalid', 'amount'],
    ['leisure', { amount: -5 }, 400, 'budget_limit_amount_invalid', 'amount'],
    ['leisure', { amount: 0.001 }, 400, 'budget_limit_amount_invalid', 'amount'],
  ];
  for (const [category, body, status, reason, field] of cases) {
    const res = await call('PUT', `/limits/personal/${encodeURIComponent(category)}`, body);
    assert.equal(res.status, status, `${category} ${JSON.stringify(body)}`);
    assert.equal(res.body.reason, reason);
    assert.equal(res.body.params.field, field);
  }
  assert.equal((await call('PUT', '/limits/personal/leisure', { amount: '10' })).status, 400, 'Betrag als Text lehnt das Schema ab');
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_personal_limits').get().n, 0);
  const put = await call('PUT', '/limits/personal/leisure', { amount: 99.999 });
  assert.equal(put.body.data.amount, 100, 'auf Cent gerundet');
  assert.equal((await call('PUT', '/limits/personal/leisure', { amount: 120 })).body.data.amount, 120, 'eine Grenze je Kategorie, ersetzt');
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_personal_limits').get().n, 1);
  assert.deepEqual((await call('DELETE', '/limits/personal/leisure')).body.data, { deleted: true });
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_personal_limits').get().n, 0);
});

// ---------------------------------------------------------------------------
// FA-021: Darstellung der Hinweise
// ---------------------------------------------------------------------------

const { startFakeEnableBanking } = await import('./fake-enablebanking.js');
const { createEnableBankingProvider } = await import('../server/services/bank/providers/enablebanking.ts');
const { saveAccess } = await import('../server/services/bank/access.ts');
const { sealSecret } = await import('../server/services/bank/secret-box.ts');
const { startSync, waitForSync } = await import('../server/services/bank/sync-jobs.ts');
const { get } = await import('../server/db.js');

const fake = await startFakeEnableBanking();
test.after(() => fake.close());
const provider = createEnableBankingProvider({ baseUrl: fake.url });
await saveAccess(get(), { application_id: fake.applicationId, private_key: fake.privateKeyPem }, A, provider);

/** Verbindet ein Konto über die Attrappe wie B5. @param {string} key @param {number} ownerId @param {'shared' | 'private'} visibility */
async function connectViaFake(key, ownerId, visibility) {
  fake.grantNext([key]);
  const { url } = await provider.startAuthorization(fake.credentials, {
    institution: 'Sparkasse KölnBonn', redirectUrl: 'https://yuvomi.example/cb', state: 'c'.repeat(64),
    validUntil: new Date(Date.now() + 80 * 86_400_000).toISOString(),
  });
  const session = await provider.createSession(fake.credentials, String((await fake.authorize(url)).code));
  const [account] = session.accounts;
  return linkAccount({
    ownerId, visibility, iban: String(account.iban), accountRefEnc: sealSecret(account.accountRef), sessionRefEnc: sealSecret(session.sessionRef),
  });
}

test('FA-021: die Zusammenfassung des Abrufs enthält den Hinweis mit dem Stand der abrufenden Person, nur für sie', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ owner: A, amount: 200 });
  manual({ owner: B, amount: 180 });
  fake.setTransactions('giro', [{
    entry_reference: 'LIM-SYNC-1', status: 'BOOK', credit_debit_indicator: 'DBIT', transaction_amount: { amount: '30.00', currency: 'EUR' },
    booking_date: DAY, value_date: DAY, creditor: { name: 'REWE Markt GmbH' }, remittance_information: ['Kartenzahlung'],
  }]);
  const linked = await connectViaFake('giro', A, 'private');
  const { jobId } = startSync(get(), A, { accountId: linked.bankAccountId, provider });
  const done = await waitForSync(jobId);
  assert.equal(done?.status, 'done');
  const res = await call('GET', `/bank/sync/${jobId}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.accounts[0].status, 'done', JSON.stringify(res.body.data.accounts[0]));
  assert.deepEqual(res.body.data.notices, [LEBENSMITTEL]);
  assert.equal((await call('GET', `/bank/sync/${jobId}`, undefined, B)).status, 404, 'nur der Starter liest die Zusammenfassung');
  assert.deepEqual(await noticeOf(B, 'food'), [], 'B hat mit dem eigenen Stand keine Überschreitung');
});

test('FA-021: wer das Budget öffnet, sieht den Hinweis beim Monatsplan und bei den persönlichen Grenzen', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ owner: A, amount: 380 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  await call('PUT', '/limits/personal/food', { amount: 20 });
  importSpend(bankAccountId, 30, 'REWE Markt GmbH');
  const data = await notices(A);
  assert.equal(data.month, MONTH);
  assert.deepEqual(data.limits.map((/** @type {any} */ n) => [n.kind, n.category, n.spent, n.limit]).sort(), [
    ['household', 'food', 410, 400],
    ['personal', 'food', 30, 20],
  ]);
});

test('FA-021: eine Überschreitung nur durch private Umsätze von A bringt B keinen Hinweis zu Lebensmittel', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 100 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  importSpend(bankAccountId, 150, 'REWE Markt GmbH');
  assert.equal((await noticeOf(A, 'food')).length, 1);
  assert.deepEqual((await notices(B)).limits, []);
});

test('FA-021: ausgeblendet im laufenden Monat erscheint der Hinweis nicht mehr; im Folgemonat beginnt die Prüfung neu, alte Zeilen gehen beim Schreiben', async () => {
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ amount: 410 });
  manual({ amount: 450, date: `${NEXT}-02` });
  const res = await call('POST', '/limits/notices/dismiss', { kind: 'household', category: 'food' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.data, { kind: 'household', category: 'food', month: MONTH });
  assert.deepEqual(await noticeOf(A, 'food'), [], 'im laufenden Monat nicht mehr');
  assert.deepEqual(await noticeOf(A, 'food'), [], 'auch beim erneuten Öffnen');
  assert.equal((await call('POST', '/limits/notices/dismiss', { kind: 'household', category: 'food' })).status, 200, 'zweimal ist harmlos');

  const nextNow = new Date(`${NEXT}-15T12:00:00Z`);
  const inNext = noticesFor(get(), A, { now: nextNow });
  assert.equal(inNext.month, NEXT);
  assert.deepEqual(inNext.limits.map((/** @type {any} */ n) => [n.category, n.spent]), [['food', 450]], 'im Folgemonat wieder da');

  // Eine ältere Zeile (Vormonat einer anderen Person) und die des laufenden Monats gehen beim nächsten Schreiben im Folgemonat.
  database.prepare("INSERT INTO budget_limit_dismissals (user_id, kind, category, month) VALUES (?, 'household', 'housing', ?)").run(B, PREVIOUS);
  dismissNotice(get(), B, { kind: 'household', category: 'transport' }, { now: nextNow });
  const rows = database.prepare('SELECT user_id, category, month FROM budget_limit_dismissals ORDER BY month').all();
  assert.deepEqual(rows.map((/** @type {any} */ r) => ({ ...r })), [{ user_id: B, category: 'transport', month: NEXT }]);
});

test('FA-021: hat A einen Hinweis zu einer Haushaltsgrenze ausgeblendet, sieht B ihn weiter; die persönliche Grenze bleibt davon unberührt', async () => {
  setBudgetMode('personal');
  await call('PUT', '/plans/food', { amount: 400 });
  manual({ owner: B, amount: 420 });
  const { bankAccountId } = linkAccount({ ownerId: A, visibility: 'private' });
  await call('PUT', '/limits/personal/food', { amount: 5 });
  importSpend(bankAccountId, 10, 'REWE Markt GmbH');
  assert.equal((await call('POST', '/limits/notices/dismiss', { kind: 'household', category: 'food' })).status, 200);
  assert.deepEqual(await noticeOf(A, 'food'), []);
  assert.equal((await noticeOf(A, 'food', 'personal')).length, 1, 'nur die Art "Haushalt" ist ausgeblendet');
  assert.deepEqual(await noticeOf(B, 'food'), [{ ...LEBENSMITTEL, spent: 420, over_by: 20 }], 'B sieht den Hinweis mit dem eigenen Stand');
  const personal = await call('GET', '/limits/personal');
  assert.equal(personal.body.data.limits[0].dismissed, false);
  assert.equal((await call('POST', '/limits/notices/dismiss', { kind: 'personal', category: 'food' })).status, 200);
  assert.deepEqual(await noticeOf(A, 'food', 'personal'), []);
  assert.equal((await call('GET', '/limits/personal')).body.data.limits[0].dismissed, true);
});

test('FA-021: Ausblenden prüft Art und Kategorie, Fehler am Feld', async () => {
  /** @type {Array<[Record<string, unknown>, string, string]>} */
  const cases = [
    [{ kind: 'consent', category: 'food' }, 'budget_notice_kind_invalid', 'kind'],
    [{ kind: 'household', category: 'gibt-es-nicht' }, 'budget_notice_category_invalid', 'category'],
    [{ kind: 'household', category: '' }, 'budget_notice_category_invalid', 'category'],
  ];
  for (const [body, reason, field] of cases) {
    const res = await call('POST', '/limits/notices/dismiss', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.reason, reason);
    assert.equal(res.body.params.field, field);
  }
  assert.equal((await call('POST', '/limits/notices/dismiss', { kind: 'household' })).status, 400, 'ohne Kategorie lehnt das Schema ab');
  assert.equal(database.prepare('SELECT COUNT(*) AS n FROM budget_limit_dismissals').get().n, 0);
});

test('FA-021: Hinweise lesen und ausblenden reicht mit Leserecht, persönliche Grenzen verlangen Schreibrecht', () => {
  assert.deepEqual(sessionModuleAccessRequirement('/budget/limits/notices', 'GET'), { moduleKey: 'budget', access: 'read' });
  assert.deepEqual(sessionModuleAccessRequirement('/budget/limits/notices/dismiss', 'POST'), { moduleKey: 'budget', access: 'read' });
  assert.deepEqual(sessionModuleAccessRequirement('/budget/limits/personal/food', 'PUT'), { moduleKey: 'budget', access: 'write' });
  assert.deepEqual(sessionModuleAccessRequirement('/budget/limits/personal/food', 'DELETE'), { moduleKey: 'budget', access: 'write' });
  assert.equal(tokenAllows(['budget:read'], 'budget', 'read'), true);
  assert.equal(tokenAllows([], 'budget', sessionModuleAccessRequirement('/budget/limits/notices/dismiss', 'POST').access), false, 'ohne Budget-Zugriff bleibt es zu');
});

// ---------------------------------------------------------------------------
// FA-022: Ablauf der Freigabe
// ---------------------------------------------------------------------------

test('FA-022: Freigabe bis 20.03.2027, am 15.03.2027 → Hinweis "Freigabe für Girokonto läuft am 20.03.2027 ab"; B sieht ihn nicht', () => {
  const linked = linkAccount({ ownerId: A, visibility: 'shared', validUntil: '2027-03-20' });
  database.prepare("UPDATE budget_bank_accounts SET bank_name = 'Girokonto' WHERE id = ?").run(linked.bankAccountId);
  const on = (/** @type {string} */ iso, /** @type {number} */ who = A) => consentNotices(get(), who, { now: new Date(iso) });
  assert.deepEqual(on('2027-03-15T10:00:00Z'), [{
    kind: 'consent', connection_id: linked.connectionId, institution: 'Sparkasse Test', state: 'expiring',
    valid_until_date: '2027-03-20', accounts: [{ id: linked.bankAccountId, name: 'Girokonto' }],
  }]);
  assert.equal(on('2027-03-13T10:00:00Z').length, 1, 'ab sieben Tagen vor dem letzten Tag');
  assert.deepEqual(on('2027-03-12T10:00:00Z'), [], 'acht Tage vorher noch nicht');
  assert.equal(on('2027-03-21T10:00:00Z')[0].state, 'expired');
  assert.deepEqual(on('2027-03-15T10:00:00Z', B), [], 'nur die eigenen Freigaben');
});

test('FA-022: GET /limits/notices nennt die bald ablaufende eigene Freigabe, eine lange gültige nicht', async () => {
  const soon = new Date(Date.now() + 3 * 86_400_000).toISOString();
  const expiring = linkAccount({ ownerId: A, visibility: 'shared', validUntil: soon });
  linkAccount({ ownerId: A, visibility: 'shared', validUntil: new Date(Date.now() + 90 * 86_400_000).toISOString() });
  const data = await notices(A);
  assert.deepEqual(data.consents.map((/** @type {any} */ c) => [c.connection_id, c.state]), [[expiring.connectionId, 'expiring']]);
  assert.equal(data.consents[0].accounts[0].name, database.prepare('SELECT name FROM budget_accounts WHERE id = ?').get(expiring.budgetAccountId).name);
  assert.deepEqual((await notices(B)).consents, []);
});
