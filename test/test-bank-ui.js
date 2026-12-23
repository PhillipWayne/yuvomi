/**
 * Modul: Bank-Integration - Suite ui (B14)
 * Zweck: Prüft die Bankverbindung in den Haushaltseinstellungen (FA-001) und die Bestätigung vor dem
 *        Umstellen auf gemeinsames Budget (FA-006, OP-09): Sichtbarkeit nur für Administratoren,
 *        Sätze zu den Fehlern des Servers, Bestätigung nur bei privaten verbundenen Konten mit deren
 *        Anzahl, Texte unter settings.bank.* in allen 27 Sprachen und keine Zugangsdaten im Speicher
 *        der Seite nach dem Speichern.
 *        Dazu im Budget (FA-002, FA-003, FA-004, FA-006, FA-009, FA-025, NFA-002, NFA-005, NFA-010):
 *        „Bankkonto verbinden“ nur mit Zugang und Schreibrecht, „Umsätze abrufen“ nur für den
 *        Eigentümer, die drei Schritte mit Vorbelegung, Rücksprung über bank_flow und bank_flow_error,
 *        nicht wählbare Konten mit Grund, „privat“ im gemeinsamen Modus deaktiviert mit Begründung,
 *        Abbrechen löscht den Vorgang, Abfrage des Abrufs jede Sekunde mit Live-Region, jede reason
 *        des Abrufs übersetzt mit nächstem Schritt, Texte unter budget.bank.* in allen 27 Sprachen.
 *        Dazu die Verbindungsübersicht im Tab Konten (FA-004, FA-005, FA-022, FA-023, FA-024): Felder je
 *        Konto, Aktionen nach Zustand (getrennt: weder Abruf noch Erneuern, abgelaufen: Erneuern statt
 *        Abruf), Sichtbarkeit nur bei getrennten Budgets, Trennen mit Rückfrage zu den übrigen Konten,
 *        andere Betrachter nur mit Kennzeichen und letztem Abruf, Erneuern mit wieder freigegebenen Konten.
 * Ausführen: npm run test:bank-ui
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

// Die Budget-Seite liest beim Laden ein paar Browser-Globale (wie test:account-currency-ui).
const gl = /** @type {any} */ (globalThis);
gl.HTMLElement ??= class HTMLElement {};
gl.customElements ??= { define() {}, get() { return undefined; } };
gl.window ??= { matchMedia: () => ({ matches: false }), addEventListener() {}, yuvomi: {} };
gl.document ??= {
  getElementById: () => null,
  createElement: () => Object.assign(new gl.HTMLElement(), {
    style: {}, setAttribute() {}, appendChild() {}, addEventListener() {},
    classList: { add() {}, remove() {}, toggle() {} },
  }),
  addEventListener() {},
  documentElement: { lang: 'de' },
};
gl.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };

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

// ---------------------------------------------------------------------------
// Budget: Bankkonto verbinden und Umsätze abrufen (B14)
// ---------------------------------------------------------------------------

const { markupOf, mountedMarkup } = await import('./lit-markup.js');
const { budgetDoor } = await import('./budget-door.js');
const { setPermissions, clearPermissions } = await import('../public/permissions.ts');
const connect = await import('../public/pages/budget/dialogs/bank-connect.ts');
const sync = await import('../public/pages/budget/dialogs/bank-sync.ts');
const views = await import('../public/pages/budget/views/bank-accounts.ts');
const { budgetHooks } = await import('../public/pages/budget/state.ts');

const de = JSON.parse(read('../public/locales/de.json'));
const deBank = de.budget.bank;
/** Der deutsche Satz zu einem Schlüssel budget.bank.*, so wie die Seite ihn zeigt. */
const dict = Object.fromEntries(Object.entries(deBank).map(([key, value]) => [`budget.bank.${key}`, value]));

/** @param {Record<string, unknown>} patch @param {() => any} fn */
function withBudgetState(patch, fn) {
  const before = { ...budgetDoor.state };
  Object.assign(budgetDoor.state, { currency: 'EUR', accounts: [], bankStatus: null, ...patch });
  try { return fn(); } finally { Object.assign(budgetDoor.state, before); }
}

const OWN_LINKED = { id: 1, name: 'Giro', type: 'checking', current_balance: 10, archived: 0, bank: { linked: true, last_sync_at: null, is_owner: true, disconnected: false } };
const FOREIGN_LINKED = { ...OWN_LINKED, id: 2, bank: { ...OWN_LINKED.bank, is_owner: false } };
const AVAILABLE = { available: true, budget_mode: 'personal', can_connect: true, private_allowed: true };

/** Die Konten-Seite als Markup, mit Rechten (`write` oder `read` im Budget). */
function accountsPage(/** @type {Record<string, unknown>} */ patch, access = 'write') {
  setPermissions({ modules: { budget: access } });
  try { return withBudgetState(patch, () => budgetDoor.renderAccountsPage()); } finally { clearPermissions(); }
}

test.afterEach(() => {
  delete g.__openModal;
  delete g.__tDict;
  delete g.__reportFieldError;
});

test('„Bankkonto verbinden“ nur mit Zugang des Haushalts und Schreibrecht (FA-002)', () => {
  assert.equal(connect.bankConnectOffered(AVAILABLE, false), true);
  assert.equal(connect.bankConnectOffered({ ...AVAILABLE, available: false }, false), false, 'ohne Zugang');
  assert.equal(connect.bankConnectOffered(AVAILABLE, true), false, 'nur lesend');
  assert.equal(connect.bankConnectOffered(null, false), false, 'ohne Antwort des Servers');
  assert.equal(connect.bankConnectOffered({ ...AVAILABLE, can_connect: false }, false), false);

  const page = (/** @type {any} */ status, access = 'write', accounts = /** @type {any[]} */ ([{ ...OWN_LINKED, id: 3, bank: undefined }])) => accountsPage({ bankStatus: status, accounts }, access);
  assert.match(page(AVAILABLE), /id="budget-bank-connect"/, 'mit Zugang und Schreibrecht');
  assert.doesNotMatch(page({ ...AVAILABLE, available: false }), /budget-bank-connect|bank-connect/, 'ohne Zugang erscheint nichts');
  assert.doesNotMatch(page(AVAILABLE, 'read'), /budget-bank-connect|bank-connect/, 'ohne Schreibrecht erscheint nichts');
  assert.doesNotMatch(page(null), /budget-bank-/, 'solange der Stand fehlt, nichts');
  assert.doesNotMatch(page(AVAILABLE, 'read', [OWN_LINKED]), /budget-bank-sync/, 'auch kein Abruf ohne Schreibrecht');
});

test('„Umsätze abrufen“ nur für den Eigentümer verbundener Konten; Verbinden steht dann im Mehr-Menü (FA-009, D5)', () => {
  assert.equal(connect.bankSyncOffered(AVAILABLE, false, [OWN_LINKED]), true);
  assert.equal(connect.bankSyncOffered(AVAILABLE, false, [FOREIGN_LINKED]), false, 'fremdes Konto: kein Abruf');
  assert.equal(connect.bankSyncOffered(AVAILABLE, false, [{ ...OWN_LINKED, archived: 1 }]), false);
  assert.equal(connect.bankSyncOffered(AVAILABLE, false, [{ ...OWN_LINKED, bank: undefined }]), false);
  assert.equal(connect.bankSyncOffered({ available: false }, false, [OWN_LINKED]), false);

  const markup = accountsPage({ bankStatus: AVAILABLE, accounts: [OWN_LINKED] });
  assert.match(markup, /id="budget-bank-sync"/);
  assert.match(markup, /data-action="bank-connect"/, 'Verbinden als Eintrag im Menü');
  assert.doesNotMatch(markup, /id="budget-bank-connect"/, 'nur EINE beschriftete Abschnittsaktion');
  const labelled = markup.match(/class="btn btn--secondary btn--sm"/g) ?? [];
  assert.equal(labelled.length, 1);
  assert.doesNotMatch(accountsPage({ bankStatus: AVAILABLE, accounts: [FOREIGN_LINKED] }), /budget-bank-sync/);
});

test('die Liste der Sparkassen lässt sich ohne Akzente und Groß-/Kleinschreibung durchsuchen', () => {
  const list = [{ name: 'Sparkasse KölnBonn' }, { name: 'Stadtsparkasse München' }, { name: 'Sparkasse Hannover' }];
  assert.deepEqual(connect.filterInstitutions(list, '').map((i) => i.name), list.map((i) => i.name));
  assert.deepEqual(connect.filterInstitutions(list, 'koln').map((i) => i.name), ['Sparkasse KölnBonn']);
  assert.deepEqual(connect.filterInstitutions(list, '  MÜNCHEN stadt ').map((i) => i.name), ['Stadtsparkasse München']);
  assert.deepEqual(connect.filterInstitutions(list, 'Berlin'), []);
});

test('Schritt 1: Suche mit Beschriftung, Auswahl als Radiogruppe, Hinweis auf die Anmeldung bei der Sparkasse (NFA-005, NFA-010)', () => {
  g.__tDict = dict;
  const view = markupOf(connect.connectViewMarkup(/** @type {any} */ ({
    step: 'bank', loading: false, error: null, institutions: [{ name: 'Sparkasse KölnBonn' }, { name: 'Sparkasse Aachen' }],
    query: '', picked: 'Sparkasse Aachen', flow: null, choices: [], busy: false,
  })));
  assert.match(view, /Schritt 1 von 3/);
  assert.match(view, /<label class="page-search" for="bank-search">\s*<span class="page-search__label sr-only">Sparkasse suchen<\/span>/, 'die Suche aus renderPageSearch, mit Beschriftung');
  assert.match(view, /type="search" id="bank-search"/);
  assert.equal((view.match(/type="radio" name="bank-institution"/g) ?? []).length, 2);
  assert.match(view, /<legend class="form-label">Sparkassen<\/legend>/);
  assert.match(view, /nie in Yuvomi/);
  assert.doesNotMatch(view, /type="password"|PIN|TAN/, 'kein Feld für Bankdaten');

  const empty = markupOf(connect.connectViewMarkup(/** @type {any} */ ({
    step: 'bank', loading: false, error: 'Fehlersatz', institutions: [], query: 'xyz', picked: '', flow: null, choices: [], busy: false,
  })));
  assert.match(empty, /class="form-error" role="alert">Fehlersatz/);
  assert.match(empty, /Keine Sparkasse gefunden/);
});

/** Ein Vorgang nach dem Rücksprung (GET /bank/flows/:id). */
const FLOW = {
  flow_id: 'a'.repeat(64), kind: 'connect', institution: 'Sparkasse KölnBonn', private_allowed: false,
  accounts: [
    { ref: '0', name: 'Girokonto', iban_last4: '3000', currency: 'EUR', selectable: true },
    { ref: '1', name: 'Tagesgeld', iban_last4: '5030', currency: 'EUR', selectable: false, reason: 'bank_account_not_current' },
    { ref: '2', name: 'Dollarkonto', iban_last4: '6199', currency: 'USD', selectable: false, reason: 'bank_account_currency' },
    { ref: '3', name: 'Kreditkarte', iban_last4: null, currency: 'EUR', selectable: false, reason: 'bank_account_no_iban' },
    { ref: '4', name: '', iban_last4: '0001', currency: 'EUR', selectable: true },
  ],
  budget_accounts: [{ id: 7, name: 'Haushaltskonto', type: 'checking' }],
};

test('Schritt 3: Name und letzte vier Stellen, nicht wählbare Konten mit Grund, Vorbelegung neu und geteilt (FA-002, FA-003, NFA-005)', () => {
  g.__tDict = dict;
  const choices = connect.initialChoices(/** @type {any} */ (FLOW));
  assert.deepEqual(choices, [
    { ref: '0', take: true, target: 'new', newName: 'Girokonto', visibility: 'shared' },
    { ref: '4', take: true, target: 'new', newName: 'Girokonto', visibility: 'shared' },
  ], 'jedes wählbare Konto, als neues Konto mit seinem Namen, geteilt');
  const view = markupOf(connect.connectViewMarkup(/** @type {any} */ ({
    step: 'accounts', loading: false, error: null, institutions: null, query: '', picked: '', flow: FLOW, choices, busy: false,
  })));
  assert.match(view, /Schritt 3 von 3/);
  assert.match(view, /<legend>\{\{name\}\} \(endet auf \{\{last4\}\}\)<\/legend>/);
  assert.doesNotMatch(view, /DE\d{2}/, 'keine volle IBAN');
  assert.match(view, /data-blocked="1"[\s\S]*Nicht wählbar: Yuvomi übernimmt nur Girokonten\./);
  assert.match(view, /data-blocked="2"[\s\S]*nur Konten in Euro/);
  assert.match(view, /<strong>Kreditkarte<\/strong>[\s\S]*Das Konto hat keine IBAN/);
  assert.equal((view.match(/data-take=/g) ?? []).length, 2, 'nur wählbare Konten haben einen Haken');
  assert.match(view, /<option value="new" selected>Neues Konto anlegen<\/option>/);
  delete g.__tDict;
  assert.equal(connect.accountLabel(FLOW.accounts[0]), 'budget.bank.accountWithIban{"name":"Girokonto","last4":"3000"}');
  assert.equal(connect.accountLabel(FLOW.accounts[4]), 'budget.bank.accountWithIban{"name":"budget.bank.unnamedAccount","last4":"0001"}');
  assert.equal(connect.accountLabel(FLOW.accounts[3]), 'Kreditkarte', 'ohne IBAN nur der Name');
  assert.match(view, /<option value="7">Haushaltskonto<\/option>/);
  assert.match(view, /<label class="form-label" for="bank-name-0">Name des neuen Kontos<\/label>/);
});

test('„privat“ ist im gemeinsamen Modus deaktiviert und nennt den Grund; bei getrennten Budgets wählbar (FA-006)', () => {
  g.__tDict = dict;
  const shared = markupOf(connect.connectViewMarkup(/** @type {any} */ ({
    step: 'accounts', loading: false, error: null, flow: FLOW, choices: connect.initialChoices(/** @type {any} */ (FLOW)), busy: false,
  })));
  assert.match(shared, /value="private"[^>]*disabled [^>]*aria-describedby="bank-vis-hint-0"/);
  assert.match(shared, /id="bank-vis-hint-0">Privat setzt getrennte Budgets voraus/);
  assert.match(shared, /value="shared"[^>]*checked>/);

  const personalFlow = { ...FLOW, private_allowed: true };
  const personal = markupOf(connect.connectViewMarkup(/** @type {any} */ ({
    step: 'accounts', loading: false, error: null, flow: personalFlow, choices: connect.initialChoices(/** @type {any} */ (personalFlow)), busy: false,
  })));
  assert.doesNotMatch(personal, /value="private"[^>]*disabled/);
  assert.doesNotMatch(personal, /bank-vis-hint/);
});

test('der Rumpf für „Konten übernehmen“: nur gewählte Konten, privat nur bei getrennten Budgets', () => {
  /** @type {any[]} */
  const choices = [
    { ref: '0', take: true, target: 'new', newName: '  Giro  ', visibility: 'private' },
    { ref: '4', take: true, target: 7, newName: 'x', visibility: 'shared' },
    { ref: '5', take: false, target: 'new', newName: 'Spar', visibility: 'shared' },
  ];
  assert.deepEqual(connect.completeBody(choices, false), { accounts: [
    { ref: '0', target: { new_name: 'Giro' }, visibility: 'shared' },
    { ref: '4', target: { budget_account_id: 7 }, visibility: 'shared' },
  ] });
  assert.equal(connect.completeBody(choices, true).accounts[0].visibility, 'private');
});

test('Prüfung vor dem Senden: mindestens ein Konto, ein Name, jedes vorhandene Ziel nur einmal', () => {
  g.__tDict = dict;
  assert.deepEqual(connect.choiceProblems([{ ref: '0', take: false, target: 'new', newName: 'a', visibility: 'shared' }]),
    [{ ref: '0', field: 'take', message: 'Wähle mindestens ein Konto aus.' }]);
  assert.deepEqual(connect.choiceProblems([{ ref: '0', take: true, target: 'new', newName: '  ', visibility: 'shared' }]).map((p) => p.field), ['name']);
  assert.deepEqual(connect.choiceProblems([
    { ref: '0', take: true, target: 7, newName: '', visibility: 'shared' },
    { ref: '4', take: true, target: 7, newName: '', visibility: 'shared' },
  ]).map((p) => [p.ref, p.field]), [['4', 'target']]);
  assert.deepEqual(connect.choiceProblems([{ ref: '0', take: true, target: 'new', newName: 'Giro', visibility: 'shared' }]), []);
});

test('Rücksprung: bank_flow öffnet Schritt 3, bank_flow_error Schritt 1 mit Grund; nur gültige Werte', () => {
  const id = 'f'.repeat(64);
  assert.deepEqual(connect.bankReturn(`?tab=accounts&bank_flow=${id}`), { flowId: id, error: null });
  assert.deepEqual(connect.bankReturn('?tab=accounts&bank_flow_error=bank_authorization_cancelled'), { flowId: null, error: 'bank_authorization_cancelled' });
  assert.deepEqual(connect.bankReturn('?tab=accounts&bank_flow=xyz'), { flowId: null, error: null }, 'keine fremde Kennung');
  assert.deepEqual(connect.bankReturn('?bank_flow_error=<script>'), { flowId: null, error: 'bank_callback_invalid' });
  assert.deepEqual(connect.bankReturn('?tab=accounts'), { flowId: null, error: null });
  assert.equal(connect.searchWithoutBankReturn(`?tab=accounts&bank_flow=${id}`), '?tab=accounts');
  assert.equal(connect.searchWithoutBankReturn('?bank_flow_error=bank_flow_expired'), '');

  /** @type {string[]} */
  const calls = [];
  g.__apiStub = { get: async (/** @type {string} */ path) => { calls.push(path); return { data: path.includes('/flows/') ? FLOW : [] }; } };
  /** @type {any[]} */
  const opened = [];
  g.__openModal = (/** @type {any} */ o) => { opened.push(o); };
  assert.equal(connect.resumeBankFlow('?tab=accounts', false), false, 'ohne Rücksprung kein Dialog');
  assert.equal(connect.resumeBankFlow(`?tab=accounts&bank_flow=${id}`, true), false, 'nur lesend kein Dialog');
  assert.equal(opened.length, 0);
  assert.equal(connect.resumeBankFlow(`?tab=accounts&bank_flow=${id}`, false), true);
  assert.equal(connect.resumeBankFlow('?tab=accounts&bank_flow_error=bank_authorization_cancelled', false), true);
  assert.equal(opened.length, 2);
  assert.deepEqual(calls, [`/budget/bank/flows/${id}`, '/budget/bank/institutions'], 'Schritt 3 lädt den Vorgang, Schritt 1 die Liste');
});

test('Abbrechen löscht einen offenen Vorgang beim Server; ohne Vorgang wird nichts gelöscht (FA-002)', async () => {
  const id = 'b'.repeat(64);
  /** @type {string[]} */
  const deleted = [];
  g.__apiStub = {
    get: async () => ({ data: FLOW }),
    delete: async (/** @type {string} */ path) => { deleted.push(path); return { data: { cancelled: true } }; },
  };
  /** @type {any} */
  let options = null;
  g.__openModal = (/** @type {any} */ o) => { options = o; };
  connect.openBankConnect({ flowId: id });
  await options.onClose();
  assert.deepEqual(deleted, [`/budget/bank/flows/${id}`]);
  await options.onClose();
  assert.equal(deleted.length, 1, 'ein zweites Schließen löscht nichts mehr');

  connect.openBankConnect();
  await options.onClose();
  assert.equal(deleted.length, 1, 'Schritt 1 hat noch keinen Vorgang');
});

test('die Weiterleitung zur Sparkasse geht nur auf http(s)', () => {
  assert.equal(connect.safeRedirect('https://tilisy.enablebanking.com/auth?x=1'), 'https://tilisy.enablebanking.com/auth?x=1');
  assert.equal(connect.safeRedirect('javascript:alert(1)'), null);
  assert.equal(connect.safeRedirect('data:text/html,x'), null);
  assert.equal(connect.safeRedirect(42), null);
});

/** Jeder Grund `bank_*`, den der Abrufdienst irgendwo nennt (Muster für alle Stellen, nicht eine Stelle). */
function serverSyncReasons() {
  const source = read('../server/services/bank/sync-jobs.ts');
  return [...new Set([...source.matchAll(/'(bank_[a-z_]+)'/g)].map((m) => m[1]))];
}

test('jede reason des Abrufs ist übersetzt und nennt Ursache und nächsten Schritt (FA-025)', () => {
  g.__tDict = dict;
  const reasons = serverSyncReasons();
  assert.ok(reasons.length >= 10);
  // Was der Dienst am Konto meldet, steht in SYNC_ERROR_KEYS; was den Start ablehnt, in SYNC_START_KEYS.
  for (const reason of reasons) {
    assert.ok(sync.SYNC_ERROR_KEYS.has(reason) || sync.SYNC_START_KEYS.has(reason), `${reason} hat keinen Satz`);
  }
  for (const reason of ['bank_consent_expired', 'bank_account_not_granted', 'bank_service_unreachable', 'bank_access_invalid',
    'bank_service_rate_limited', 'bank_institution_unavailable', 'bank_service_error', 'bank_account_missing',
    'bank_import_failed', 'bank_restore_in_progress']) {
    assert.ok(reasons.includes(reason), `${reason} kommt im Dienst nicht mehr vor`);
  }
  for (const reason of sync.SYNC_ERROR_KEYS.keys()) {
    const key = sync.SYNC_ERROR_KEYS.get(reason);
    assert.ok(key, `${reason} hat keinen Satz`);
    const sentence = sync.syncErrorText({ reason });
    assert.equal(sentence, dict[key], `${reason}: der Satz aus de.json`);
    assert.ok((sentence.match(/[.!?](\s|$)/g) ?? []).length >= 2, `${reason}: Ursache UND nächster Schritt: ${sentence}`);
  }
  assert.equal(sync.syncErrorText({ reason: 'bank_was_neues' }), dict['budget.bank.errorSyncFailed'], 'Unbekanntes fällt auf den allgemeinen Satz');
  assert.equal(sync.syncErrorText(null), dict['budget.bank.errorSyncFailed']);
  assert.equal(sync.SYNC_ERROR_KEYS.get('__proto__'), undefined);
});

test('Begrenzung des Dienstes: mit Retry-After nennt der Satz die Uhrzeit, sonst einige Minuten', () => {
  const now = Date.UTC(2026, 11, 23, 10, 0, 0);
  assert.equal(sync.retryAt('30', now)?.getTime(), now + 30_000);
  assert.equal(sync.retryAt('Wed, 23 Dec 2026 11:00:00 GMT', now)?.getTime(), Date.UTC(2026, 11, 23, 11, 0, 0));
  assert.equal(sync.retryAt('bald', now), null);
  assert.equal(sync.retryAt(undefined, now), null);
  g.__tDict = dict;
  assert.equal(sync.syncErrorText({ reason: 'bank_service_rate_limited', retryAfter: '30' }, now), dict['budget.bank.errorRateLimitedUntil']);
  delete g.__tDict;
  g.__formatTime = (/** @type {unknown} */ d) => (d instanceof Date ? d.toISOString().slice(11, 19) : String(d));
  try {
    const until = sync.syncErrorText({ reason: 'bank_service_rate_limited', retryAfter: '30' }, now);
    assert.match(until, /^budget\.bank\.errorRateLimitedUntil\{"time":"10:00:30[^"]*"\}$/, 'die Uhrzeit steht im Satz');
  } finally { delete g.__formatTime; }
  g.__tDict = dict;
  assert.equal(sync.syncErrorText({ reason: 'bank_service_rate_limited' }, now), dict['budget.bank.errorRateLimited']);
});

test('Absagen beim Start und beim Verbinden haben Sätze; jeder Grund des Freigabe-Ablaufs ist zugeordnet', () => {
  g.__tDict = dict;
  for (const reason of ['bank_no_accounts', 'bank_not_owner', 'bank_sync_not_found', 'bank_consent_expired', 'bank_account_not_granted']) {
    assert.ok(sync.SYNC_START_KEYS.has(reason), reason);
    assert.equal(sync.syncStartError({ status: 409, data: { reason } }), dict[/** @type {string} */ (sync.SYNC_START_KEYS.get(reason))]);
  }
  const flowSource = read('../server/services/bank/link-flow.ts');
  const thrown = new Set([...flowSource.matchAll(/new BankFlowError\(\d+, '(bank_[a-z_]+)'/g)].map((m) => m[1]));
  // Absagen des Erneuerns (T-012) und Eingaben, die nur ein Aufrufer der API trifft, fallen auf den allgemeinen Satz.
  const generic = new Set(['bank_flow_kind_invalid', 'bank_connection_invalid', 'bank_connection_not_found', 'bank_renew_no_accounts',
    'bank_account_ref_invalid', 'bank_account_not_selectable', 'bank_visibility_invalid']);
  for (const reason of thrown) {
    if (generic.has(reason)) continue;
    assert.ok(connect.FLOW_ERROR_KEYS.has(reason), `${reason} hat keinen Satz beim Verbinden`);
  }
  for (const reason of ['bank_authorization_cancelled', 'bank_flow_expired', 'bank_service_unreachable', 'bank_access_invalid', 'bank_session_required']) {
    assert.equal(connect.bankFlowError(reason), dict[/** @type {string} */ (connect.FLOW_ERROR_KEYS.get(reason))], reason);
  }
  assert.match(connect.bankFlowError('bank_authorization_cancelled'), /abgebrochen\. Es wurde nichts verbunden\./, 'Abbruch verständlich gemeldet');
  assert.equal(connect.bankFlowError('bank_unbekannt'), dict['budget.bank.errorConnectFailed']);
  assert.equal(connect.bankFlowError({ status: 429, data: { reason: 'bank_service_rate_limited', params: { retryAfter: '60' } } }),
    dict['budget.bank.errorRateLimitedUntil'], 'mit Retry-After der Satz mit Uhrzeit');
});

test('Fortschritt: die Live-Region nennt fertige Konten und das Ende; sie steht im Dialog als role="status"', () => {
  g.__tDict = dict;
  const running = /** @type {any} */ ({ job_id: 'j', status: 'running', finished_at: null, summary: { created: 0, matched: 0, unassigned: 0, failed: 0 },
    accounts: [{ account_id: 1, status: 'done' }, { account_id: 2, status: 'running' }, { account_id: 3, status: 'waiting' }] });
  assert.equal(sync.syncProgressText(running), dict['budget.bank.syncProgress']);
  delete g.__tDict;
  assert.equal(sync.syncProgressText(running), 'budget.bank.syncProgress{"done":1,"total":3}');
  g.__tDict = dict;
  assert.equal(sync.syncProgressText({ ...running, status: 'done' }), 'Abruf abgeschlossen.');
  assert.equal(sync.syncProgressText({ ...running, status: 'done', summary: { ...running.summary, failed: 1 } }), dict['budget.bank.syncDoneWithErrors']);
  assert.equal(sync.syncProgressText(null), dict['budget.bank.syncStarting']);

  g.__apiStub = { post: async () => new Promise(() => {}) };
  /** @type {any} */
  let options = null;
  g.__openModal = (/** @type {any} */ o) => { options = o; };
  sync.openBankSync();
  const markup = mountedMarkup(options);
  assert.match(markup, /<p class="budget-bank__step" role="status" aria-live="polite" aria-atomic="true" id="bank-sync-status"><\/p>/);
  assert.match(markup, /id="bank-sync-close">Schließen|id="bank-sync-close">common\.close/);
});

test('Abfrage jede Sekunde, bis der Auftrag fertig ist; Schließen beendet sie (FA-009)', async () => {
  assert.equal(sync.SYNC_POLL_MS, 1000);
  const states = ['running', 'running', 'done'];
  /** @type {string[]} */
  const paths = [];
  g.__apiStub = { get: async (/** @type {string} */ path) => { paths.push(path); return { data: { job_id: 'job-1', status: states.shift(), accounts: [], summary: {} } }; } };
  /** @type {number[]} */
  const waits = [];
  /** @type {string[]} */
  const seen = [];
  const job = await sync.pollSyncJob('job-1', {
    wait: async (/** @type {number} */ ms) => { waits.push(ms); },
    onUpdate: (/** @type {any} */ j) => { seen.push(j.status); },
  });
  assert.equal(job?.status, 'done');
  assert.deepEqual(paths, ['/budget/bank/sync/job-1', '/budget/bank/sync/job-1', '/budget/bank/sync/job-1']);
  assert.deepEqual(waits, [1000, 1000]);
  assert.deepEqual(seen, ['running', 'running', 'done']);

  const stop = new AbortController();
  g.__apiStub = { get: async () => ({ data: { status: 'running', accounts: [], summary: {} } }) };
  const stopped = await sync.pollSyncJob('job-2', { signal: stop.signal, wait: async () => { stop.abort(); } });
  assert.equal(stopped, null, 'nach dem Schließen keine weitere Abfrage');

  /** @type {Array<[string, unknown]>} */
  const posts = [];
  /** @type {string[]} */
  const gets = [];
  g.__apiStub = {
    post: async (/** @type {string} */ path, /** @type {unknown} */ body) => { posts.push([path, body]); return { data: { job_id: 'job-3' } }; },
    get: async (/** @type {string} */ path) => { gets.push(path); return { data: { job_id: 'job-3', status: 'done', accounts: [], summary: {} } }; },
  };
  g.__openModal = () => {};
  sync.openBankSync();
  await new Promise((resolve) => { setTimeout(resolve, 10); });
  assert.deepEqual(posts, [['/budget/bank/sync', {}]], '„Umsätze abrufen“ ruft alle eigenen Konten ab');
  assert.deepEqual(gets, ['/budget/bank/sync/job-3']);
});

test('Zusammenfassung: Zeitraum, neu, abgeglichen, nicht zugeordnet, Abweichung mit Angleichen, Fehler je Konto (FA-004, FA-008, FA-009, FA-025)', () => {
  const job = /** @type {any} */ ({
    job_id: 'j', status: 'done', finished_at: '2026-12-23T10:00:00Z', summary: { created: 4, matched: 1, unassigned: 3, failed: 1 },
    accounts: [
      { account_id: 11, name: 'Giro', status: 'done', created: 3, matched: 1, unassigned: 2, from: '2026-11-02', to: '2026-12-01', balance_gap: 50, error: null },
      { account_id: 12, name: 'Gemeinschaft', status: 'done', created: 1, matched: 0, unassigned: 1, from: '2026-11-05', to: '2026-11-05', balance_gap: -12.5, error: null },
      { account_id: 13, name: 'Alt', status: 'done', created: 0, matched: 0, unassigned: 0, from: null, to: null, balance_gap: 0, error: null },
      { account_id: 14, name: 'Weg', status: 'error', created: 0, matched: 0, unassigned: 0, from: null, to: null, balance_gap: null,
        error: { reason: 'bank_consent_expired' } },
    ],
  });
  const raw = markupOf(sync.syncViewMarkup(job, null));
  assert.match(raw, /<strong>Giro<\/strong><\/p><p>budget\.bank\.syncPeriod\{"period":.+?\}<\/p><p>budget\.bank\.syncCounts\{"created":3,"matched":1,"unassigned":2\}/);
  assert.match(raw, /budget\.bank\.balanceGapBelow\{"amount":"50,00[^"]*"\}/);
  assert.match(raw, /budget\.bank\.balanceGapAbove\{"amount":"12,50[^"]*"\}/);
  assert.match(raw, /budget\.bank\.syncTotal\{"created":4,"matched":1,"unassigned":3\}/);
  g.__tDict = dict;
  const view = markupOf(sync.syncViewMarkup(job, null));
  assert.match(view, /<strong>Giro<\/strong>[\s\S]*Zeitraum: [\s\S]*Neu: /);
  assert.match(view, /unter dem Saldo der Bank[\s\S]*data-align="11"[\s\S]*über dem Saldo der Bank[\s\S]*data-align="12"/);
  assert.doesNotMatch(view, /data-align="13"/, 'ohne Abweichung kein Angebot');
  assert.match(view, /<strong>Alt<\/strong>[\s\S]*keine neuen Umsätze/);
  assert.match(view, /<strong>Weg<\/strong><\/p><p class="form-error">Die Freigabe bei der Sparkasse ist abgelaufen/);
  assert.match(view, /Abgerufen: /);

  const aligned = markupOf(sync.syncViewMarkup(job, null, new Map([[11, 'done']])));
  assert.match(aligned, /tabindex="-1" data-aligned="11">Kontostand angeglichen/);
  assert.doesNotMatch(aligned, /data-align="11"/);

  const runningView = markupOf(sync.syncViewMarkup({ ...job, status: 'running', finished_at: null }, null));
  assert.match(runningView, /Du kannst den Dialog schließen/);
  assert.match(markupOf(sync.syncViewMarkup(null, 'Satz')), /class="form-error" role="alert">Satz/);
  assert.equal(sync.balanceGapOf(/** @type {any} */ ({ balance_gap: 0.004 })), null, 'unter einem Cent ist keine Abweichung');
});

test('budget.bank.* steht in allen 27 Sprachen mit denselben Schlüsseln und Platzhaltern', () => {
  const files = readdirSync(LOCALES).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 27);
  const keys = Object.keys(deBank).sort();
  assert.ok(keys.length >= 70);
  const placeholders = (/** @type {string} */ text) => (String(text).match(/\{\{\w+\}\}/g) ?? []).sort().join();
  const en = JSON.parse(read('../public/locales/en.json')).budget.bank;
  for (const file of files) {
    const section = JSON.parse(read(`../public/locales/${file}`)).budget.bank;
    assert.ok(section, `${file}: budget.bank fehlt`);
    assert.deepEqual(Object.keys(section).sort(), keys, `${file}: Schlüssel weichen ab`);
    for (const key of keys) {
      assert.ok(String(section[key]).trim(), `${file}: ${key} ist leer`);
      assert.equal(placeholders(section[key]), placeholders(deBank[key]), `${file}: ${key} Platzhalter`);
    }
    if (!['de.json', 'en.json'].includes(file)) {
      assert.notEqual(section.consentHint, en.consentHint, `${file}: consentHint ist nicht übersetzt`);
    }
  }
});

test('jeder Schlüssel budget.bank.*, den Verbinden und Abruf lesen, existiert', () => {
  for (const path of ['../public/pages/budget/dialogs/bank-connect.ts', '../public/pages/budget/dialogs/bank-sync.ts', '../public/pages/budget/views/accounts.ts', '../public/pages/budget/views/bank-accounts.ts']) {
    for (const match of read(path).matchAll(/budget\.bank\.(\w+)/g)) {
      assert.ok(match[1] in deBank, `${path}: budget.bank.${match[1]} fehlt in de.json`);
    }
  }
});

// --------------------------------------------------------
// Verbindungsübersicht im Tab Konten (FA-004, FA-005, FA-022, FA-023, FA-024)
// --------------------------------------------------------

/** @param {Record<string, unknown>} [over] */
const linkedAccount = (over = {}) => ({
  id: 11, name: 'Girokonto', iban_last4: '1234', budget_account_id: 1, budget_account_name: 'Giro', visibility: 'shared', state: 'active',
  last_sync_at: '2026-10-10T08:00:00Z', oldest_booking_date: '2026-01-05', imported_count: 42, bank_balance: 110, balance_difference: 0, ...over,
});
/** @param {Record<string, unknown>} [over] */
const connectionRow = (over = {}) => ({
  id: 7, institution: 'Sparkasse Köln', valid_until_date: '2026-12-31', state: 'active',
  accounts: [linkedAccount(), linkedAccount({ id: 12, name: 'Tagesgeld', iban_last4: '9876', budget_account_id: 2, budget_account_name: 'Spar' })], ...over,
});

/** Der Abschnitt der Verbindungen als Markup, mit Rechten. */
function connectionsPage(/** @type {Record<string, unknown>} */ patch, access = 'write') {
  setPermissions({ modules: { budget: access } });
  try {
    return withBudgetState({ bankStatus: AVAILABLE, bankConnections: [connectionRow()], bankConnectionsFailed: false, ...patch }, () => markupOf(views.renderBankConnections()));
  } finally { clearPermissions(); }
}

const NOT_OFFERED = { sync: false, renew: false, visibility: null, align: false, disconnect: false };

test('Aktionen nach Zustand: gültig ruft ab, abgelaufen erneuert statt abzurufen, getrennt bietet beides nicht', () => {
  const rules = { readOnly: false, privateAllowed: true };
  const actions = (/** @type {any} */ over, /** @type {any} */ r = rules) => views.bankAccountActions(/** @type {any} */ (linkedAccount(over)), r);
  assert.deepEqual([actions({}).sync, actions({}).renew], [true, false], 'aktiv: Abruf, kein Erneuern nötig');
  assert.deepEqual([actions({ state: 'expiring' }).sync, actions({ state: 'expiring' }).renew], [true, true], 'läuft bald ab: beides');
  for (const state of ['expired', 'revoked', 'not_granted']) {
    assert.deepEqual([actions({ state }).sync, actions({ state }).renew], [false, true], `${state}: Erneuern statt Abruf`);
  }
  assert.deepEqual(views.bankAccountActions(/** @type {any} */ ({ ...linkedAccount(), disconnected: true }), rules), NOT_OFFERED, 'getrennt');
  assert.deepEqual(views.bankAccountActions(/** @type {any} */ ({ ...linkedAccount({ state: 'expired' }), disconnected: true }), rules), NOT_OFFERED, 'getrennt und abgelaufen');
  assert.deepEqual(actions({}, { readOnly: true, privateAllowed: true }), NOT_OFFERED, 'nur lesend');
  assert.equal(actions({}).visibility, 'private');
  assert.equal(actions({ visibility: 'private' }).visibility, 'shared');
  assert.equal(actions({}, { readOnly: false, privateAllowed: false }).visibility, null, 'nur bei getrennten Budgets');
  assert.equal(actions({ balance_difference: 12.5 }).align, true);
  assert.equal(actions({ balance_difference: 0.004 }).align, false);
  assert.equal(actions({ balance_difference: null, bank_balance: null }).align, false, 'ohne Saldo der Bank nichts anzugleichen');
});

test('Übersicht: Sparkasse, Konto, gekürzte IBAN, Budget-Konto, Sichtbarkeit, Abruf, ältester Umsatz, Anzahl, Gültigkeit, Zustand', () => {
  // Ohne Wörterbuch zeigt t() Schlüssel und Werte: so sind die Felder prüfbar.
  const markup = connectionsPage({});
  assert.match(markup, /Sparkasse Köln/);
  assert.match(markup, /budget\.bank\.accountWithIban\{"name":"Girokonto","last4":"1234"\}/);
  assert.doesNotMatch(markup, /DE\d{2}/, 'keine volle IBAN');
  assert.match(markup, /budget\.bank\.budgetAccount\{"name":"Giro"\}/);
  assert.match(markup, /budget\.bank\.visibilityBadgeShared/);
  assert.match(markup, /budget\.bank\.lastFetch\{"date":"[^"]+"\}/);
  assert.match(markup, /budget\.bank\.oldestBooking\{"date":"[^"]+"\}/);
  assert.match(markup, /budget\.bank\.importedCount\{"count":42\}/);
  assert.match(markup, /budget\.bank\.validUntil\{"date":"[^"]+"\}/);
  assert.match(markup, /data-bank-state-badge>budget\.bank\.stateActive</);
  const one = (/** @type {string} */ state) => connectionsPage({ bankConnections: [connectionRow({ state, accounts: [linkedAccount({ state })] })] });
  assert.match(one('expiring'), />budget\.bank\.stateExpiring</);
  assert.match(one('expired'), />budget\.bank\.stateExpired</);
  assert.match(one('not_granted'), />budget\.bank\.stateNotGranted</);
  assert.match(connectionsPage({ bankConnections: [connectionRow({ accounts: [linkedAccount({ visibility: 'private' })] })] }), /budget\.bank\.visibilityBadgePrivate/);
  assert.match(connectionsPage({ bankConnections: [connectionRow({ accounts: [linkedAccount({ last_sync_at: null, imported_count: 0, oldest_booking_date: null })] })] }),
    /budget\.bank\.neverFetched[\s\S]*budget\.bank\.noImported/);
  g.__tDict = dict;
  assert.match(connectionsPage({}), /data-bank-state-badge>Aktiv</);
  assert.match(connectionsPage({ bankConnections: [connectionRow({ accounts: [linkedAccount({ state: 'not_granted' })] })] }), />Nicht freigegeben</);
});

test('Übersicht: abgelaufene Freigabe bietet Erneuern statt Abruf; aktive bietet Abruf; Trennen immer', () => {
  g.__tDict = dict;
  const expired = connectionsPage({ bankConnections: [connectionRow({ state: 'expired', accounts: [linkedAccount({ state: 'expired' })] })] });
  assert.doesNotMatch(expired, /data-bank-action="sync"/);
  assert.match(expired, /data-bank-action="renew" data-bank-id="7"/);
  assert.match(expired, /data-bank-action="disconnect"/);
  const active = connectionsPage({});
  assert.match(active, /data-bank-action="sync" data-bank-id="11"/);
  assert.doesNotMatch(active, /data-bank-action="renew"/);
  const gap = connectionsPage({ bankConnections: [connectionRow({ accounts: [linkedAccount({ balance_difference: 12.5 })] })] });
  assert.match(gap, /data-bank-action="align"/);
  assert.match(gap, /liegt \{\{amount\}\} unter dem Saldo der Bank/);
  assert.doesNotMatch(active, /data-bank-action="align"/);
});

test('Sichtbarkeit ändern nur bei getrennten Budgets; ohne Schreibrecht oder Zugang nichts (FA-005)', () => {
  assert.match(connectionsPage({}), /data-bank-action="visibility-private"/);
  const priv = connectionsPage({ bankConnections: [connectionRow({ accounts: [linkedAccount({ visibility: 'private' })] })] });
  assert.match(priv, /data-bank-action="visibility-shared"/);
  assert.doesNotMatch(connectionsPage({ bankStatus: { ...AVAILABLE, private_allowed: false } }), /data-bank-action="visibility/);
  assert.doesNotMatch(connectionsPage({}, 'read'), /data-bank-action|budget-bank-connection/);
  assert.doesNotMatch(connectionsPage({ bankStatus: { ...AVAILABLE, available: false } }), /budget-bank-connection/);
  assert.doesNotMatch(connectionsPage({ bankConnections: [] }), /budget-bank-connection/, 'ohne eigene Verbindung nichts');
  g.__tDict = dict;
  assert.match(connectionsPage({ bankConnections: null, bankConnectionsFailed: true }), /role="alert">Die Verbindungen konnten nicht geladen werden/);
});

test('andere Betrachter sehen in der Kontenliste nur Kennzeichen und letzten Abruf, keine Aktionen', () => {
  g.__tDict = dict;
  const foreign = { ...FOREIGN_LINKED, bank: { ...FOREIGN_LINKED.bank, last_sync_at: '2026-10-10T08:00:00Z' } };
  const page = accountsPage({ bankStatus: AVAILABLE, accounts: [foreign], bankConnections: [] });
  assert.match(page, /data-bank-badge="linked">Bank verbunden · Letzter Abruf:/);
  assert.doesNotMatch(page, /data-bank-action|budget-bank-sync/);
  const gone = accountsPage({ bankStatus: AVAILABLE, accounts: [{ ...OWN_LINKED, bank: { linked: false, last_sync_at: null, is_owner: false, disconnected: true } }], bankConnections: [] });
  assert.match(gone, /data-bank-badge="disconnected">Verbindung getrennt/);
  assert.doesNotMatch(gone, /data-bank-action|budget-bank-sync/, 'getrennt: weder Abruf noch Erneuern');
  assert.match(accountsPage({ bankStatus: AVAILABLE, accounts: [{ ...OWN_LINKED, bank: { ...OWN_LINKED.bank, last_sync_at: null } }], bankConnections: [] }), /Noch nicht abgerufen/);
});

test('Trennen: die Rückfrage erklärt den Erhalt der Buchungen und nennt die übrigen Konten der Freigabe (FA-024)', () => {
  const connection = connectionRow();
  const texts = views.disconnectTexts(/** @type {any} */ (connection), 11);
  assert.match(texts.title, /disconnectTitle.*Girokonto/);
  assert.match(texts.detail, /budget\.bank\.disconnectKeeps/);
  assert.match(texts.detail, /budget\.bank\.disconnectOthers.*Tagesgeld/);
  assert.doesNotMatch(texts.detail, /Girokonto/, 'das getrennte Konto steht nicht bei den übrigen');
  const single = views.disconnectTexts(/** @type {any} */ ({ ...connection, accounts: [connection.accounts[0]] }), 11);
  assert.match(single.detail, /budget\.bank\.disconnectLast\{"bank":"Sparkasse Köln"\}/);
  assert.doesNotMatch(single.detail, /disconnectOthers/);
  g.__tDict = dict;
  assert.match(deBank.disconnectKeeps, /bleiben im Budget erhalten/);
  assert.match(deBank.disconnectOthers, /übrigen Konten dieser Freigabe/);
});

test('Aktionen sprechen mit dem Server: Trennen erst nach Bestätigung, Sichtbarkeit, Angleichen', async () => {
  /** @type {string[]} */
  const calls = [];
  /** @type {any[]} */
  const questions = [];
  /** @type {any} */
  let confirmAnswer = false;
  g.__confirmModal = async (/** @type {string} */ q, /** @type {any} */ o) => { questions.push([q, o?.detail]); return confirmAnswer; };
  g.__apiStub = {
    get: async () => ({ data: [] }),
    post: async (/** @type {string} */ path, /** @type {any} */ body) => { calls.push(`POST ${path} ${JSON.stringify(body)}`); return { data: {} }; },
    patch: async (/** @type {string} */ path, /** @type {any} */ body) => { calls.push(`PATCH ${path} ${JSON.stringify(body)}`); return { data: {} }; },
    delete: async (/** @type {string} */ path) => { calls.push(`DELETE ${path}`); return { data: {} }; },
  };
  const rendered = [];
  const before = budgetHooks.renderBody;
  budgetHooks.renderBody = () => { rendered.push(1); };
  setPermissions({ modules: { budget: 'write' } });
  try {
    // withBudgetState stellt den Zustand sofort zurück: für awaits den Zustand selbst setzen.
    const kept = { ...budgetDoor.state };
    Object.assign(budgetDoor.state, { currency: 'EUR', accounts: [], bankStatus: AVAILABLE, bankConnections: [connectionRow()] });
    try {
      await views.runBankAction('disconnect', 11);
      assert.equal(questions.length, 1);
      assert.match(questions[0][1], /Tagesgeld/);
      assert.deepEqual(calls, [], 'abgelehnt: nichts gelöscht');
      confirmAnswer = true;
      await views.runBankAction('disconnect', 11);
      assert.deepEqual(calls, ['DELETE /budget/bank/accounts/11']);
      calls.length = 0;
      await views.runBankAction('visibility-private', 12);
      await views.runBankAction('align', 11);
      assert.deepEqual(calls, ['PATCH /budget/bank/accounts/12 {"visibility":"private"}', 'POST /budget/bank/accounts/11/align-balance {}']);
    } finally { Object.assign(budgetDoor.state, kept); }
  } finally {
    clearPermissions();
    budgetHooks.renderBody = before;
    delete g.__confirmModal;
    delete g.__apiStub;
  }
  assert.equal(rendered.length, 3, 'nach jeder Änderung zeichnet die Seite neu');
});

test('Erneuern: der Vorgang der Art renew, Weiterleitung zur Sparkasse; Rücksprung zeigt wieder freigegebene Konten (FA-023)', async () => {
  /** @type {any[]} */
  const posts = [];
  g.__apiStub = { post: async (/** @type {string} */ path, /** @type {any} */ body) => { posts.push([path, body]); return { data: { flow_id: 'f', redirect_to: 'javascript:alert(1)' } }; } };
  assert.equal(await connect.startRenewal(7), false, 'eine unsichere Adresse ist keine Weiterleitung');
  assert.deepEqual(posts, [['/budget/bank/flows', { kind: 'renew', connection_id: 7 }]]);
  delete g.__apiStub;

  const flow = { flow_id: 'f', kind: 'renew', institution: 'Sparkasse Köln', valid_until: '2027-03-01', connection_id: 7,
    accounts: [{ account_id: 11, name: 'Girokonto', iban_last4: '1234', granted: true }, { account_id: 12, name: 'Tagesgeld', iban_last4: '9876', granted: false }] };
  const asState = (/** @type {any} */ over) => /** @type {any} */ ({ step: 'renew', loading: false, error: null, institutions: null, query: '', picked: '', flow: null, choices: [], busy: false, renew: flow, ...over });
  const before = markupOf(connect.connectViewMarkup(asState({})));
  assert.match(before, /budget\.bank\.renewIntro\{"bank":"Sparkasse Köln"\}/);
  assert.match(before, /data-renew-account="11"[\s\S]*budget\.bank\.renewGranted/);
  assert.match(before, /data-renew-account="12"[\s\S]*budget\.bank\.renewNotGranted/);
  const after = markupOf(connect.connectViewMarkup(asState({ step: 'renewed', renewResult: { connection_id: 7, renewed: [11], not_granted: [12] } })));
  assert.match(after, /data-renewed-accounts>budget\.bank\.renewedList.*Girokonto/);
  assert.doesNotMatch(after.match(/data-renewed-accounts>[^<]*/)?.[0] ?? '', /Tagesgeld/);
  assert.match(after, /data-not-granted-accounts>budget\.bank\.notGrantedList.*Tagesgeld/);
  assert.doesNotMatch(after.match(/data-not-granted-accounts>[^<]*/)?.[0] ?? '', /Girokonto/);
  g.__tDict = dict;
  assert.equal(connect.bankFlowError('bank_renew_no_accounts'), dict['budget.bank.errorRenewNoAccounts']);
});

test('Abruf je Konto: der Dialog schickt account_id, ohne Angabe ruft er alle ab (FA-009)', async () => {
  /** @type {any[]} */
  const bodies = [];
  g.__apiStub = { post: async (/** @type {string} */ _p, /** @type {any} */ body) => { bodies.push(body); return new Promise(() => {}); } };
  g.__openModal = () => {};
  sync.openBankSync({ accountId: 11 });
  sync.openBankSync();
  await new Promise((resolve) => setTimeout(resolve, 0));
  delete g.__apiStub;
  assert.deepEqual(bodies, [{ account_id: 11 }, {}]);
});

// --------------------------------------------------------
// Übernommene Buchungen, Abgleich, Filter (B14: FA-007, FA-013, FA-017, FA-018)
// --------------------------------------------------------

const readEntries = await import('../public/pages/budget/dialogs/entry-read.ts');
const categories = await import('../public/pages/budget/categories.ts');

/** @param {Record<string, unknown>} [over] */
const bankEntry = (over = {}) => ({
  id: 1, title: 'REWE Markt', amount: -23.4, category: 'food', date: '2026-10-05', account_id: 1,
  origin: 'bank', merchant: 'REWE', remittance: 'KARTENZAHLUNG 4711', visibility: 'shared', ...over,
});

/** Die Liste als Markup, mit Rechten und Monatszustand. */
function rowsOf(/** @type {any[]} */ list, /** @type {Record<string, unknown>} */ patch = {}) {
  setPermissions({ modules: { budget: 'write' } });
  try {
    return withBudgetState({ month: '2026-10', entries: list, budgetMode: 'shared', meta: { expenseCategories: [], incomeCategories: [], subcategories: {} }, ...patch }, () => markupOf(budgetDoor.entryRows(list)));
  } finally { clearPermissions(); }
}

test('Kennzeichen: „von der Bank übernommen“ und „mit Bankumsatz abgeglichen“ stehen als Symbol mit Namen an der Zeile (FA-017, FA-018)', () => {
  const plain = rowsOf([bankEntry({ origin: 'manual', merchant: null })]);
  assert.doesNotMatch(plain, /data-bank-mark/, 'eine selbst erfasste Buchung trägt kein Kennzeichen');
  const imported = rowsOf([bankEntry()]);
  assert.match(imported, /data-bank-mark="origin"[^>]*role="img"[^>]*aria-label="budget\.bank\.originBadge"/);
  assert.doesNotMatch(imported, /data-bank-mark="matched"/);
  const matched = rowsOf([bankEntry({ origin: 'manual', bank_matched: true })]);
  assert.match(matched, /data-bank-mark="matched"[^>]*aria-label="budget\.bank\.matchedBadge"/);
  const both = rowsOf([bankEntry({ bank_matched: true })]);
  assert.match(both, /data-bank-mark="origin"[\s\S]*data-bank-mark="matched"/);
});

test('eine fremde Nur-Betrag-Buchung bleibt „Nur Betrag“: kein Titel, kein Händler, keine Zeilenbedienung (FA-007, NFA-011)', () => {
  const masked = rowsOf([bankEntry({ title: '', category: '__private__', merchant: null, remittance: null, visibility: 'shared_amount', details_hidden: true })], { budgetMode: 'personal' });
  assert.match(masked, /budget\.amountOnlyBadge/);
  assert.match(masked, /budget\.maskedEntryTitle/);
  assert.doesNotMatch(masked, /REWE|4711/);
  assert.doesNotMatch(masked, /data-id=/, 'es gibt nichts zu öffnen');
});

test('Detailansicht: Händler, Verwendungszweck und Herkunft; abgeglichen nennt den Abgleich, selbst erfasst nichts', () => {
  const rows = (/** @type {any} */ entry) => withBudgetState({ currency: 'EUR', accounts: [], budgetMode: 'shared' }, () => readEntries.entryReadSections(entry));
  const byLabel = (/** @type {any[]} */ list, /** @type {string} */ label) => list.find((row) => row.label === label);
  const imported = rows(bankEntry());
  assert.equal(byLabel(imported, 'budget.bank.merchantLabel').value, 'REWE');
  assert.equal(byLabel(imported, 'budget.bank.remittanceLabel').value, 'KARTENZAHLUNG 4711');
  assert.equal(byLabel(imported, 'budget.bank.originLabel').value, 'budget.bank.originBadge');
  assert.equal(byLabel(rows(bankEntry({ bank_matched: true })), 'budget.bank.originLabel').value, 'budget.bank.matchedBadge');
  const manual = rows(bankEntry({ origin: 'manual', merchant: null, remittance: null }));
  assert.deepEqual([byLabel(manual, 'budget.bank.merchantLabel').value, byLabel(manual, 'budget.bank.remittanceLabel').value, byLabel(manual, 'budget.bank.originLabel').value], ['', '', '']);
  const hidden = rows(bankEntry({ details_hidden: true, merchant: 'REWE', remittance: 'GEHEIM' }));
  assert.equal(byLabel(hidden, 'budget.bank.merchantLabel').value, '', 'auch ein versehentlich mitgeschickter Wert erscheint nicht');
  assert.equal(byLabel(hidden, 'budget.bank.remittanceLabel').value, '');
});

test('Abgleich aufheben: erst die Rückfrage, dann POST; abgelehnt ändert nichts; danach lädt die Seite neu (FA-017)', async () => {
  /** @type {string[]} */
  const calls = [];
  /** @type {any[]} */
  const questions = [];
  let answer = false;
  g.__confirmModal = async (/** @type {string} */ q, /** @type {any} */ o) => { questions.push([q, o?.detail, o?.danger]); return answer; };
  g.__apiStub = {
    get: async () => ({ data: [] }),
    post: async (/** @type {string} */ path) => { calls.push(`POST ${path}`); return { data: { entry: {}, created: {} } }; },
  };
  const rendered = [];
  const before = budgetHooks.renderBody;
  budgetHooks.renderBody = () => { rendered.push(1); };
  const kept = { ...budgetDoor.state };
  Object.assign(budgetDoor.state, { currency: 'EUR', accounts: [], month: '2026-10', budgetMode: 'shared' });
  try {
    assert.equal(await readEntries.unmatchEntryWithConfirm(/** @type {any} */ (bankEntry({ id: 12, bank_matched: true }))), false);
    assert.deepEqual(questions, [['budget.bank.unmatchTitle', 'budget.bank.unmatchDetail', true]]);
    assert.deepEqual(calls, [], 'abgelehnt: kein Aufruf');
    answer = true;
    assert.equal(await readEntries.unmatchEntryWithConfirm(/** @type {any} */ (bankEntry({ id: 12, bank_matched: true }))), true);
    assert.deepEqual(calls, ['POST /budget/bank/entries/12/unmatch']);
    assert.equal(rendered.length, 1, 'die Seite zeichnet neu');
  } finally {
    Object.assign(budgetDoor.state, kept);
    budgetHooks.renderBody = before;
    delete g.__confirmModal;
    delete g.__apiStub;
  }
});

test('Abgleich aufheben: jede Absage des Servers hat einen eigenen Satz, ohne Wirkung auf die Seite', async () => {
  const source = read('../public/pages/budget/dialogs/entry-read.ts');
  for (const reason of ['bank_entry_not_editable', 'bank_entry_not_matched', 'bank_unmatch_stale']) {
    assert.match(source, new RegExp(`'${reason}'`), `${reason} ist zugeordnet`);
  }
  for (const match of source.matchAll(/budget\.bank\.(\w+)/g)) assert.ok(match[1] in deBank, `budget.bank.${match[1]} fehlt in de.json`);
  g.__confirmModal = async () => true;
  g.__apiStub = { post: async () => { throw Object.assign(new Error('x'), { data: { reason: 'bank_unmatch_stale' } }); } };
  const rendered = [];
  const before = budgetHooks.renderBody;
  budgetHooks.renderBody = () => { rendered.push(1); };
  try {
    assert.equal(await readEntries.unmatchEntryWithConfirm(/** @type {any} */ (bankEntry({ id: 3, bank_matched: true }))), false);
    assert.equal(rendered.length, 0);
  } finally {
    budgetHooks.renderBody = before;
    delete g.__confirmModal;
    delete g.__apiStub;
  }
});

test('Sammelposten und Herkunft sind übersetzt: __private__, __none__, __unassigned__ (FA-013)', () => {
  withBudgetState({ meta: { expenseCategories: [], incomeCategories: [], subcategories: {} } }, () => {
    assert.equal(categories.categoryLabel('__unassigned__'), 'budget.bank.unassigned');
    assert.equal(categories.categoryLabel('__private__'), 'budget.maskedCategory');
    assert.equal(categories.merchantLabel('__private__'), 'budget.maskedCategory');
    assert.equal(categories.merchantLabel('__none__'), 'budget.bank.noMerchant');
    assert.equal(categories.merchantLabel(''), 'budget.bank.noMerchant');
    assert.equal(categories.merchantLabel('REWE'), 'REWE');
    assert.equal(categories.originLabel('bank'), 'budget.bank.originBank');
    assert.equal(categories.originLabel('manual'), 'budget.bank.originManual');
  });
});

test('Filter nach Händler, Herkunft und „Nicht zugeordnet“ (FA-013, FA-018): die Liste folgt demselben Händler wie die Statistik', () => {
  const list = [
    bankEntry({ id: 1 }),
    bankEntry({ id: 2, merchant: 'Bäckerei Kohl' }),
    bankEntry({ id: 3, origin: 'manual', merchant: null, category: 'food' }),
    bankEntry({ id: 4, category: '__unassigned__' }),
    bankEntry({ id: 5, title: '', merchant: null, category: '__private__', details_hidden: true }),
  ];
  const ids = (/** @type {Record<string, unknown>} */ filters) => withBudgetState({ entries: list, ...filters }, () => budgetDoor.visibleEntries().map((e) => e.id));
  const none = { merchantFilter: null, originFilter: null, categoryFilter: null, subcategoryFilter: null, responsibleFilterId: null };
  assert.deepEqual(ids(none), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids({ ...none, merchantFilter: 'REWE' }), [1, 4], 'ein Händler trifft genau dessen Buchungen');
  assert.deepEqual(ids({ ...none, merchantFilter: '__none__' }), [3], 'ohne Händler');
  assert.deepEqual(ids({ ...none, merchantFilter: '__private__' }), [5], 'fremde Nur-Betrag-Buchungen nur unter dem Sammelposten');
  assert.deepEqual(ids({ ...none, originFilter: 'bank' }), [1, 2, 4, 5]);
  assert.deepEqual(ids({ ...none, originFilter: 'manual' }), [3]);
  assert.deepEqual(ids({ ...none, categoryFilter: '__unassigned__' }), [4], 'Nicht zugeordnet');
  assert.deepEqual(ids({ ...none, merchantFilter: 'REWE', originFilter: 'bank', categoryFilter: '__unassigned__' }), [4], 'Filter verbinden sich');
});

test('Das Filtermenü bietet Herkunft, Händler und „Nicht zugeordnet“ erst, wenn der Monat Bankbuchungen zeigt', () => {
  const none = { merchantFilter: null, originFilter: null, categoryFilter: null, subcategoryFilter: null, accounts: [], ledgerSort: 'date', responsibleFilterId: null };
  const menu = (/** @type {any[]} */ entries, /** @type {Record<string, unknown>} */ patch = {}) => {
    setPermissions({ modules: { budget: 'write' } });
    try { return withBudgetState({ ...none, entries, ...patch }, () => markupOf(budgetDoor.listToolsMenu())); } finally { clearPermissions(); }
  };
  const manualOnly = menu([bankEntry({ origin: 'manual', merchant: null })]);
  assert.doesNotMatch(manualOnly, /data-ledger-origin|data-ledger-merchant|data-ledger-unassigned/, 'ein Haushalt ohne Bank sieht das Menü unverändert');
  const bankMonth = menu([bankEntry(), bankEntry({ id: 2, merchant: 'Bäckerei Kohl', category: '__unassigned__' })]);
  assert.match(bankMonth, /data-ledger-origin="manual"[\s\S]*data-ledger-origin="bank"/);
  assert.match(bankMonth, /data-ledger-merchant="Bäckerei Kohl"[\s\S]*data-ledger-merchant="REWE"/, 'Händler alphabetisch');
  assert.match(bankMonth, /data-ledger-unassigned/);
  const active = menu([bankEntry()], { merchantFilter: 'REWE', originFilter: 'bank' });
  assert.match(active, /aria-checked="true"[^>]*data-ledger-merchant="REWE"/);
  assert.match(active, /aria-checked="true"[^>]*data-ledger-origin="bank"/);
});

test('Texte der Statistik und Filter: budget.bank.* in allen 27 Sprachen, übersetzt und mit Platzhaltern', () => {
  const keys = ['originBadge', 'matchedBadge', 'merchantLabel', 'remittanceLabel', 'originLabel', 'originManual', 'originBank', 'originAll', 'merchantAll',
    'noMerchant', 'unassigned', 'clearFilter', 'unmatch', 'unmatchTitle', 'unmatchDetail', 'unmatched', 'unmatchFailed', 'unmatchNotEditable',
    'unmatchNotMatched', 'unmatchStale', 'statsViewLabel', 'statsByCategory', 'statsByMerchant', 'statsMerchantTitle', 'statsMerchantEmpty',
    'statsCount', 'drillTitle', 'drillEmpty'];
  const en = JSON.parse(read('../public/locales/en.json')).budget.bank;
  const files = readdirSync(LOCALES).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 27);
  for (const file of files) {
    const section = JSON.parse(read(`../public/locales/${file}`)).budget.bank;
    for (const key of keys) {
      assert.ok(String(section[key] ?? '').trim(), `${file}: ${key} fehlt`);
      assert.equal((String(section[key]).match(/\{\{\w+\}\}/g) ?? []).join(), (String(deBank[key]).match(/\{\{\w+\}\}/g) ?? []).join(), `${file}: ${key} Platzhalter`);
    }
    if (!['de.json', 'en.json'].includes(file)) assert.notEqual(section.unmatchStale, en.unmatchStale, `${file}: unmatchStale ist nicht übersetzt`);
  }
  for (const path of ['../public/pages/budget/views/entry-rows.ts', '../public/pages/budget/views/ledger-tools.ts', '../public/pages/budget/views/body.ts',
    '../public/pages/budget/dialogs/stats-entries.ts', '../public/pages/budget/stats.ts', '../public/pages/budget/categories.ts']) {
    for (const match of read(path).matchAll(/budget\.bank\.(\w+)/g)) assert.ok(match[1] in deBank, `${path}: budget.bank.${match[1]} fehlt in de.json`);
  }
});

test('Kennzeichen an Konten: „mit Bank verbunden“ bzw. „Verbindung getrennt“ (FA-005)', () => {
  const linked = accountsPage({ accounts: [OWN_LINKED], bankStatus: AVAILABLE });
  assert.match(linked, /data-bank-badge="linked"[^>]*>budget\.bank\.linkedBadge/);
  const cut = accountsPage({ accounts: [{ ...OWN_LINKED, bank: { ...OWN_LINKED.bank, linked: false, disconnected: true } }], bankStatus: AVAILABLE });
  assert.match(cut, /data-bank-badge="disconnected"[^>]*>budget\.bank\.disconnectedBadge/);
  assert.doesNotMatch(cut, /data-bank-badge="linked"/);
  assert.equal(JSON.parse(read('../public/locales/de.json')).budget.bank.disconnectedBadge, 'Verbindung getrennt');
});

// ---------------------------------------------------------------------------
// Regeln für Kategorien (B14, FA-012, FA-014, FA-015)
// ---------------------------------------------------------------------------

const rules = await import('../public/pages/budget/dialogs/bank-rules.ts');
const RULE_META = {
  expenseCategories: [{ key: 'food', name: 'Essen' }, { key: 'rent', name: 'Miete' }],
  incomeCategories: [{ key: 'salary', name: 'Gehalt' }],
  subcategories: { food: [{ key: 'groceries', name: 'Lebensmittel' }, { key: 'dining', name: 'Restaurant' }] },
};
const rule = (/** @type {Record<string, unknown>} */ patch = {}) => ({
  id: 1, term: 'REWE', field: 'merchant', category: 'food', subcategory: 'groceries', sort_order: 1, valid: true, ...patch,
});
const rulesView = (/** @type {Record<string, unknown>} */ patch = {}) => ({
  rules: [rule(), rule({ id: 2, term: 'ALDI', sort_order: 2 })], query: '', loaded: true, failure: null, form: null, offer: null, ...patch,
});
const withRuleMeta = (/** @type {() => any} */ fn) => withBudgetState({ meta: RULE_META }, fn);
const formOf = (/** @type {Record<string, unknown>} */ draft, /** @type {Record<string, string>} */ errors = {}) => ({
  id: null, draft: { term: '', field: 'merchant', category: '', subcategory: '', ...draft }, errors, busy: false, failure: null,
});

test('Regel aus Buchung: Händler und Kategorie sind vorbelegt, der Händler ist kürzbar (FA-012)', () => {
  assert.deepEqual(rules.ruleDraftFromEntry({ merchant: ' REWE SAGT DANKE 4711 ', category: 'food', subcategory: 'groceries' }),
    { term: 'REWE SAGT DANKE 4711', field: 'merchant', category: 'food', subcategory: 'groceries' });
  const long = rules.ruleDraftFromEntry({ merchant: 'X'.repeat(150), category: 'food', subcategory: '' });
  assert.equal(long.term.length, 100, 'höchstens so lang, wie der Server erlaubt');
  const open = rules.ruleDraftFromEntry({ merchant: 'REWE', category: '__unassigned__', subcategory: 'groceries' });
  assert.deepEqual([open.category, open.subcategory], ['', ''], 'ein Sammelposten ist keine Kategorie');
  const markup = withRuleMeta(() => markupOf(rules.ruleFormMarkup(formOf(rules.ruleDraftFromEntry({ merchant: 'REWE', category: 'food', subcategory: 'groceries' })))));
  assert.match(markup, /id="bank-rule-term"[^>]*>/);
  assert.match(markup, /<option value="food" selected[^>]*>/, 'die Kategorie steht gewählt');
  assert.match(markup, /<option value="groceries" selected/, 'die Unterkategorie steht gewählt');
});

test('Speichern ohne Suchbegriff oder Kategorie zeigt den Fehler am Feld (FA-012)', () => {
  withRuleMeta(() => {
    assert.deepEqual(rules.ruleProblems({ term: '', field: 'merchant', category: '', subcategory: '' }),
      { term: 'budget.bank.ruleErrorTerm', category: 'budget.bank.ruleErrorCategory' });
    assert.deepEqual(rules.ruleProblems({ term: ' a ', field: 'merchant', category: 'food', subcategory: '' }), { term: 'budget.bank.ruleErrorTerm' }, 'getrimmt unter zwei Zeichen');
    assert.deepEqual(rules.ruleProblems({ term: 'x'.repeat(101), field: 'merchant', category: 'food', subcategory: '' }), { term: 'budget.bank.ruleErrorTerm' });
    assert.deepEqual(rules.ruleProblems({ term: 'REWE', field: 'merchant', category: 'rent', subcategory: 'groceries' }), { subcategory: 'budget.bank.ruleErrorSubcategory' });
    assert.deepEqual(rules.ruleProblems({ term: 'REWE', field: 'both', category: 'food', subcategory: 'dining' }), {});
    const errors = rules.ruleProblems({ term: '', field: 'merchant', category: '', subcategory: '' });
    const markup = markupOf(rules.ruleFormMarkup(formOf({}, errors)));
    assert.match(markup, /id="bank-rule-term"[^>]*aria-invalid="true"[^>]*aria-describedby="bank-rule-term-error"/);
    assert.match(markup, /id="bank-rule-term-error"[^>]*>budget\.bank\.ruleErrorTerm/);
    assert.match(markup, /id="bank-rule-category"[^>]*aria-invalid="true"[^>]*aria-describedby="bank-rule-category-error"/);
    assert.match(markup, /id="bank-rule-category-error"[^>]*>budget\.bank\.ruleErrorCategory/);
    assert.doesNotMatch(markupOf(rules.ruleFormMarkup(formOf({ term: 'REWE', category: 'food' }))), /form-field__error/);
  });
});

test('Absagen des Servers landen am genannten Feld, alles andere als Satz', () => {
  const refused = (/** @type {string} */ reason) => ({ status: 400, data: { reason, params: { field: 'x' } } });
  assert.deepEqual(['bank_rule_term_invalid', 'bank_rule_category_invalid', 'bank_rule_subcategory_invalid', 'bank_rule_field_invalid']
    .map((reason) => rules.ruleFailure(refused(reason)).field), ['term', 'category', 'subcategory', 'field']);
  assert.equal(rules.ruleFailure(refused('bank_rule_term_invalid')).message, 'budget.bank.ruleErrorTerm');
  assert.equal(rules.ruleFailure({ data: { reason: 'bank_rule_not_found' } }).field, null);
  const server = read('../server/services/bank/rules.ts');
  for (const match of server.matchAll(/'(bank_rule_(?:term|field|category|subcategory)_invalid)', '(\w+)'/g)) {
    assert.equal(rules.ruleFailure({ data: { reason: match[1] } }).field, match[2], `${match[1]} gehört zum Feld ${match[2]}`);
  }
});

test('Regel löschen: die Rückfrage steht im Dialog selbst, kein zweiter Dialog', () => {
  const src = read('../public/pages/budget/dialogs/bank-rules.ts');
  assert.doesNotMatch(src, /confirmModal/, 'openModal stapelt nicht: ein zweiter Dialog schlösse die Regelverwaltung');
  const markup = markupOf(rules.ruleConfirmMarkup({ term: 'REWE', busy: false }));
  assert.match(markup, /budget\.bank\.ruleDeleteTitle\{"term":"REWE"\}/);
  assert.match(markup, /data-rule-delete-cancel/);
  assert.match(markup, /data-rule-delete-yes/);
});

test('Regelliste: Reihenfolge mit Griff, ungültige Regeln gekennzeichnet, Suche nach Begriff und Kategorie', () => {
  withRuleMeta(() => {
    const list = markupOf(rules.ruleListMarkup(rulesView({ rules: [rule(), rule({ id: 2, term: 'ALDI', category: 'rent', subcategory: '', valid: false })] })));
    assert.match(list, /data-rule-id="1"[\s\S]*data-rule-id="2"/);
    assert.equal((list.match(/data-reorder-handle/g) ?? []).length, 2, 'ein Griff je Regel');
    assert.match(list, /data-reorder-handle aria-label="shopping\.reorderHandle[^"]*, shopping\.reorderPosition/);
    assert.match(list, /data-rule-edit="1"/);
    assert.match(list, /data-rule-delete="2"/);
    assert.equal((list.match(/data-rule-invalid/g) ?? []).length, 1, 'nur die ungültige Regel trägt das Kennzeichen');
    assert.doesNotMatch(list, /type="search"/, 'das Suchfeld steht über der Liste und wird beim Zeichnen nicht ersetzt');
    assert.match(read('../public/pages/budget/dialogs/bank-rules.ts'), /renderPageSearch\(\{\s*id: 'bank-rules-search'/);
    const all = rulesView().rules;
    assert.deepEqual(rules.visibleRules(all, ' aldi ').map((r) => r.id), [2]);
    assert.deepEqual(rules.visibleRules(all, '').map((r) => r.id), [1, 2]);
    assert.deepEqual(rules.visibleRules(all, 'nichts'), []);
    assert.match(markupOf(rules.ruleListMarkup(rulesView({ query: 'nichts' }))), /budget\.bank\.rulesNoHit/);
    assert.match(markupOf(rules.ruleListMarkup(rulesView({ rules: [] }))), /budget\.bank\.rulesEmpty/);
  });
});

test('nach dem Speichern: Anzahl passender „Nicht zugeordnet“-Buchungen mit Angebot, sie sofort zuzuordnen (FA-014)', () => {
  const some = markupOf(rules.ruleOfferMarkup({ ruleId: 7, term: 'REWE', matches: 3, busy: false, failure: null }));
  assert.match(some, /budget\.bank\.ruleMatches/);
  assert.match(some, /data-rule-apply="7"/);
  assert.match(some, /data-rule-later/);
  const none = markupOf(rules.ruleOfferMarkup({ ruleId: 7, term: 'REWE', matches: 0, busy: false, failure: null }));
  assert.match(none, /budget\.bank\.ruleNoMatches/);
  assert.doesNotMatch(none, /data-rule-apply/, 'ohne passende Buchung gibt es nichts zuzuordnen');
});

test('Regel aus Buchung: Detailansicht bietet sie nur bei Schreibrecht und lesbarem Händler an', () => {
  const source = read('../public/pages/budget/dialogs/entry-read.ts');
  assert.match(source, /editable && entry\.origin === 'bank' && !entry\.details_hidden && entry\.merchant/);
  assert.match(source, /openBankRules\(\{ draft: ruleDraftFromEntry\(entry\) \}\)/);
  const menu = accountsPage({ bankStatus: AVAILABLE, accounts: [OWN_LINKED] });
  assert.match(menu, /data-action="bank-rules"/, 'die Regeln stehen im Mehr-Menü der Kontenseite');
});

test('Texte der Regelverwaltung: budget.bank.rule* in allen 27 Sprachen, übersetzt und mit Platzhaltern', () => {
  const keys = new Set();
  for (const path of ['../public/pages/budget/dialogs/bank-rules.ts', '../public/pages/budget/dialogs/entry-read.ts', '../public/pages/budget/views/accounts.ts']) {
    for (const match of read(path).matchAll(/budget\.bank\.(rule\w*)/g)) keys.add(match[1]);
  }
  assert.ok(keys.size >= 30, 'die Quelltexte nennen ihre Schlüssel');
  const en = JSON.parse(read('../public/locales/en.json')).budget.bank;
  const files = readdirSync(LOCALES).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 27);
  for (const file of files) {
    const section = JSON.parse(read(`../public/locales/${file}`)).budget.bank;
    for (const key of keys) {
      assert.ok(String(section[key] ?? '').trim(), `${file}: ${key} fehlt`);
      assert.equal((String(section[key]).match(/\{\{\w+\}\}/g) ?? []).join(), (String(deBank[key]).match(/\{\{\w+\}\}/g) ?? []).join(), `${file}: ${key} Platzhalter`);
    }
    if (!['de.json', 'en.json'].includes(file)) assert.notEqual(section.ruleErrorCategory, en.ruleErrorCategory, `${file}: ruleErrorCategory ist nicht übersetzt`);
  }
});

// ---------------------------------------------------------------------------
// Persönliche Grenzen und Hinweise (B14, FA-019 bis FA-022)
// ---------------------------------------------------------------------------

const notices = await import('../public/pages/budget/views/bank-notices.ts');
const limits = await import('../public/pages/budget/views/personal-limits.ts');
const { __test: plansView } = await import('../public/pages/budget/plans.ts');

const NOTICE_TOOLS = { categoryLabel: (/** @type {string} */ c) => c.toUpperCase(), formatAmount: (/** @type {number} */ v) => `${v.toFixed(2)} €` };
const overrun = (/** @type {Record<string, any>} */ patch = {}) => /** @type {any} */ ({ kind: 'household', category: 'food', month: '2026-10', limit: 100, spent: 120, over_by: 20, ...patch });
const expiring = (/** @type {Record<string, any>} */ patch = {}) => /** @type {any} */ ({
  kind: 'consent', connection_id: 7, institution: 'Sparkasse', state: 'expiring', valid_until_date: '2026-10-20', accounts: [{ id: 1, name: 'Giro' }], ...patch,
});
const LIMIT_TOOLS = { currency: 'EUR', ...NOTICE_TOOLS, expenseCategories: [{ key: 'food' }, { key: 'rent' }, { key: 'misc' }] };
const limitOf = (/** @type {Record<string, any>} */ patch = {}) => ({ category: 'food', amount: 100, spent: 60, remaining: 40, ratio: 0.6, over: false, dismissed: false, ...patch });

test('Persönliche Grenzen werden im gemeinsamen Modus nicht angeboten und nicht geladen (FA-020)', async () => {
  const offered = (/** @type {Record<string, unknown>} */ patch) => limits.personalLimitsOffered({ budgetMode: 'personal', readOnly: false, bankAvailable: true, ...patch });
  assert.equal(offered({}), true);
  assert.equal(offered({ budgetMode: 'shared' }), false, 'gemeinsames Budget');
  assert.equal(offered({ readOnly: true }), false, 'nur lesend: der Server verlangt Schreibrecht');
  assert.equal(offered({ bankAvailable: false }), false, 'ohne Bank-Anbindung');

  /** @type {string[]} */
  const asked = [];
  g.__apiStub = {
    get: async (/** @type {string} */ path) => {
      asked.push(path);
      return { data: path.endsWith('/personal') ? { month: '2026-10', limits: [limitOf()] } : { month: '2026-10', limits: [], consents: [] } };
    },
  };
  setPermissions({ modules: { budget: 'write' } });
  try {
    for (const [budgetMode, expected] of /** @type {const} */ ([['shared', []], ['personal', ['/budget/limits/personal']]])) {
      asked.length = 0;
      Object.assign(plansView.view, { ctx: { budgetMode, bankAvailable: true, currency: 'EUR' } });
      await plansView.loadLimitState();
      assert.deepEqual(asked.filter((p) => p.includes('/personal')), expected, `${budgetMode}: Grenzen geladen?`);
      assert.ok(asked.includes('/budget/limits/notices'), 'die Hinweise kommen in beiden Modi');
      assert.equal(plansView.view.limits !== null, budgetMode === 'personal');
    }
    asked.length = 0;
    Object.assign(plansView.view, { ctx: { budgetMode: 'personal', bankAvailable: false, currency: 'EUR' } });
    await plansView.loadLimitState();
    assert.deepEqual(asked, [], 'ohne Bank-Anbindung keine Anfrage');
  } finally {
    clearPermissions();
    delete g.__apiStub;
  }
  const body = read('../public/pages/budget/plans.ts');
  assert.match(body, /limitsOffered\(\) && d\.isCurrentMonth\s*\?\s*personalLimitsMarkup/, 'der Abschnitt hängt an limitsOffered()');
});

test('Grenzen: je Kategorie Stand, Rest oder Überschreitung, Bearbeiten und „Grenze setzen“ (FA-020)', () => {
  const some = markupOf(limits.personalLimitsMarkup({ month: '2026-10', limits: [limitOf(), limitOf({ category: 'rent', amount: 50, spent: 70, remaining: -20, ratio: 1.4, over: true })] }, LIMIT_TOOLS, []));
  assert.match(some, /data-limit-category="food"[\s\S]*data-limit-category="rent"/);
  assert.match(some, /budget\.limits\.left\{"amount":"40\.00 €"\}/);
  assert.match(some, /budget\.limits\.overBy\{"amount":"20\.00 €"\}/);
  assert.match(some, /data-bank-action="limit-edit" data-limit-category="food"/);
  assert.match(some, /data-bank-action="limit-add"/, 'noch eine Kategorie ohne Grenze');
  const all = markupOf(limits.personalLimitsMarkup({ month: '2026-10', limits: [limitOf(), limitOf({ category: 'rent' })] }, { ...LIMIT_TOOLS, expenseCategories: LIMIT_TOOLS.expenseCategories.slice(0, 2) }, []));
  assert.doesNotMatch(all, /limit-add/, 'alle Kategorien haben eine Grenze');
  const none = markupOf(limits.personalLimitsMarkup({ month: '2026-10', limits: [] }, LIMIT_TOOLS, []));
  assert.match(none, /data-limits-empty/);
  const failed = markupOf(limits.personalLimitsMarkup(null, LIMIT_TOOLS, [], 'Fehler'));
  assert.match(failed, /role="alert">Fehler/);
  assert.doesNotMatch(failed, /limit-add|data-limits-empty/);
});

/** Datum und Tag.Monat. in der deutschen Form (die Test-Weiche kennt sonst nur ISO). */
function withGermanDates(/** @type {() => any} */ run) {
  const german = (/** @type {string} */ key) => key.split('-').reverse().join('.');
  g.__formatDate = german;
  g.__formatDayMonth = (/** @type {string} */ key) => `${german(key).slice(0, 6)}`;
  try { return run(); } finally { delete g.__formatDate; delete g.__formatDayMonth; }
}

test('Hinweis „Kategorie: Stand von Grenze, Betrag überschritten“ mit „Ausblenden“; Ablaufhinweis mit „Freigabe erneuern“ (FA-019, FA-022)', () => {
  const data = { month: '2026-10', limits: [overrun(), overrun({ kind: 'personal', category: 'rent', limit: 50, spent: 70, over_by: 20 })], consents: [expiring()] };
  const house = markupOf(notices.limitNoticesMarkup(notices.visibleLimitNotices(data, 'household'), NOTICE_TOOLS));
  assert.match(house, /budget\.limits\.noticeOver\{"category":"FOOD","spent":"120\.00 €","limit":"100\.00 €","over":"20\.00 €"\}/);
  assert.match(house, /data-notice-dismiss="household" data-notice-category="food" data-notice-month="2026-10"/);
  assert.doesNotMatch(house, /RENT/, 'die persönliche Grenze gehört zu den persönlichen Grenzen');
  assert.match(markupOf(notices.limitNoticesMarkup(notices.visibleLimitNotices(data, 'personal'), NOTICE_TOOLS)), /"category":"RENT"/);
  assert.doesNotMatch(markupOf(notices.limitNoticesMarkup(notices.visibleLimitNotices(data, 'household'), NOTICE_TOOLS, { dismissable: false })), /data-notice-dismiss/, 'in der Zusammenfassung gibt es kein Ausblenden');
  assert.equal(notices.visibleLimitNotices(null, 'household').length, 0);

  const consent = markupOf(notices.consentNoticesMarkup(data, { readOnly: false }));
  assert.match(consent, /budget\.limits\.consentExpiring\{"account":"Giro","date":"[^"]+"\}/);
  assert.match(consent, /data-bank-action="renew" data-bank-id="7"/);
  // FA-022: das Jahr steht immer im Datum, auch wenn es im laufenden Jahr liegt.
  const year = new Date().getFullYear();
  withGermanDates(() => {
    const sameYear = { month: `${year}-03`, limits: [], consents: [expiring({ valid_until_date: `${year}-03-20` })] };
    assert.match(markupOf(notices.consentNoticesMarkup(sameYear, { readOnly: false })), new RegExp(`"date":"20\\.03\\.${year}"`));
    assert.match(markupOf(notices.consentNoticesMarkup({ ...sameYear, consents: [expiring({ state: 'expired', valid_until_date: `${year}-03-20` })] }, { readOnly: false })), new RegExp(`"date":"20\\.03\\.${year}"`));
  });
  assert.doesNotMatch(markupOf(notices.consentNoticesMarkup(data, { readOnly: true })), /data-bank-action/, 'ohne Schreibrecht kein Erneuern');
  const states = markupOf(notices.consentNoticesMarkup({ ...data, consents: [expiring({ state: 'expired' }), expiring({ state: 'revoked', accounts: [] })] }, { readOnly: false }));
  assert.match(states, /consentExpired/);
  assert.match(states, /consentRevoked\{"account":"Sparkasse"/, 'ohne Konto nennt der Satz die Bank');
  assert.equal(markupOf(notices.consentNoticesMarkup({ ...data, consents: [] }, { readOnly: false })).includes('budget-notice'), false);
});

test('Monatsübersicht zeigt den Ablaufhinweis mit „Freigabe erneuern“ (FA-022, AF-7)', () => {
  const data = { month: '2026-10', limits: [], consents: [expiring({ valid_until_date: '2027-03-20' })] };
  const overview = (/** @type {any} */ status, access = 'write') => {
    setPermissions({ modules: { budget: access } });
    try { return withBudgetState({ bankStatus: status }, () => budgetDoor.overviewConsentNotices(data)); } finally { clearPermissions(); }
  };
  const shown = overview(AVAILABLE);
  assert.match(shown, /budget\.limits\.consentExpiring\{"account":"Giro"/);
  const thisYear = new Date().getFullYear();
  setPermissions({ modules: { budget: 'write' } });
  try {
    const sameYear = withGermanDates(() => withBudgetState({ bankStatus: AVAILABLE }, () => budgetDoor.overviewConsentNotices({ ...data, consents: [expiring({ valid_until_date: `${thisYear}-03-20` })] })));
    assert.match(sameYear, new RegExp(`"date":"20\\.03\\.${thisYear}"`), 'die Übersicht zeigt das Jahr auch im laufenden Jahr');
  } finally { clearPermissions(); }
  assert.match(shown, /data-bank-action="renew" data-bank-id="7"/);
  assert.equal((shown.match(/data-notice-connection="7"/g) ?? []).length, 1, 'ein Hinweis je Freigabe');
  assert.doesNotMatch(overview(AVAILABLE, 'read'), /data-bank-action/, 'ohne Schreibrecht keine Schaltfläche');
  assert.match(overview(AVAILABLE, 'read'), /budget-notice--consent/, 'der Hinweis bleibt');
  assert.equal(overview(null).includes('budget-notice'), false, 'ohne Bank-Anbindung nichts');
  assert.equal(overview({ ...AVAILABLE, available: false }).includes('budget-notice'), false);
  const src = read('../public/pages/budget/views/body.ts');
  assert.match(src, /loadNotices\(\)/);
  assert.match(src, /wireNotices\(slot[\s\S]*startRenewal/);
});

test('ein ausgeblendeter Hinweis erscheint im selben Monat nicht wieder (FA-021)', async () => {
  /** @type {Array<[string, unknown]>} */
  const posts = [];
  g.__apiStub = { post: async (/** @type {string} */ path, /** @type {unknown} */ body) => { posts.push([path, body]); return { data: {} }; } };
  const data = { month: '2026-10', limits: [overrun({ month: '2026-10' }), overrun({ category: 'rent', month: '2026-10' })], consents: [] };
  /** @type {any} */
  const button = {
    dataset: { noticeDismiss: 'household', noticeCategory: 'food', noticeMonth: '2026-10' }, disabled: false,
    addEventListener(/** @type {string} */ _type, /** @type {() => Promise<void>} */ handler) { this.click = handler; },
  };
  let redraws = 0;
  notices.wireNotices(/** @type {any} */ ({ querySelectorAll: (/** @type {string} */ sel) => (sel.includes('data-notice-dismiss') ? [button] : []) }), () => { redraws += 1; }, () => {});
  assert.deepEqual(notices.visibleLimitNotices(data, 'household').map((n) => n.category), ['food', 'rent']);
  await button.click();
  assert.deepEqual(posts, [['/budget/limits/notices/dismiss', { kind: 'household', category: 'food' }]]);
  assert.equal(redraws, 1, 'danach wird neu gezeichnet');
  assert.deepEqual(notices.visibleLimitNotices(data, 'household').map((n) => n.category), ['rent'], 'auch eine noch einlaufende ältere Antwort zeigt ihn nicht');
  assert.equal(notices.visibleLimitNotices({ ...data, limits: [overrun({ kind: 'personal', month: '2026-10' })] }, 'personal').length, 1, 'die Art zählt: ein anderer Hinweis bleibt');
  assert.equal(notices.visibleLimitNotices({ month: '2026-11', limits: [overrun({ month: '2026-11' })], consents: [] }, 'household').length, 1, 'im nächsten Monat beginnt die Prüfung neu');
  g.__apiStub = { post: async () => { throw new Error('offline'); } };
  const log = console.error;
  console.error = () => {};
  const other = { ...button, dataset: { ...button.dataset, noticeCategory: 'rent' }, disabled: false };
  notices.wireNotices(/** @type {any} */ ({ querySelectorAll: (/** @type {string} */ sel) => (sel.includes('data-notice-dismiss') ? [other] : []) }), () => { redraws += 1; }, () => {});
  try { await other.click?.call(other); } finally { console.error = log; }
  assert.equal(redraws, 1, 'ein Fehler zeichnet nicht neu');
  assert.deepEqual(notices.visibleLimitNotices(data, 'household').map((n) => n.category), ['rent'], 'und blendet nichts aus');
  delete g.__apiStub;
});

test('Zusammenfassung des Abrufs: die Hinweise des Starters stehen nach dem Ende darin (FA-021)', () => {
  const job = (/** @type {Record<string, unknown>} */ patch) => ({
    job_id: 'j', status: 'done', finished_at: '2026-10-14T10:00:00Z',
    accounts: [{ account_id: 1, name: 'Giro', status: 'done', created: 1, matched: 0, unassigned: 0, from: '2026-10-01', to: '2026-10-14', error: null }],
    summary: { created: 1, matched: 0, unassigned: 0, failed: 0 }, notices: [overrun()], ...patch,
  });
  withBudgetState({ meta: { expenseCategories: [{ key: 'food', name: 'Essen' }], incomeCategories: [], subcategories: {} } }, () => {
    const done = markupOf(sync.syncViewMarkup(/** @type {any} */ (job({})), null));
    assert.match(done, /budget\.limits\.noticeOver/);
    assert.doesNotMatch(done, /data-notice-dismiss/);
    assert.doesNotMatch(markupOf(sync.syncViewMarkup(/** @type {any} */ (job({ status: 'running', notices: [] })), null)), /noticeOver/);
    assert.doesNotMatch(markupOf(sync.syncViewMarkup(/** @type {any} */ (job({ notices: undefined })), null)), /noticeOver/, 'ältere Antworten ohne Hinweise');
  });
});

test('Texte: budget.limits.* in allen 27 Sprachen, übersetzt und mit denselben Platzhaltern', () => {
  const keys = new Set();
  for (const path of ['../public/pages/budget/views/personal-limits.ts', '../public/pages/budget/views/bank-notices.ts', '../public/pages/budget/plans.ts']) {
    for (const match of read(path).matchAll(/budget\.limits\.(\w+)/g)) keys.add(match[1]);
  }
  for (const key of ['consentExpiring', 'consentExpired', 'consentRevoked']) keys.add(key); // zusammengesetzt aus dem Zustand
  assert.ok(keys.size >= 20, 'die Quelltexte nennen ihre Schlüssel');
  const deLimits = de.budget.limits;
  const en = JSON.parse(read('../public/locales/en.json')).budget.limits;
  const files = readdirSync(LOCALES).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 27);
  const holders = (/** @type {unknown} */ text) => (String(text).match(/\{\{\w+\}\}/g) ?? []).sort().join();
  for (const file of files) {
    const section = JSON.parse(read(`../public/locales/${file}`)).budget.limits;
    assert.deepEqual(Object.keys(section).sort(), Object.keys(deLimits).sort(), `${file}: Schlüssel weichen ab`);
    for (const key of keys) {
      assert.ok(String(section[key] ?? '').trim(), `${file}: ${key} fehlt`);
      assert.equal(holders(section[key]), holders(deLimits[key]), `${file}: ${key} Platzhalter`);
    }
    if (!['de.json', 'en.json'].includes(file)) assert.notEqual(section.title, en.title, `${file}: title ist nicht übersetzt`);
  }
  assert.equal(deLimits.noticeOver, '{{category}}: {{spent}} von {{limit}}, {{over}} überschritten');
  assert.match(deLimits.consentExpiring, /^Freigabe für „\{\{account\}\}“ läuft am \{\{date\}\} ab\.$/);
});

test('Löschen eines verbundenen Kontos: der Dialog bietet es nicht an, die Absage des Servers nennt den nächsten Schritt', async () => {
  const { budgetError } = await import('../public/pages/budget/refusals.ts');
  const { openAccountModal } = await import('../public/pages/budget/dialogs/account.ts');
  g.__tDict = dict;
  const sentence = deBank.errorConnectedDelete;
  assert.match(sentence, /Trenne zuerst die Verbindung/);

  // Die Absage 409 bank_account_connected kommt als übersetzter Satz, nicht als allgemeiner.
  const refused = budgetError({ status: 409, data: { reason: 'bank_account_connected' } });
  assert.equal(refused.message, sentence);
  assert.equal(refused.fields, null);

  /** @param {any} account */
  const opened = (account) => {
    /** @type {any} */
    let options = null;
    g.__openModal = (/** @type {any} */ o) => { options = o; };
    openAccountModal(account);
    return mountedMarkup(options);
  };
  const linked = opened({ ...OWN_LINKED, id: 5, starting_balance: 0 });
  assert.doesNotMatch(linked, /id="am-delete"/, 'kein Löschen-Knopf, der „gelöscht“ meldet');
  assert.match(linked, /id="am-delete-linked"/);
  assert.ok(linked.includes(sentence), 'stattdessen der Satz mit dem nächsten Schritt');

  const plain = opened({ ...OWN_LINKED, id: 6, starting_balance: 0, bank: undefined });
  assert.match(plain, /id="am-delete"/, 'ein Konto ohne Verbindung lässt sich weiter löschen');
  assert.doesNotMatch(plain, /am-delete-linked/);
});
