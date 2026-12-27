/**
 * Modul: Bank-Integration - Browser-Suite (TE-012, AF-1 bis AF-9, NFA-001, NFA-002)
 * Zweck: Fährt die neun Abläufe der Bank-Integration in echtem Chromium durch: die echte
 *        Budget-Seite und die Einstellungsseite der Bankverbindung, dahinter der echte
 *        Budget-Router auf einer In-Memory-Datenbank und die Attrappe des Vermittlungsdienstes
 *        (test/fake-enablebanking.js). Die Bankseite der Attrappe schickt den Browser sofort mit
 *        `code` zurück; der Test folgt dieser Weiterleitung wirklich (AF-2, AF-7).
 *        Danach prüft die Suite die neuen Ansichten und Dialoge:
 *          - axe-core, WCAG 2.2 Stufe AA (A, AA, 2.1, 2.2), im hellen und im dunklen Modus;
 *          - Breite 320 px ohne waagerechtes Scrollen;
 *          - Tastaturbedienung der Dialoge (Fokus bleibt im Dialog, Escape schließt,
 *            der Fokus kehrt zum Auslöser zurück).
 * Ausführen: npm run test:bank-browser (hängt an check:bank und test:document-guards)
 *
 * AUFBAU OHNE ANMELDUNG: wie test-budget-refusals-browser.js. Die Identität setzt eine
 *        Middleware (Administrator, Browsersitzung); Server und Attrappe laufen auf freien
 *        Ports, `BASE_URL` zeigt auf den Server, damit die Rücksprungadresse stimmt.
 *        Alle Abläufe teilen einen Zustand und laufen in der Reihenfolge der Datei.
 */

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-expect-error express ships no type declarations here (TS7016)
import express from 'express';
import puppeteer from 'puppeteer';
import { launchBrowser } from '../scripts/lib/chrome-executable.js';
import { serveTs, LIT_IMPORT_MAP } from './serve-public.js';
import { startFakeEnableBanking } from './fake-enablebanking.js';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret';
process.env.DB_PATH = ':memory:';
process.env.BANK_SECRETS_KEY = randomBytes(32).toString('hex');

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const AXE_SOURCE = readFileSync(fileURLToPath(new URL('../node_modules/axe-core/axe.min.js', import.meta.url)), 'utf8');
const STYLES = [...readFileSync(`${PUBLIC}/index.html`, 'utf8').matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);

const fake = await startFakeEnableBanking();
process.env.ENABLEBANKING_API_URL = fake.url;

const dbmod = await import('../server/db.js');
const { default: budgetRouter } = await import('../server/routes/budget.js');
const { createErrorHandler } = await import('../server/middleware/error-handler.js');
const { todayKey } = await import('../server/utils/timezone.js');
const db = dbmod.get();
db.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('budget_mode', 'personal')").run();
const ADMIN = Number(db.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES ('anna','Anna','x','admin')").run().lastInsertRowid);
const TODAY = todayKey(db);

/** @type {import('node:http').Server} */
let server;
let baseUrl = '';
/** @type {import('puppeteer').Browser} */
let browser;
/** @type {import('puppeteer').Page} */
let page;
/** Fehler der Seite seit dem Start; jeder Ablauf prüft, dass es keine gibt. @type {string[]} */
const pageErrors = [];

before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', (/** @type {any} */ req, /** @type {any} */ _res, /** @type {any} */ next) => {
    req.authUserId = ADMIN; req.authRole = 'admin'; req.authMethod = 'session';
    req.sessionID = 'sid-anna'; req.session = { userId: ADMIN, role: 'admin' };
    next();
  });
  app.get('/api/v1/preferences', (/** @type {any} */ _req, /** @type {any} */ res) => res.json({ data: { currency: 'EUR', budget_mode: 'personal' } }));
  app.get('/api/v1/family/members', (/** @type {any} */ _req, /** @type {any} */ res) => res.json({ data: [{ id: ADMIN, display_name: 'Anna' }] }));
  app.get('/api/v1/auth/users', (/** @type {any} */ _req, /** @type {any} */ res) => res.json({ data: [{ id: ADMIN, display_name: 'Anna', username: 'anna' }] }));
  app.use('/api/v1/budget', budgetRouter, createErrorHandler({ warn: () => {}, error: () => {} }));
  app.use('/api/v1', (/** @type {any} */ _req, /** @type {any} */ res) => res.json({ data: [] }));

  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${LIT_IMPORT_MAP}${STYLES.map((href) => `<link rel="stylesheet" href="${href}">`).join('')}`;
  // Die Budget-Seite unter ihrer echten Adresse: der Rücksprung der Bank landet hier.
  app.get('/budget', (/** @type {any} */ _req, /** @type {any} */ res) => res.type('html').send(`<!doctype html>
<html lang="de"><head><title>Budget</title>${head}</head>
<body><main id="c"></main><script type="module">
  import { initI18n } from '/i18n.js';
  import { setPermissions } from '/permissions.ts';
  import '/components/datepicker/index.ts';
  await initI18n();
  setPermissions({ admin: true, modules: { budget: 'write' }, widgets: {}, capabilities: {} });
  const { render } = await import('/pages/budget/index.ts');
  window.__toasts = [];
  window.yuvomi = { ...(window.yuvomi ?? {}), showToast: (message, kind) => window.__toasts.push({ message, kind }) };
  await render(document.getElementById('c'), { user: { id: ${ADMIN}, role: 'admin' } });
  window.__ready = true;
</script></body></html>`));
  app.get('/__settings-bank.html', (/** @type {any} */ _req, /** @type {any} */ res) => res.type('html').send(`<!doctype html>
<html lang="de"><head><title>Einstellungen</title>${head}</head>
<body><main id="c"></main><script type="module">
  import { initI18n } from '/i18n.js';
  await initI18n();
  window.__toasts = [];
  window.yuvomi = { ...(window.yuvomi ?? {}), showToast: (message, kind) => window.__toasts.push({ message, kind }) };
  const { render } = await import('/settings/pages/admin-bank.ts');
  await render(document.getElementById('c'), { user: { id: ${ADMIN}, role: 'admin' } });
  window.__ready = true;
</script></body></html>`));
  app.get('/utils/toast-show.ts', (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => (req.query.echt === undefined
    ? res.type('text/javascript').send(`export * from '/utils/toast-show.ts?echt';
export const showToast = (...args) => window.yuvomi?.showToast?.(...args);`)
    : next()));
  app.use(serveTs(PUBLIC));
  app.use(express.static(PUBLIC));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.on('listening', resolve));
  baseUrl = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
  process.env.BASE_URL = baseUrl;
  fake.setRedirectUrls([`${baseUrl}/api/v1/budget/bank/callback`]);
  browser = await launchBrowser(puppeteer, { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  page = await browser.newPage();
  await page.setViewport({ width: 1100, height: 900 });
  page.on('pageerror', (e) => pageErrors.push(String(/** @type {Error} */ (e).message)));
}, { timeout: 120_000 });

after(async () => {
  await browser?.close();
  await new Promise((resolve) => { if (server) server.close(() => resolve(undefined)); else resolve(undefined); });
  await fake.close();
}, { timeout: 30_000 });

// --------------------------------------------------------
// Helfer
// --------------------------------------------------------

const TIMEOUT = { timeout: 20_000 };

/** Der Dialog, der gerade offen ist. */
const DIALOG = '.modal-panel';


/** Alle Befunde der Prüfungen der neuen Ansichten; am Ende der Suite muss die Liste leer sein. @type {string[]} */
const AUDIT_FINDINGS = [];

/** Die Regeln für „WCAG 2.2 Stufe AA“: A und AA der Fassungen 2.0, 2.1 und 2.2. */
const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Prüft die Ansicht, die gerade offen ist (NFA-001, NFA-002):
 *   - axe-core, WCAG 2.2 A und AA, im hellen und im dunklen Modus (`data-theme`);
 *   - bei 320 px Breite darf die Seite nicht waagerecht scrollen.
 * Befunde sammelt `AUDIT_FINDINGS`; der Test „Prüfung der Ansichten“ am Ende der Datei bewertet sie.
 * @param {string} name
 */
async function audit(name) {
  await page.mouse.move(0, 0); // kein Zeiger über einer Zeile: der Zeiger-Hintergrund ist kein Zustand der Ansicht
  if (!(await page.evaluate(() => typeof /** @type {any} */ (window).axe === 'object'))) await page.evaluate(AXE_SOURCE);
  // Farbübergänge und Einblendungen messen axe-core mitten im Verlauf; die Prüfung wartet sie nicht ab.
  await page.evaluate(() => {
    if (document.getElementById('audit-still')) return;
    const style = document.createElement('style');
    style.id = 'audit-still';
    style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
    document.head.append(style);
  });
  for (const theme of /** @type {const} */ (['light', 'dark'])) {
    await page.evaluate((mode) => { document.documentElement.setAttribute('data-theme', mode); }, theme);
    await page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined))); }));
    // Auch Einblendungen, die das Skript mit der Web-Animations-API startet, laufen vor der Messung zu Ende.
    await page.evaluate(() => { for (const animation of document.getAnimations()) animation.finish(); });
    const found = await page.evaluate(async (/** @type {string[]} */ tags) => {
      const run = await /** @type {any} */ (window).axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
      return run.violations.map((/** @type {any} */ v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((/** @type {any} */ n) => n.target.join(' ')).join(' | ')}`);
    }, WCAG_TAGS);
    for (const finding of found) AUDIT_FINDINGS.push(`${name} [${theme}]: ${finding}`);
  }
  await page.evaluate(() => { document.documentElement.setAttribute('data-theme', 'light'); });
  const wide = await page.viewport();
  await page.setViewport({ width: 320, height: 700 });
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    const tooWide = [...document.querySelectorAll('.modal-panel, main, main *')]
      .filter((el) => el.getClientRects().length > 0 && el.getBoundingClientRect().right > root.clientWidth + 1 && getComputedStyle(el).position !== 'fixed')
      .slice(0, 3).map((el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}.${String(el.className).split(' ')[0]}`);
    return { scroll: root.scrollWidth, client: root.clientWidth, tooWide };
  });
  const dialogWide = await page.evaluate(() => [...document.querySelectorAll('.modal-panel')].some((el) => el.scrollWidth > el.clientWidth + 1));
  if (dialogWide) AUDIT_FINDINGS.push(`${name} [320px]: der Dialog scrollt waagerecht`);
  if (overflow.client > 320) AUDIT_FINDINGS.push(`${name} [320px]: die Breite wurde nicht erreicht (${overflow.client})`);
  if (overflow.scroll > overflow.client) AUDIT_FINDINGS.push(`${name} [320px]: waagerechtes Scrollen (${overflow.scroll} > ${overflow.client}); zu breit: ${overflow.tooWide.join(', ')}`);
  await page.setViewport(wide ?? { width: 1100, height: 900 });
}


/** Liegt der Fokus im obersten Dialog? */
const focusInDialog = () => page.evaluate(() => {
  const top = [...document.querySelectorAll('.modal-panel')].at(-1);
  return !!top && top.contains(document.activeElement) && document.activeElement !== document.body;
});

/**
 * Liegt der Fokus nicht hinter dem Dialog? Der Dialog liegt in der Top-Layer, der Hintergrund ist inert:
 * nach dem letzten Bedienelement geht Tab an die Oberfläche des Browsers (der Fokus liegt dann auf dem
 * Dokument selbst) und danach wieder an den Anfang des Dialogs. Auf der Seite dahinter darf er nie landen.
 */
const focusNotBehind = () => page.evaluate(() => {
  const top = [...document.querySelectorAll('.modal-panel')].at(-1);
  return !!top && (top.contains(document.activeElement) || document.activeElement === document.body);
});

/**
 * Tastaturbedienung eines offenen Dialogs (NFA-002): der Fokus liegt im Dialog und verlässt ihn weder
 * mit Tab noch mit Umschalt+Tab; Escape schließt ihn, und der Fokus kehrt zum Auslöser zurück.
 * @param {string} name
 * @param {string | null} opener Selektor des Auslösers, zu dem der Fokus zurückkehrt
 */
async function keyboardCheck(name, opener) {
  assert.ok(await focusInDialog(), `${name}: der Fokus liegt beim Öffnen im Dialog`);
  for (const [direction, key] of /** @type {const} */ ([['vorwärts', null], ['rückwärts', 'Shift']])) {
    if (key) await page.keyboard.down(key);
    for (let i = 0; i < 14; i++) {
      await page.keyboard.press('Tab');
      assert.ok(await focusNotBehind(), `${name}: Tab ${direction} verlässt den Dialog nicht (Schritt ${i + 1}: ${await page.evaluate(() => { const a = document.activeElement; return `${a?.tagName}#${a?.id}.${a?.className}`; })})`);
    }
    if (key) await page.keyboard.up(key);
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-panel'), TIMEOUT);
  if (opener) {
    await page.waitForFunction((sel) => document.activeElement === document.querySelector(sel), TIMEOUT, opener)
      .catch(() => { throw new Error(`${name}: der Fokus kehrt nach Escape nicht zu ${opener} zurück`); });
  }
}


/**
 * Der Dialog zum Auslöser `opener`, dreimal geöffnet: mit Skript (Tastaturprüfung ohne Rückkehr des Fokus),
 * mit der Tastatur (Enter auf dem fokussierten Auslöser; der Fokus kehrt nach Escape dorthin zurück) und
 * zuletzt wieder per Skript, damit der Ablauf mit offenem Dialog weitergeht.
 * @param {string} name @param {string} opener @param {string} ready Selektor, an dem der Dialog bereit ist
 */
async function checkDialogKeyboard(name, opener, ready) {
  await keyboardCheck(name, null);
  await page.focus(opener);
  await page.keyboard.press('Enter');
  await page.waitForSelector(ready, TIMEOUT);
  await keyboardCheck(`${name} (mit der Tastatur geöffnet)`, opener);
  await press(opener);
  await page.waitForSelector(ready, TIMEOUT);
}

/** Der Satz der Oberfläche zu einem Schlüssel, so wie die Seite ihn sieht. */
const sentence = (/** @type {string} */ key, /** @type {Record<string, unknown>} */ values = {}) => page.evaluate(
  async (k, v) => { const url = '/i18n.js'; return (await import(url)).t(k, v); }, key, values,
);

/** Öffnet die Budget-Seite und wartet, bis sie steht. @param {string} [query] */
async function openBudget(query = '?tab=accounts') {
  await page.goto(`${baseUrl}/budget${query}`);
  await page.waitForFunction(() => /** @type {any} */ (window).__ready === true, TIMEOUT);
}

/** Klickt per Skript, unabhängig von Überdeckung durch die Kopfleiste. */
const press = (/** @type {string} */ selector) => page.$eval(selector, (el) => /** @type {HTMLElement} */ (el).click());

const textOf = (/** @type {string} */ selector) => page.$eval(selector, (el) => el.textContent ?? '');

/** Ruft die Budget-API aus der Seite heraus auf. */
const api = (/** @type {string} */ method, /** @type {string} */ path, /** @type {unknown} */ body = undefined) => page.evaluate(async (m, p, b) => {
  const res = await fetch(`/api/v1/budget${p}`, {
    method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined,
  });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}, method, path, body);

/** Seit dem Start gesammelte Seitenfehler müssen leer sein. */
function noPageErrors() {
  assert.deepEqual(pageErrors, [], 'keine Fehler in der Seite');
}

// --------------------------------------------------------
// Ausgangslage
// --------------------------------------------------------

/** Ein Umsatz der Attrappe, gebucht heute. @param {string} ref @param {string} name @param {string} amount @param {string[]} [text] */
const fakeTxn = (ref, name, amount, text = []) => ({
  entry_reference: ref, status: 'BOOK', credit_debit_indicator: 'DBIT',
  transaction_amount: { amount, currency: 'EUR' }, booking_date: TODAY, value_date: TODAY,
  creditor: { name }, remittance_information: text,
});

const GIRO_TXNS = [
  fakeTxn('B-1', 'REWE Markt GmbH', '42.17', ['REWE SAGT DANKE']),
  fakeTxn('B-2', 'Streamingdienst', '9.99', ['Abo']),
  fakeTxn('B-3', 'Bäckerei Schmidt', '3.40', ['Brötchen']),
];
fake.setTransactions('giro', GIRO_TXNS);

/** Ein vorhandenes Konto mit einer von Hand erfassten Buchung, die der Abgleich finden soll. */
const HAUSHALT = Number(db.prepare("INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by) VALUES ('Haushaltskasse', 'checking', 0, 'EUR', ?)").run(ADMIN).lastInsertRowid);
db.prepare(`INSERT INTO budget_entries (title, amount, category, subcategory, date, account_id, created_by, owner_id, visibility)
  VALUES ('Streaming Abo', -9.99, 'leisure', '', ?, ?, ?, ?, 'shared')`).run(TODAY, HAUSHALT, ADMIN, ADMIN);

/** Wartet, bis der Abruf-Dialog „fertig“ sagt. */
async function waitSyncDone() {
  const done = await sentence('budget.bank.syncDone');
  await page.waitForFunction((text) => document.querySelector('#bank-sync-status')?.textContent?.trim() === text, TIMEOUT, done);
}

/** Setzt den Wert eines Textfeldes wie eine Eingabe. */
async function fill(/** @type {string} */ selector, /** @type {string} */ value) {
  await page.$eval(selector, (el) => { /** @type {HTMLInputElement} */ (el).value = ''; });
  await page.type(selector, value);
}

/** Öffnet das Leseblatt der Buchung, deren Titel `needle` enthält. */
async function openEntry(/** @type {string} */ needle) {
  await page.waitForSelector('.budget-entry__title', TIMEOUT);
  const title = await page.evaluateHandle((n) => [...document.querySelectorAll('.budget-entry__title')].find((el) => (el.textContent ?? '').includes(n)), needle);
  await /** @type {import('puppeteer').ElementHandle} */ (title.asElement()).click();
  await page.waitForSelector('#budget-read-edit', TIMEOUT);
}

/** Schließt den obersten Dialog mit Escape und wartet, bis er weg ist. */
async function closeDialog() {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.modal-panel'), TIMEOUT);
}

// --------------------------------------------------------
// AF-1: Haushalt einrichten
// --------------------------------------------------------

test('AF-1: der Administrator trägt die Zugangsdaten ein, danach steht nur „hinterlegt“', async () => {
  await page.goto(`${baseUrl}/__settings-bank.html`);
  await page.waitForFunction(() => /** @type {any} */ (window).__ready === true, TIMEOUT);
  await audit('Einstellungen: Zugangsdaten eintragen');
  await page.type('#bank-application-id', fake.credentials.applicationId);
  await page.$eval('#bank-private-key', (el, v) => { /** @type {HTMLTextAreaElement} */ (el).value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, fake.credentials.privateKeyPem);
  await page.$eval('#bank-form', (form) => /** @type {HTMLFormElement} */ (form).requestSubmit());
  await page.waitForFunction(() => !document.querySelector('#bank-form'), TIMEOUT);
  await audit('Einstellungen: Zugang hinterlegt');
  const dom = await page.evaluate(() => document.body.innerHTML);
  assert.ok(!dom.includes('BEGIN PRIVATE KEY'), 'der Schlüssel steht nicht im DOM');
  const status = await api('GET', '/bank/access');
  assert.equal(status.body.data.configured, true);
  assert.equal(status.body.data.redirect_uri, `${baseUrl}/api/v1/budget/bank/callback`);
  assert.ok(fake.requestsTo('application').length >= 1, 'die Zugangsdaten wurden beim Dienst geprüft');
  noPageErrors();
});

// --------------------------------------------------------
// AF-2: Konto verbinden, mit Weiterleitung und sofortigem Rücksprung
// --------------------------------------------------------

test('AF-2: Bank wählen, zur Bank und sofort zurück, Konten wählen, Zusammenfassung', async () => {
  /** @type {Array<{ status: number, location: string }>} */
  const callbacks = [];
  page.on('response', (res) => { if (res.url().includes('/bank/callback')) callbacks.push({ status: res.status(), location: String(res.headers().location) }); });
  await openBudget('?tab=accounts');
  await press('#budget-bank-connect');
  await page.waitForSelector('#bank-institutions input[name="bank-institution"]', TIMEOUT);
  await audit('Verbinden: Bank wählen');
  await checkDialogKeyboard('Dialog Bankkonto verbinden', '#budget-bank-connect', '#bank-institutions input[name="bank-institution"]');
  await page.$eval('#bank-institutions input[value="Sparkasse KölnBonn"]', (el) => /** @type {HTMLElement} */ (el).click());
  // Weiterleitung zur Bankseite der Attrappe, die sofort mit code zurückleitet.
  const back = page.waitForNavigation({ waitUntil: 'load', timeout: 20_000 });
  await press('#bank-connect-primary');
  await back;
  await page.waitForFunction(() => /** @type {any} */ (window).__ready === true, TIMEOUT);
  assert.equal(callbacks.length, 1, 'der Rücksprung traf genau einmal den Server');
  assert.equal(callbacks[0].status, 303);
  assert.match(callbacks[0].location, /^\/budget\?tab=accounts&bank_flow=/);
  assert.equal(fake.requestsTo('auth').length, 1);
  await page.waitForSelector('[data-take]', TIMEOUT);
  await audit('Verbinden: Konten wählen');
  const refs = await page.$$eval('[data-take]', (els) => els.map((el) => /** @type {HTMLElement} */ (el).dataset.take));
  assert.equal(refs.length, 2, 'zwei wählbare Konten, drei nicht wählbare');
  assert.equal(await page.$$eval('[data-blocked]', (els) => els.length), 3);
  // Girokonto: auf das vorhandene Konto, privat. Gemeinschaftskonto: nicht übernehmen.
  const names = await page.$$eval('fieldset.budget-bank__account > legend', (els) => els.map((el) => (el.textContent ?? '').trim()));
  const giro = refs[names.findIndex((n) => n.startsWith('Girokonto'))];
  const joint = refs[names.findIndex((n) => n.startsWith('Gemeinschaftskonto'))];
  await page.$eval(`[data-take="${joint}"]`, (el) => /** @type {HTMLElement} */ (el).click());
  await page.select(`[data-target="${giro}"]`, String(HAUSHALT));
  await page.$eval(`[data-visibility="${giro}"][value="private"]`, (el) => /** @type {HTMLElement} */ (el).click());
  await press('#bank-connect-primary');
  // Die Erstübernahme läuft im Abruf-Dialog; er endet mit der Zusammenfassung.
  await waitSyncDone();
  const summary = await textOf('#bank-sync-view');
  await audit('Abruf: Zusammenfassung der Erstübernahme');
  assert.match(summary, /Haushaltskasse/);
  const merchants = db.prepare("SELECT merchant FROM budget_entries WHERE origin = 'bank' ORDER BY merchant").all().map((/** @type {any} */ r) => r.merchant);
  assert.deepEqual(merchants.filter((/** @type {string} */ m) => m === 'REWE Markt GmbH' || m === 'Bäckerei Schmidt'), ['Bäckerei Schmidt', 'REWE Markt GmbH'], 'zwei neue Buchungen aus dem Abruf');
  noPageErrors();
});

// --------------------------------------------------------
// AF-3: neue Umsätze abrufen
// --------------------------------------------------------

test('AF-3: „Umsätze abrufen“ übernimmt nur Neues und zeigt Ergebnis und Zeitpunkt', async () => {
  await press('#bank-sync-close');
  await page.waitForFunction(() => !document.querySelector('#bank-sync-view'), TIMEOUT);
  await page.waitForSelector('[data-bank-connection]', TIMEOUT);
  const before = db.prepare("SELECT COUNT(*) AS n FROM budget_entries WHERE origin = 'bank'").get().n;
  fake.setTransactions('giro', [...GIRO_TXNS, fakeTxn('B-4', 'REWE Markt GmbH', '18.30', ['REWE SAGT DANKE'])]);
  await press('#budget-bank-sync');
  await waitSyncDone();
  const view = await textOf('#bank-sync-view');
  assert.match(view, /Haushaltskasse/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_entries WHERE origin = 'bank'").get().n, before + 1, 'nur der neue Umsatz kam dazu');
  assert.ok(await page.$('#bank-sync-view .budget-bank__hint'), 'der Zeitpunkt des Abrufs steht da');
  await audit('Abruf: Ergebnis');
  await checkDialogKeyboard('Dialog Umsätze abrufen', '#budget-bank-sync', '#bank-sync-view');
  await waitSyncDone();
  await press('#bank-sync-close');
  await page.waitForFunction(() => !document.querySelector('#bank-sync-view'), TIMEOUT);
  noPageErrors();
});

// --------------------------------------------------------
// AF-4: Regeln
// --------------------------------------------------------

test('AF-4: Regel aus einer Buchung anlegen, sofort zuordnen, Reihenfolge der Regelverwaltung', async () => {
  await openBudget('?tab=overview');
  await openEntry('REWE');
  await press('#budget-read-rule');
  await page.waitForSelector('#bank-rule-form', TIMEOUT);
  // Händler ist vorbelegt; die Person kürzt den Suchbegriff und wählt die Kategorie.
  await fill('#bank-rule-term', 'REWE');
  await page.select('#bank-rule-category', 'food');
  await audit('Regeln: Formular aus einer Buchung');
  await press('#bank-rule-save');
  await page.waitForSelector('#bank-rule-offer', TIMEOUT);
  const offer = await textOf('#bank-rule-offer');
  await audit('Regeln: gespeichert, Angebot');
  assert.match(offer, /2/, 'beide REWE-Buchungen passen');
  await press('[data-rule-apply]');
  await page.waitForFunction(() => !document.querySelector('[data-rule-apply]'), TIMEOUT);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM budget_entries WHERE origin = 'bank' AND category = 'food'").get().n, 2);

  // Zweite Regel über die Regelverwaltung, dann die Reihenfolge mit der Tastatur ändern (Schritt 5).
  await closeDialog();
  await openBudget('?tab=accounts');
  await press('#budget-bank-menu');
  await press('[data-action="bank-rules"]');
  await page.waitForSelector('#bank-rules-list', TIMEOUT);
  await press('[data-rule-add]');
  await page.waitForSelector('#bank-rule-form', TIMEOUT);
  await fill('#bank-rule-term', 'Streaming');
  await page.select('#bank-rule-category', 'leisure');
  await press('#bank-rule-save');
  await page.waitForSelector('#bank-rule-offer', TIMEOUT);
  await press('[data-rule-later]');
  await page.waitForSelector('#bank-rules-list [data-rule-id]', TIMEOUT);
  await audit('Regeln: Regelverwaltung');
  const order = () => page.$$eval('#bank-rules-list [data-rule-id]', (els) => els.map((el) => el.textContent?.includes('Streaming') ? 'streaming' : 'rewe'));
  assert.deepEqual(await order(), ['rewe', 'streaming']);
  await page.focus('#bank-rules-list [data-rule-id]:nth-child(2) [data-reorder-handle]');
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => document.querySelector('#bank-rules-list [data-rule-id]')?.textContent?.includes('Streaming'), TIMEOUT);
  assert.deepEqual(await order(), ['streaming', 'rewe'], 'die Reihenfolge gilt nach der Eingabe an der Tastatur');
  const stored = (await api('GET', '/bank/rules')).body.data.map((/** @type {any} */ r) => r.term);
  assert.deepEqual(stored, ['Streaming', 'REWE']);
  await keyboardCheck('Dialog Regelverwaltung', null);
  noPageErrors();
});

// --------------------------------------------------------
// AF-5: Überblick
// --------------------------------------------------------

test('AF-5: Statistik nach Händler mit Summe und Anzahl, die Buchungen dahinter', async () => {
  await openBudget('?tab=reports');
  await page.waitForSelector('[data-stats-by="merchant"]', TIMEOUT);
  await press('[data-stats-by="merchant"]');
  await page.waitForSelector('[data-merchant-row]', TIMEOUT);
  await audit('Statistik: nach Händler');
  const rows = await page.$$eval('[data-merchant-row]', (els) => els.map((el) => ({ merchant: /** @type {HTMLElement} */ (el).dataset.merchantRow, text: el.textContent ?? '' })));
  assert.deepEqual(rows.map((r) => r.merchant), ['REWE Markt GmbH', 'Streamingdienst', 'Bäckerei Schmidt'], 'nach Summe absteigend');
  assert.match(rows[0].text, /60[.,]47/, 'Summe der beiden REWE-Buchungen');
  assert.match(rows[0].text, /2/, 'Anzahl der Buchungen');
  // Die Buchungen hinter dem Händler.
  await press('[data-stats-merchant="REWE Markt GmbH"]');
  await page.waitForSelector(`${DIALOG} .budget-entry, ${DIALOG} .list-row`, TIMEOUT);
  assert.equal(await page.$$eval(`${DIALOG} .list-row`, (els) => els.length), 2);
  await audit('Statistik: Buchungen eines Händlers');
  await closeDialog();
  // Zurück zur Kategorie: die Ansicht „nach Kategorie“ zeigt die Zuordnung der Regel.
  await press('[data-stats-by="category"]');
  await page.waitForSelector('[data-stats-category]', TIMEOUT);
  assert.match(await textOf('#budget-stats-cat'), /60[.,]47/, 'Lebensmittel trägt die zugeordneten REWE-Buchungen');
  noPageErrors();
});

// --------------------------------------------------------
// AF-6: Grenzen und Hinweise
// --------------------------------------------------------

test('AF-6: Haushaltsgrenze im Plan, Hinweis nach Überschreitung, persönliche Grenze', async () => {
  // Die Haushaltsgrenze liegt knapp über dem Stand (60,47 €); ein weiterer Umsatz überschreitet sie.
  assert.equal((await api('PUT', '/plans/food', { amount: 70 })).status, 200);
  await openBudget('?tab=accounts');
  assert.equal(await page.$('[data-notice-kind="household"]'), null, 'vor dem Abruf kein Hinweis');
  fake.setTransactions('giro', [...GIRO_TXNS, fakeTxn('B-4', 'REWE Markt GmbH', '18.30', ['REWE SAGT DANKE']), fakeTxn('B-5', 'REWE Markt GmbH', '12.00', ['REWE SAGT DANKE'])]);
  await press('#budget-bank-sync');
  await waitSyncDone();
  await page.waitForSelector(`${DIALOG} [data-notice-kind="household"][data-notice-category="food"]`, TIMEOUT);
  const notice = await textOf(`${DIALOG} [data-notice-kind="household"]`);
  assert.match(notice, /72[.,]47/, 'Stand');
  assert.match(notice, /2[.,]47/, 'um wie viel überschritten');
  await audit('Abruf: Hinweis auf Überschreitung');
  await press('#bank-sync-close');
  await page.waitForFunction(() => !document.querySelector('#bank-sync-view'), TIMEOUT);

  // Im Plan steht derselbe Hinweis; „Ausblenden“ nimmt ihn für den Monat weg.
  await openBudget('?tab=plan');
  await audit('Plan: Hinweis zur Haushaltsgrenze');
  await page.waitForSelector('[data-notice-kind="household"]', TIMEOUT);
  await press('[data-notice-dismiss="household"]');
  await page.waitForFunction(() => !document.querySelector('[data-notice-kind="household"]'), TIMEOUT);

  // Persönliche Grenze für das private Konto: nur die Person selbst sieht sie.
  await page.waitForSelector('[data-bank-action="limit-add"]', TIMEOUT);
  await press('[data-bank-action="limit-add"]');
  await page.waitForSelector('#limit-amount', TIMEOUT);
  await checkDialogKeyboard('Dialog persönliche Grenze', '[data-bank-action="limit-add"]', '#limit-amount');
  await page.select('#limit-category', 'food');
  await fill('#limit-amount', '30');
  await audit('Plan: persönliche Grenze setzen');
  await press('#limit-save');
  await page.waitForSelector('[data-notice-kind="personal"][data-notice-category="food"]', TIMEOUT);
  assert.match(await textOf('[data-notice-kind="personal"]'), /72[.,]47/);
  await audit('Plan: persönliche Grenze mit Hinweis');
  const stored = (await api('GET', '/limits/personal')).body.data;
  assert.equal(stored.limits[0].category, 'food');
  noPageErrors();
});

// --------------------------------------------------------
// AF-7: Freigabe erneuern
// --------------------------------------------------------

test('AF-7: abgelaufene Freigabe erneuern, Verbindung und Buchungen bleiben', async () => {
  const entriesBefore = db.prepare('SELECT COUNT(*) AS n FROM budget_entries').get().n;
  const [oldSession] = fake.sessionIds();
  fake.expireSession(oldSession);
  await openBudget('?tab=accounts');
  await press('#budget-bank-sync');
  const failed = await sentence('budget.bank.syncDoneWithErrors');
  await page.waitForFunction((text) => document.querySelector('#bank-sync-status')?.textContent?.trim() === text, TIMEOUT, failed);
  await press('#bank-sync-close');
  await page.waitForFunction(() => !document.querySelector('#bank-sync-view'), TIMEOUT);
  await page.waitForSelector('[data-bank-connection] [data-bank-action="renew"]', TIMEOUT);
  await audit('Konten: abgelaufene Freigabe mit „Freigabe erneuern“');
  assert.match(await textOf('[data-bank-account][data-bank-state]'), /./);
  assert.notEqual(await page.$eval('[data-bank-account]', (el) => /** @type {HTMLElement} */ (el).dataset.bankState), 'active');

  // Wie beim Verbinden: zur Bank und sofort zurück, dann bestätigt die Person die Konten.
  const back = page.waitForNavigation({ waitUntil: 'load', timeout: 20_000 });
  await press('[data-bank-connection] [data-bank-action="renew"]');
  await back;
  await page.waitForFunction(() => /** @type {any} */ (window).__ready === true, TIMEOUT);
  await page.waitForSelector('#bank-renew-accounts', TIMEOUT);
  assert.match(await textOf('#bank-renew-accounts'), /3000/);
  await audit('Erneuern: Konten vor dem Bestätigen');
  await press('#bank-connect-primary');
  await page.waitForSelector('[data-renewed]', TIMEOUT);
  assert.match(await textOf('[data-renewed-accounts]'), /3000/);
  await audit('Erneuern: erneuert');
  await press('#bank-connect-cancel');
  await page.waitForFunction(() => !document.querySelector(`.modal-panel #bank-connect-view`), TIMEOUT);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budget_entries').get().n, entriesBefore, 'alle Buchungen bleiben');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budget_bank_connections').get().n, 1, 'dieselbe Verbindung');
  assert.notEqual(fake.sessionIds().at(-1), oldSession, 'neue Sitzung beim Dienst');
  await openBudget('?tab=accounts');
  await page.waitForSelector('[data-bank-account][data-bank-state="active"]', TIMEOUT);
  await audit('Konten: verbundenes Konto');
  assert.equal(await page.$('[data-bank-connection] [data-bank-action="renew"]'), null);
  noPageErrors();
});

// --------------------------------------------------------
// AF-9: Abgleich aufheben
// --------------------------------------------------------

test('AF-9: abgeglichene Buchung ist gekennzeichnet, „Abgleich aufheben“ gibt den alten Zustand zurück', async () => {
  await openBudget('?tab=overview');
  await page.waitForSelector('[data-bank-mark="matched"]', TIMEOUT);
  assert.equal(await page.$$eval('[data-bank-mark="matched"]', (els) => els.length), 1, 'eine abgeglichene Buchung');
  await audit('Buchungsliste: Kennzeichen „abgeglichen“');
  await openEntry('Streaming');
  await press('#budget-read-unmatch');
  await page.waitForSelector('#confirm-modal-ok', TIMEOUT);
  await audit('Abgleich aufheben: Rückfrage');
  await keyboardCheck('Rückfrage Abgleich aufheben', null);
  if (!(await page.$('#budget-read-unmatch'))) await openEntry('Streaming');
  await press('#budget-read-unmatch');
  await page.waitForSelector('#confirm-modal-ok', TIMEOUT);
  const total = db.prepare('SELECT COUNT(*) AS n FROM budget_entries').get().n;
  await press('#confirm-modal-ok');
  await page.waitForFunction(() => !document.querySelector('[data-bank-mark="matched"]'), TIMEOUT);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budget_entries').get().n, total + 1, 'der Bankumsatz ist jetzt eine eigene Buchung');
  const manual = db.prepare("SELECT origin, category, amount FROM budget_entries WHERE title = 'Streaming Abo'").get();
  assert.deepEqual({ ...manual }, { origin: 'manual', category: 'leisure', amount: -9.99 }, 'die vorhandene Buchung hat ihren Zustand zurück');
  noPageErrors();
});

// --------------------------------------------------------
// AF-8: Verbindung trennen
// --------------------------------------------------------

test('AF-8: Trennen fragt nach, widerruft die Freigabe und lässt Konto und Buchungen stehen', async () => {
  const entries = db.prepare('SELECT COUNT(*) AS n FROM budget_entries').get().n;
  await openBudget('?tab=accounts');
  await page.waitForSelector('[data-bank-action="disconnect"]', TIMEOUT);
  await press('[data-bank-action="disconnect"]');
  await page.waitForSelector('#confirm-modal-ok', TIMEOUT);
  const detail = await textOf(DIALOG);
  await audit('Trennen: Rückfrage');
  await keyboardCheck('Rückfrage Verbindung trennen', null);
  await page.focus('[data-bank-action="disconnect"]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('#confirm-modal-ok', TIMEOUT);
  await keyboardCheck('Rückfrage Verbindung trennen (mit der Tastatur geöffnet)', '[data-bank-action="disconnect"]');
  assert.ok(await page.$('[data-bank-connection]'), 'Abbrechen trennt nichts');
  await press('[data-bank-action="disconnect"]');
  await page.waitForSelector('#confirm-modal-ok', TIMEOUT);
  assert.match(detail, new RegExp(await sentence('budget.bank.disconnectKeeps').then((x) => x.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))));
  await press('#confirm-modal-ok');
  await page.waitForFunction(() => !document.querySelector('[data-bank-connection]'), TIMEOUT);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budget_entries').get().n, entries, 'alle Buchungen bleiben');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM budget_bank_connections').get().n, 0, 'Verbindungsdaten entfernt');
  assert.ok(fake.isRevoked(String(fake.sessionIds().at(-1))), 'Freigabe beim Dienst widerrufen');
  await page.waitForSelector('[data-bank-badge="disconnected"]', TIMEOUT);
  await audit('Konten: Verbindung getrennt');
  assert.ok(db.prepare("SELECT 1 FROM budget_accounts WHERE name = 'Haushaltskasse'").get(), 'das Budget-Konto bleibt');
  noPageErrors();
});

// --------------------------------------------------------
// Auswertung der Prüfungen (NFA-001, NFA-002)
// --------------------------------------------------------

test('Barrierefreiheit: WCAG 2.2 AA in hell und dunkel, 320 px ohne waagerechtes Scrollen', () => {
  assert.deepEqual(AUDIT_FINDINGS, []);
});
