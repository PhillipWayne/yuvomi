/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 *
 * Bankkonto verbinden (B14, FA-002, FA-003, FA-006, NFA-005, NFA-010): drei
 * Schritte in einem Dialog, ohne Anleitung zu bedienen.
 *   1. Sparkasse waehlen: durchsuchbare Liste (GET /budget/bank/institutions),
 *      "Weiter zur Sparkasse" legt den Vorgang an (POST /budget/bank/flows) und
 *      leitet weiter.
 *   2. Freigabe bei der Sparkasse: Anmeldung, PIN und TAN gibt die Person nur
 *      dort ein; Yuvomi hat kein Feld dafuer (NFA-010).
 *   3. Konten auswaehlen: der Ruecksprung kommt als `?tab=accounts&bank_flow=<id>`
 *      oder `&bank_flow_error=<reason>` zurueck (resumeBankFlow). Je Konto Name
 *      und die letzten vier Stellen der IBAN, nicht waehlbare mit Grund; je
 *      gewaehltem Konto ein neues Budget-Konto (Name vorbelegt) oder ein
 *      vorhandenes und die Sichtbarkeit (Vorgabe geteilt; privat nur bei
 *      getrennten Budgets, sonst deaktiviert mit Begruendung).
 * Freigabe erneuern (FA-023): derselbe Rueckweg, aber ein Vorgang der Art
 * `renew` (`startRenewal`, aufgerufen aus views/bank-accounts.ts). Der Dialog
 * zeigt dann je Konto der Verbindung, ob die Bank es wieder freigegeben hat,
 * und nach dem Bestaetigen, welche Konten wieder freigegeben sind und welche
 * nicht.
 * Abbrechen und Schliessen loeschen einen offenen Vorgang (DELETE
 * /budget/bank/flows/:id); es bleibt nichts zurueck. Nach dem Uebernehmen
 * zeigt bank-sync.ts den Fortschritt der Erstuebernahme.
 */

import { api } from '/api.js';
import { html, nothing } from 'lit-html';
import { openModal, reportFieldErrors } from '/components/modal.js';
import { focusFirstField, refocusAfterRender } from '/components/dialog-focus.ts';
import { t } from '/i18n.js';
import { draw, foreign } from '/utils/lit-draw.ts';
import type { Markup } from '/utils/lit-draw.ts';
import { errorSentence } from '/utils/friendly-error.ts';
import { renderPageSearch, wirePageSearch } from '/utils/page-search.ts';
import { reloadAfterSave } from '/utils/reload-after-save.ts';
import { showToast } from '/utils/toast-show.ts';
import { budgetHooks } from '../state.ts';
import { loadAccounts, loadBankConnections } from '../data.ts';
import type { BudgetAccount, BudgetBankStatus } from '../types.ts';
import { SYNC_ERROR_KEYS, openBankSync, syncErrorText } from './bank-sync.ts';

export type Institution = { name: string; country?: string; sandbox?: boolean };

export type FlowAccount = {
  ref: string;
  name: string | null;
  iban_last4: string | null;
  currency: string | null;
  selectable: boolean;
  reason?: string;
};

export type ConnectFlow = {
  flow_id: string;
  kind: string;
  institution: string;
  private_allowed?: boolean;
  accounts: FlowAccount[];
  budget_accounts: Array<{ id: number; name: string; type?: string }>;
};

/** GET /budget/bank/flows/:id eines Vorgangs der Art `renew` (FA-023). */
type RenewFlow = {
  flow_id: string;
  kind: 'renew';
  institution: string;
  valid_until?: string | null;
  connection_id: number;
  accounts: Array<{ account_id: number; name: string | null; iban_last4: string | null; granted: boolean }>;
};

/** Antwort auf POST /budget/bank/flows/:id/complete beim Erneuern. */
type RenewResult = { connection_id: number; renewed: number[]; not_granted: number[] };

/** Was die Person je waehlbarem Konto festlegt. */
export type AccountChoice = {
  ref: string;
  take: boolean;
  /** 'new' oder die id eines vorhandenen Budget-Kontos */
  target: 'new' | number;
  newName: string;
  visibility: 'shared' | 'private';
};

type ApiFailure = { status?: number; data?: { reason?: string; params?: Record<string, string> } | null };

/** Laenge des Namens eines neuen Kontos (MAX_ACCOUNT_NAME in link-flow.ts, wie der Konto-Dialog). */
const MAX_NAME = 100;
/** Kennung eines Vorgangs (64 Hex-Zeichen, zugleich `state` der Freigabe). */
const FLOW_ID = /^[0-9a-f]{64}$/;
const REASON = /^bank_[a-z_]{1,60}$/;

// --------------------------------------------------------
// Wer was angeboten bekommt
// --------------------------------------------------------

/**
 * "Bankkonto verbinden" nur mit Zugang des Haushalts und Schreibrecht im
 * Budget (FA-002). Ohne Antwort des Servers (null) gibt es nichts.
 */
export function bankConnectOffered(status: BudgetBankStatus | null | undefined, readOnly: boolean): boolean {
  return !readOnly && status?.available === true && status.can_connect !== false;
}

/**
 * "Umsaetze abrufen" nur fuer den Eigentuemer mindestens eines verbundenen,
 * nicht archivierten Kontos, mit Zugang und Schreibrecht (FA-009).
 */
export function bankSyncOffered(status: BudgetBankStatus | null | undefined, readOnly: boolean, accounts: BudgetAccount[] | null | undefined): boolean {
  if (readOnly || status?.available !== true) return false;
  return (accounts ?? []).some((a) => a.bank?.linked === true && a.bank.is_owner === true && !a.archived);
}

// --------------------------------------------------------
// Saetze
// --------------------------------------------------------

/**
 * Grund einer Absage des Freigabe-Ablaufs (B5, `BankFlowError` in
 * link-flow.ts, und der Ruecksprung `bank_flow_error`) -> Satz mit Ursache und
 * naechstem Schritt. Die Gruende des Dienstes sagen dasselbe wie beim Abruf.
 */
export const FLOW_ERROR_KEYS = new Map<string, string>([
  ['bank_authorization_cancelled', 'budget.bank.errorCancelled'],
  ['bank_flow_expired', 'budget.bank.errorFlowExpired'],
  ['bank_flow_used', 'budget.bank.errorFlowInvalid'],
  ['bank_flow_invalid', 'budget.bank.errorFlowInvalid'],
  ['bank_flow_not_found', 'budget.bank.errorFlowInvalid'],
  ['bank_flow_pending', 'budget.bank.errorFlowInvalid'],
  ['bank_callback_invalid', 'budget.bank.errorFlowInvalid'],
  ['bank_session_required', 'budget.bank.errorSession'],
  ['bank_not_available', 'budget.bank.errorNotAvailable'],
  ['bank_institution_invalid', 'budget.bank.errorInstitutionInvalid'],
  ['bank_account_already_linked', 'budget.bank.errorAlreadyLinked'],
  ['bank_private_requires_personal_mode', 'budget.bank.errorPrivateShared'],
  ['bank_target_invalid', 'budget.bank.errorTargetInvalid'],
  ['bank_accounts_required', 'budget.bank.accountsRequired'],
  ['bank_write_required', 'budget.bank.errorWriteRequired'],
  ['bank_not_owner', 'budget.bank.errorNotOwner'],
  ['bank_renew_no_accounts', 'budget.bank.errorRenewNoAccounts'],
  ['bank_connection_not_found', 'budget.bank.errorConnectionGone'],
  ...[...SYNC_ERROR_KEYS].filter(([reason]) => reason.startsWith('bank_service') || reason === 'bank_access_invalid'
    || reason === 'bank_institution_unavailable'),
]);

/** Der Satz zu einem Grund oder einer Absage des Freigabe-Ablaufs. */
export function bankFlowError(failure: unknown): string {
  const reason = typeof failure === 'string' ? failure : (failure as ApiFailure | null)?.data?.reason;
  if (reason === 'bank_service_rate_limited') {
    const retryAfter = typeof failure === 'string' ? undefined : (failure as ApiFailure | null)?.data?.params?.retryAfter;
    return syncErrorText({ reason, retryAfter });
  }
  const key = reason ? FLOW_ERROR_KEYS.get(reason) : undefined;
  if (key) return t(key);
  return typeof failure === 'string' ? t('budget.bank.errorConnectFailed') : errorSentence(failure, 'budget.bank.errorConnectFailed');
}

/** Warum ein freigegebenes Konto nicht waehlbar ist (`reason` aus GET /bank/flows/:id). */
const NOT_SELECTABLE_KEYS = new Map<string, string>([
  ['bank_account_no_iban', 'budget.bank.notSelectableNoIban'],
  ['bank_account_currency', 'budget.bank.notSelectableCurrency'],
  ['bank_account_not_current', 'budget.bank.notSelectableNotCurrent'],
  ['bank_account_already_linked', 'budget.bank.notSelectableLinked'],
]);

function notSelectableText(reason: string | undefined): string {
  return t((reason && NOT_SELECTABLE_KEYS.get(reason)) || 'budget.bank.notSelectable');
}

/** Name und gekuerzte IBAN: nur die letzten vier Stellen (FA-002). */
export function accountLabel(account: Pick<FlowAccount, 'name' | 'iban_last4'>): string {
  const name = account.name?.trim() || t('budget.bank.unnamedAccount');
  return account.iban_last4 ? t('budget.bank.accountWithIban', { name, last4: account.iban_last4 }) : name;
}

/** Der vorbelegte Name eines neuen Budget-Kontos: der Name bei der Bank (FA-003). */
function defaultAccountName(account: Pick<FlowAccount, 'name'>): string {
  return (account.name?.trim() || t('budget.bank.defaultAccountName')).slice(0, MAX_NAME);
}

// --------------------------------------------------------
// Liste und Auswahl
// --------------------------------------------------------

/** Klein, ohne Akzente: "Koeln" findet "Köln" nicht, "koln" schon - wie die Suche des Servers. */
function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase();
}

/** Die Institute, deren Name jedes Wort der Suche enthaelt. */
export function filterInstitutions(list: Institution[], query: string): Institution[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  return list.filter((entry) => {
    const name = fold(entry.name);
    return words.every((word) => name.includes(word));
  });
}

/** Vorbelegung (NFA-005): jedes waehlbare Konto, als neues Konto mit seinem Namen, geteilt. */
export function initialChoices(flow: ConnectFlow): AccountChoice[] {
  return flow.accounts.filter((a) => a.selectable).map((a) => ({
    ref: a.ref, take: true, target: 'new', newName: defaultAccountName(a), visibility: 'shared',
  }));
}

/** Was am Feld zu sagen ist, bevor etwas gesendet wird. */
export type ChoiceProblem = { ref: string | null; field: 'take' | 'name' | 'target'; message: string };

export function choiceProblems(choices: AccountChoice[]): ChoiceProblem[] {
  const taken = choices.filter((c) => c.take);
  if (!taken.length) return [{ ref: choices[0]?.ref ?? null, field: 'take', message: t('budget.bank.accountsRequired') }];
  const problems: ChoiceProblem[] = [];
  const used = new Set<number>();
  for (const choice of taken) {
    if (choice.target === 'new') {
      if (!choice.newName.trim()) problems.push({ ref: choice.ref, field: 'name', message: t('common.nameRequired') });
    } else if (used.has(choice.target)) {
      problems.push({ ref: choice.ref, field: 'target', message: t('budget.bank.targetTwice') });
    } else {
      used.add(choice.target);
    }
  }
  return problems;
}

/**
 * Der Rumpf fuer POST /budget/bank/flows/:id/complete. "Privat" geht nur mit
 * getrennten Budgets (FA-006); sonst wird es geteilt, wie der Dialog zeigt.
 */
export function completeBody(choices: AccountChoice[], privateAllowed: boolean) {
  return {
    accounts: choices.filter((c) => c.take).map((c) => ({
      ref: c.ref,
      target: c.target === 'new' ? { new_name: c.newName.trim().slice(0, MAX_NAME) } : { budget_account_id: c.target },
      visibility: privateAllowed && c.visibility === 'private' ? 'private' : 'shared',
    })),
  };
}

// --------------------------------------------------------
// Ruecksprung von der Bank
// --------------------------------------------------------

/** `bank_flow` und `bank_flow_error` aus der Adresse, nur in gueltiger Form. */
export function bankReturn(search: string): { flowId: string | null; error: string | null } {
  const params = new URLSearchParams(search || '');
  const flowId = params.get('bank_flow');
  const error = params.get('bank_flow_error');
  return {
    flowId: flowId && FLOW_ID.test(flowId) ? flowId : null,
    error: error && REASON.test(error) ? error : (error !== null ? 'bank_callback_invalid' : null),
  };
}

/** Die Adresse ohne die Ruecksprung-Angaben: ein Neuladen oeffnet den Dialog nicht ein zweites Mal. */
export function searchWithoutBankReturn(search: string): string {
  const params = new URLSearchParams(search || '');
  params.delete('bank_flow');
  params.delete('bank_flow_error');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

function forgetBankReturn() {
  const loc = globalThis.location;
  const hist = globalThis.history;
  if (!loc || typeof hist?.replaceState !== 'function') return;
  const search = searchWithoutBankReturn(loc.search);
  if (search === loc.search) return;
  const path = `${loc.pathname}${search}${loc.hash || ''}`;
  hist.replaceState({ ...(hist.state ?? {}), path }, '', path);
}

/** Die Weiterleitung zur Bank; ein Test setzt `go` auf eine Sonde. */
const bankNavigation = {
  go: (url: string) => { globalThis.location.assign(url); },
};

/** Nur eine Adresse ueber http(s) ist eine Weiterleitung, nichts anderes. */
export function safeRedirect(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

// --------------------------------------------------------
// Der Dialog
// --------------------------------------------------------

type Step = 'bank' | 'redirect' | 'accounts' | 'renew' | 'renewed';

type DialogState = {
  step: Step;
  loading: boolean;
  error: string | null;
  institutions: Institution[] | null;
  query: string;
  picked: string;
  flow: ConnectFlow | null;
  choices: AccountChoice[];
  busy: boolean;
  /** Erneuern (FA-023): der Vorgang und, nach dem Bestaetigen, sein Ergebnis. */
  renew?: RenewFlow | null;
  renewResult?: RenewResult | null;
};

function stepLine(step: Step): Markup {
  const key = step === 'bank' ? 'budget.bank.stepBank' : step === 'redirect' ? 'budget.bank.stepConsent' : 'budget.bank.stepAccounts';
  return html`<p class="budget-bank__step">${t(key)}</p>`;
}

function institutionList(s: DialogState): Markup {
  if (s.loading) return html`<li><p class="budget-bank__hint">${t('common.loading')}</p></li>`;
  const shown = filterInstitutions(s.institutions ?? [], s.query);
  if (!shown.length) return html`<li><p class="budget-bank__hint">${t('budget.bank.noInstitutions')}</p></li>`;
  return html`${shown.map((entry) => html`
    <li><label class="budget-bank__choice">
      <input type="radio" name="bank-institution" .value=${entry.name} ?checked=${entry.name === s.picked}>
      <span>${entry.name}</span>
    </label></li>`)}`;
}

function bankStep(s: DialogState): Markup {
  return html`
    ${stepLine('bank')}
    ${s.error ? html`<p class="form-error" role="alert">${s.error}</p>` : nothing}
    <div class="form-group">
      ${foreign(renderPageSearch({
        id: 'bank-search',
        label: t('budget.bank.searchLabel'),
        placeholder: t('budget.bank.searchPlaceholder'),
        value: s.query,
        clearLabel: t('common.searchClear'),
      }))}
    </div>
    <fieldset class="budget-bank__group form-group">
      <legend class="form-label">${t('budget.bank.institutionsLabel')}</legend>
      <ul class="budget-bank__list" id="bank-institutions">${institutionList(s)}</ul>
    </fieldset>
    <p class="budget-bank__hint">${t('budget.bank.consentHint')}</p>`;
}

function redirectStep(s: DialogState): Markup {
  return html`
    ${stepLine('redirect')}
    <p role="status">${t('budget.bank.redirecting', { bank: s.picked })}</p>`;
}

function visibilityGroup(choice: AccountChoice, privateAllowed: boolean): Markup {
  const hintId = `bank-vis-hint-${choice.ref}`;
  return html`
    <fieldset class="budget-bank__group form-group">
      <legend class="form-label">${t('budget.bank.visibilityLabel')}</legend>
      <label class="budget-bank__choice">
        <input type="radio" name="bank-vis-${choice.ref}" value="shared" data-visibility="${choice.ref}" ?checked=${choice.visibility !== 'private' || !privateAllowed}>
        <span>${t('budget.bank.visibilityShared')}</span>
      </label>
      <label class="budget-bank__choice">
        <input type="radio" name="bank-vis-${choice.ref}" value="private" data-visibility="${choice.ref}"
               ?checked=${privateAllowed && choice.visibility === 'private'} ?disabled=${!privateAllowed}
               aria-describedby=${privateAllowed ? nothing : hintId}>
        <span>${t('budget.bank.visibilityPrivate')}</span>
      </label>
      ${privateAllowed ? nothing : html`<p class="budget-bank__hint" id="${hintId}">${t('budget.bank.privateNeedsPersonal')}</p>`}
    </fieldset>`;
}

function accountFieldset(account: FlowAccount, choice: AccountChoice, flow: ConnectFlow): Markup {
  const ref = choice.ref;
  return html`
    <fieldset class="budget-bank__account">
      <legend>${accountLabel(account)}</legend>
      <label class="budget-bank__choice">
        <input type="checkbox" id="bank-take-${ref}" data-take="${ref}" ?checked=${choice.take}>
        <span>${t('budget.bank.takeAccount')}</span>
      </label>
      <div data-details="${ref}" ?hidden=${!choice.take}>
        <div class="form-group">
          <label class="form-label" for="bank-target-${ref}">${t('budget.bank.targetLabel')}</label>
          <select class="form-input" id="bank-target-${ref}" data-target="${ref}">
            <option value="new" ?selected=${choice.target === 'new'}>${t('budget.bank.targetNew')}</option>
            ${flow.budget_accounts.map((b) => html`<option value="${b.id}" ?selected=${choice.target === b.id}>${b.name}</option>`)}
          </select>
        </div>
        <div class="form-group" data-new-name="${ref}" ?hidden=${choice.target !== 'new'}>
          <label class="form-label" for="bank-name-${ref}">${t('budget.bank.newNameLabel')}</label>
          <input type="text" class="form-input" id="bank-name-${ref}" data-name="${ref}" maxlength="${MAX_NAME}" .value=${choice.newName}>
        </div>
        ${visibilityGroup(choice, flow.private_allowed === true)}
      </div>
    </fieldset>`;
}

function accountsStep(s: DialogState): Markup {
  const flow = s.flow!;
  const blocked = flow.accounts.filter((a) => !a.selectable);
  const byRef = new Map(flow.accounts.map((a) => [a.ref, a]));
  return html`
    ${stepLine('accounts')}
    ${s.error ? html`<p class="form-error" role="alert">${s.error}</p>` : nothing}
    <p class="budget-bank__hint">${t('budget.bank.grantedAt', { bank: flow.institution })}</p>
    ${s.choices.length ? nothing : html`<p>${t('budget.bank.noSelectableAccounts')}</p>`}
    ${s.choices.map((choice) => accountFieldset(byRef.get(choice.ref)!, choice, flow))}
    ${blocked.map((account) => html`
      <div class="budget-bank__account" data-blocked="${account.ref}">
        <p><strong>${accountLabel(account)}</strong></p>
        <p class="budget-bank__hint">${notSelectableText(account.reason)}</p>
      </div>`)}`;
}

/** Name und gekuerzte IBAN eines Kontos der Verbindung. */
function renewAccountLabel(account: RenewFlow['accounts'][number]): string {
  return accountLabel({ name: account.name, iban_last4: account.iban_last4 });
}

/**
 * Erneuern, vor dem Bestaetigen: je Konto der Verbindung, ob die Bank es
 * wieder freigegeben hat (FA-023). Ein Konto ohne Freigabe bleibt verbunden,
 * ruft aber nichts mehr ab.
 */
function renewStep(s: DialogState): Markup {
  const flow = s.renew!;
  return html`
    ${s.error ? html`<p class="form-error" role="alert">${s.error}</p>` : nothing}
    <p class="budget-bank__hint">${t('budget.bank.renewIntro', { bank: flow.institution })}</p>
    <ul class="budget-bank__results" id="bank-renew-accounts">
      ${flow.accounts.map((a) => html`
        <li class="budget-bank__result" data-renew-account="${a.account_id}">
          <p><strong>${renewAccountLabel(a)}</strong></p>
          <p class="budget-bank__hint">${t(a.granted ? 'budget.bank.renewGranted' : 'budget.bank.renewNotGranted')}</p>
        </li>`)}
    </ul>`;
}

/** Erneuern, nach dem Bestaetigen: welche Konten wieder freigegeben sind und welche nicht. */
function renewedStep(s: DialogState): Markup {
  const flow = s.renew!;
  const result = s.renewResult ?? { connection_id: flow.connection_id, renewed: [], not_granted: [] };
  const names = (ids: number[]) => flow.accounts.filter((a) => ids.includes(a.account_id)).map(renewAccountLabel).join(', ');
  return html`
    <p role="status" tabindex="-1" data-renewed="${flow.connection_id}">${t('budget.bank.renewDone', { bank: flow.institution })}</p>
    ${result.renewed.length ? html`<p data-renewed-accounts>${t('budget.bank.renewedList', { accounts: names(result.renewed) })}</p>` : nothing}
    ${result.not_granted.length ? html`<p class="form-error" data-not-granted-accounts>${t('budget.bank.notGrantedList', { accounts: names(result.not_granted) })}</p>` : nothing}`;
}

/** Der Inhalt des Dialogs zum Zustand; exportiert fuer test:bank-ui. */
export function connectViewMarkup(s: DialogState): Markup {
  if (s.step === 'renew' && s.renew) return renewStep(s);
  if (s.step === 'renewed' && s.renew) return renewedStep(s);
  if (s.step === 'redirect') return redirectStep(s);
  if (s.step === 'accounts' && s.flow) return accountsStep(s);
  return bankStep(s);
}

function primaryLabel(s: DialogState): string {
  if (s.step === 'renew') return t('budget.bank.renew');
  return s.step === 'accounts' ? t('budget.bank.complete') : t('budget.bank.continueToBank');
}

/** Liest die Auswahl aus den Feldern des Schritts 3. */
function readChoiceFields(view: HTMLElement | null, choices: AccountChoice[]) {
  for (const choice of choices) {
    const take = view?.querySelector<HTMLInputElement>(`[data-take="${choice.ref}"]`);
    const target = view?.querySelector<HTMLSelectElement>(`[data-target="${choice.ref}"]`);
    const name = view?.querySelector<HTMLInputElement>(`[data-name="${choice.ref}"]`);
    const visibility = view?.querySelector<HTMLInputElement>(`[data-visibility="${choice.ref}"]:checked`);
    if (take) choice.take = take.checked;
    if (target) choice.target = target.value === 'new' ? 'new' : Number(target.value);
    if (name) choice.newName = name.value;
    if (visibility) choice.visibility = visibility.value === 'private' ? 'private' : 'shared';
  }
}

/** Das Ergebnis des Erneuerns aus der Antwort des Servers. */
function renewResultOf(data: Record<string, unknown> | null | undefined, flow: RenewFlow): RenewResult {
  const ids = (value: unknown) => (Array.isArray(value) ? value.map(Number) : []);
  return {
    connection_id: Number(data?.connection_id ?? flow.connection_id),
    renewed: ids(data?.renewed),
    not_granted: ids(data?.not_granted),
  };
}

/** Aenderung eines Feldes im Dialog: Ein- und Ausblenden am Ort, dann die Auswahl lesen. */
function onViewChange(event: Event, view: HTMLElement | null, s: DialogState) {
  const target = event.target as HTMLInputElement;
  if (target.name === 'bank-institution') { s.picked = target.value; return; }
  // Ein Neuzeichnen naehme dem Haken oder der Auswahl den Fokus.
  if (target.dataset.take !== undefined) {
    const details = view?.querySelector<HTMLElement>(`[data-details="${target.dataset.take}"]`);
    if (details) details.hidden = !target.checked;
  } else if (target.dataset.target !== undefined) {
    const group = view?.querySelector<HTMLElement>(`[data-new-name="${target.dataset.target}"]`);
    if (group) group.hidden = target.value !== 'new';
  }
  readChoiceFields(view, s.choices);
}

function mountConnectDialog(body: HTMLElement) {
  draw(body, html`
    <div id="bank-connect-view"></div>
    <div class="modal-panel__footer">
      <button type="button" class="btn btn--secondary" id="bank-connect-cancel">${t('common.cancel')}</button>
      <button type="button" class="btn btn--primary" id="bank-connect-primary">${t('budget.bank.continueToBank')}</button>
    </div>`);
}

/** Der Titel des offenen Dialogs, wenn sich zeigt, dass es ein Erneuern ist. */
function renameDialog(panel: HTMLElement | null, title: string) {
  const heading = panel?.querySelector('.modal-panel__title');
  if (heading) heading.textContent = title;
}

/** Nach dem Erneuern zeigt die Seite die neuen Zustaende. */
function reloadAfterRenewal() {
  Promise.all([loadAccounts(), loadBankConnections()]).then(() => { budgetHooks.renderBody!(); refocusAfterRender(); });
}

/**
 * Das Suchfeld (renderPageSearch) entsteht mit Schritt 1 neu; verdrahtet
 * wird jedes einmal. Die Suche zeichnet nur die Liste neu: das Feld behaelt
 * Fokus und Cursor.
 */
function wireInstitutionSearch(view: HTMLElement | null, s: DialogState) {
  const input = view?.querySelector<HTMLInputElement>('#bank-search');
  if (!view || !input || input.dataset.wired) return;
  input.dataset.wired = '1';
  wirePageSearch(view, {
    id: 'bank-search',
    delay: 0,
    onQuery: (query: string) => {
      s.query = query;
      const list = view.querySelector<HTMLElement>('#bank-institutions');
      if (list) draw(list, institutionList(s));
    },
  });
}

type OpenOptions = {
  /** Ruecksprung mit Vorgang: gleich zu Schritt 3. */
  flowId?: string | null;
  /** Ruecksprung mit Absage: Schritt 1 mit dem Satz dazu. */
  error?: string | null;
};

/**
 * Oeffnet "Bankkonto verbinden". Der Dialog geht sofort auf; die Liste der
 * Sparkassen oder der Vorgang laedt darin.
 */
export function openBankConnect({ flowId = null, error = null }: OpenOptions = {}) {
  const s: DialogState = {
    step: flowId ? 'accounts' : 'bank',
    loading: true,
    error: error ? bankFlowError(error) : null,
    institutions: null,
    query: '',
    picked: '',
    flow: null,
    choices: [],
    busy: false,
    renew: null,
    renewResult: null,
  };
  let openFlowId: string | null = flowId;
  let view: HTMLElement | null = null;
  let primary: HTMLButtonElement | null = null;
  let panelEl: HTMLElement | null = null;
  let renewedChanged = false;

  const paint = () => {
    if (view) draw(view, connectViewMarkup(s));
    if (primary) {
      primary.textContent = primaryLabel(s);
      primary.hidden = s.step === 'redirect' || s.step === 'renewed' || (s.step === 'accounts' && (!s.flow || !s.choices.length));
      primary.setAttribute('aria-busy', String(s.busy));
    }
    wireInstitutionSearch(view, s);
  };

  /** Neuer Schritt: neu zeichnen, der Fokus geht in sein erstes Feld (dialog-focus.ts). */
  const enterStep = () => {
    paint();
    if (panelEl) focusFirstField(panelEl);
  };

  const loadInstitutions = async () => {
    s.loading = true;
    paint();
    try {
      const res = await api.get('/budget/bank/institutions');
      if (!handle.isOpen()) return;
      s.institutions = Array.isArray(res.data) ? res.data : [];
    } catch (err) {
      if (!handle.isOpen()) return;
      s.institutions = [];
      s.error = bankFlowError(err);
    }
    s.loading = false;
    paint();
  };
  const showBankStep = (message: string | null) => {
    openFlowId = null;
    s.step = 'bank';
    s.flow = null;
    s.choices = [];
    s.error = message;
    enterStep();
    if (s.institutions === null) loadInstitutions();
  };

  const loadFlow = async (id: string) => {
    s.loading = true;
    paint();
    try {
      const res = await api.get(`/budget/bank/flows/${id}`);
      if (!handle.isOpen()) return;
      s.loading = false;
      if (res.data?.kind === 'renew') {
        Object.assign(s, { renew: res.data as RenewFlow, step: 'renew' });
        renameDialog(panelEl, t('budget.bank.renew'));
        enterStep();
        return;
      }
      s.flow = res.data as ConnectFlow;
      s.choices = initialChoices(s.flow);
      enterStep();
    } catch (err) {
      if (!handle.isOpen()) return;
      s.loading = false;
      showBankStep(bankFlowError(err));
    }
  };

  const goToBank = async () => {
    const picked = view?.querySelector<HTMLInputElement>('input[name="bank-institution"]:checked')?.value ?? s.picked;
    if (!picked) {
      reportFieldErrors([[view?.querySelector('input[name="bank-institution"]') ?? view?.querySelector('#bank-search'), t('budget.bank.pickBank')]]);
      return;
    }
    s.picked = picked;
    s.busy = true;
    s.error = null;
    paint();
    try {
      const res = await api.post('/budget/bank/flows', { institution: picked, kind: 'connect' });
      if (!handle.isOpen()) return;
      const target = safeRedirect(res.data?.redirect_to);
      if (!target) throw new Error('no redirect');
      s.step = 'redirect';
      s.busy = false;
      enterStep();
      bankNavigation.go(target);
    } catch (err) {
      if (!handle.isOpen()) return;
      s.busy = false;
      s.error = bankFlowError(err);
      paint();
    }
  };

  const completeRenewal = async () => {
    const id = openFlowId;
    if (!id || !s.renew) return;
    Object.assign(s, { busy: true, error: null });
    paint();
    try {
      const res = await api.post(`/budget/bank/flows/${id}/complete`, {});
      openFlowId = null; // verbraucht: das Schliessen loescht nichts mehr
      if (!handle.isOpen()) return;
      Object.assign(s, { renewResult: renewResultOf(res.data, s.renew), step: 'renewed', busy: false });
      paint();
      renewedChanged = true;
      panelEl?.querySelector<HTMLElement>('[data-renewed]')?.focus();
    } catch (err) {
      if (!handle.isOpen()) return;
      Object.assign(s, { busy: false, error: bankFlowError(err) });
      paint();
    }
  };

  const complete = async () => {
    if (s.step === 'renew') { await completeRenewal(); return; }
    readChoiceFields(view, s.choices);
    const problems = choiceProblems(s.choices);
    if (problems.length) {
      reportFieldErrors(problems.map((p) => {
        const selector = p.field === 'take' ? `[data-take="${p.ref}"]` : p.field === 'name' ? `[data-name="${p.ref}"]` : `[data-target="${p.ref}"]`;
        return [view?.querySelector(selector), p.message];
      }));
      return;
    }
    const id = openFlowId;
    if (!id || !s.flow) return;
    s.busy = true;
    s.error = null;
    paint();
    try {
      const res = await api.post(`/budget/bank/flows/${id}/complete`, completeBody(s.choices, s.flow.private_allowed === true));
      openFlowId = null; // verbraucht: das Schliessen loescht nichts mehr
      if (!handle.isOpen()) return;
      await handle.close({ force: true });
      showToast(t('budget.bank.connected'), 'success');
      await reloadAfterSave(() => loadAccounts());
      budgetHooks.renderBody!();
      refocusAfterRender();
      // Die Erstuebernahme laeuft schon (B5 startet sie); ihr Fortschritt.
      const jobId = typeof res.data?.job_id === 'string' ? res.data.job_id : null;
      if (jobId) openBankSync({ jobId });
    } catch (err) {
      if (!handle.isOpen()) return;
      s.busy = false;
      s.error = bankFlowError(err);
      paint();
      view?.querySelector<HTMLElement>('.form-error')?.scrollIntoView?.({ block: 'nearest' });
    }
  };

  const handle = openModal({
    title: t('budget.bank.connect'),
    size: 'sm',
    dirtyGuard: false,
    mount: mountConnectDialog,
    onSave(panel: HTMLElement) {
      panelEl = panel;
      view = panel.querySelector<HTMLElement>('#bank-connect-view');
      primary = panel.querySelector<HTMLButtonElement>('#bank-connect-primary');
      panel.querySelector('#bank-connect-cancel')?.addEventListener('click', () => { handle.close({ force: true }); });
      primary?.addEventListener('click', () => {
        if (s.busy || s.loading) return;
        if (s.step === 'bank') goToBank();
        else if (s.step === 'accounts' || s.step === 'renew') complete();
      });
      view?.addEventListener('change', (event) => onViewChange(event, view, s));
      paint();
    },
    onClose() {
      // Abbrechen: ein offener Vorgang wird geloescht, die Freigabe beim
      // Dienst mit ihm (FA-002). Ohne Erfolg bleibt nichts zu tun.
      const id = openFlowId;
      openFlowId = null;
      if (id) api.delete(`/budget/bank/flows/${id}`).catch(() => {});
      if (renewedChanged) reloadAfterRenewal();
    },
  });

  if (flowId) loadFlow(flowId);
  else loadInstitutions();
  return handle;
}

/**
 * Der Ruecksprung von der Bank (`?tab=accounts&bank_flow=<id>` oder
 * `&bank_flow_error=<reason>`): oeffnet Schritt 3 oder Schritt 1 mit dem Grund
 * und nimmt die Angaben aus der Adresse. Ohne Ruecksprung tut es nichts.
 */
export function resumeBankFlow(search: string, readOnly: boolean): boolean {
  const { flowId, error } = bankReturn(search);
  if (!flowId && !error) return false;
  forgetBankReturn();
  if (readOnly) return false;
  openBankConnect({ flowId, error: flowId ? null : error });
  return true;
}

/**
 * "Freigabe erneuern" (FA-023): legt den Erneuerungsvorgang der eigenen
 * Verbindung an und leitet zur Sparkasse weiter. Der Ruecksprung landet in
 * resumeBankFlow() und zeigt die wieder freigegebenen Konten. Gibt true
 * zurueck, wenn weitergeleitet wird; sonst steht ein Satz als Meldung da.
 */
export async function startRenewal(connectionId: number): Promise<boolean> {
  try {
    const res = await api.post('/budget/bank/flows', { kind: 'renew', connection_id: connectionId });
    const target = safeRedirect(res.data?.redirect_to);
    if (!target) throw new Error('no redirect');
    bankNavigation.go(target);
    return true;
  } catch (err) {
    showToast(bankFlowError(err), 'danger');
    return false;
  }
}
