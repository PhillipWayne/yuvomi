/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 *
 * Regeln fuer Kategorien (B14, FA-012, FA-014, FA-015, NFA-002, NFA-012): die
 * Regelliste der Person (GET /budget/bank/rules) mit Anlegen, Bearbeiten,
 * Loeschen und Sortieren. Die erste passende Regel ordnet eine neue
 * Bankbuchung zu, darum zaehlt die Reihenfolge: der Griff ganz rechts folgt dem
 * Muster der Kategorieverwaltung (Ziehen oder Pfeil hoch/runter am Griff,
 * dieselben Texte, dieselbe Ansage). Ungueltige Regeln (Kategorie oder
 * Unterkategorie geloescht) stehen mit Kennzeichen in der Liste. Eingaben
 * werden hier geprueft und am Feld gemeldet; was der Server ablehnt, steht am
 * Feld, das er nennt (`params.field`). Nach dem Speichern nennt der Dialog die
 * Zahl passender „Nicht zugeordnet“-Buchungen und bietet an, sie sofort
 * zuzuordnen (POST .../apply). Saetze gehoeren der Oberflaeche: der Server
 * nennt nur `reason`.
 */

import { api } from '/api.js';
import { html, nothing } from 'lit-html';
import { repeat } from 'lit-html/directives/repeat.js';
import { openModal } from '/components/modal.js';
import { focusWithFallback, refocusAfterRender } from '/components/dialog-focus.ts';
import { t } from '/i18n.js';
import { draw, foreign } from '/utils/lit-draw.ts';
import type { Markup } from '/utils/lit-draw.ts';
import { errorSentence } from '/utils/friendly-error.ts';
import { makeSortable } from '/utils/sortable.ts';
import { renderPageSearch, wirePageSearch } from '/utils/page-search.ts';
import { showToast } from '/utils/toast-show.ts';
import { budgetHooks } from '../state.ts';
import { readOnly } from '../read-only.ts';
import { loadAccounts, reloadMonth } from '../data.ts';
import {
  categoryLabel, expenseCategories, getSubcategories, incomeCategories, subcategoryLabel,
} from '../categories.ts';
import type { BudgetEntry } from '../types.ts';

const TERM_MIN = 2;
const TERM_MAX = 100;

type RuleField = 'merchant' | 'remittance' | 'both';
type DraftKey = 'term' | 'field' | 'category' | 'subcategory';

export type Rule = {
  id: number; term: string; field: string; category: string; subcategory: string; sort_order: number; valid: boolean;
};
export type RuleDraft = { term: string; field: string; category: string; subcategory: string };
export type RuleErrors = Partial<Record<DraftKey, string>>;

type FormState = { id: number | null; draft: RuleDraft; errors: RuleErrors; busy: boolean; failure: string | null };
type Offer = { ruleId: number; term: string; matches: number; busy: boolean; failure: string | null };

/** Alles, was der Dialog zeigt; `form` und `offer` schliessen einander aus. */
export type RulesView = {
  rules: Rule[];
  query: string;
  loaded: boolean;
  failure: string | null;
  form: FormState | null;
  offer: Offer | null;
  /** Die Rueckfrage zum Loeschen steht im Dialog selbst (kein Stapeln von Dialogen). */
  confirm?: { id: number; term: string; busy: boolean } | null;
};

const FIELD_LABELS: Array<[RuleField, string]> = [
  ['merchant', 'budget.bank.ruleFieldMerchant'],
  ['remittance', 'budget.bank.ruleFieldRemittance'],
  ['both', 'budget.bank.ruleFieldBoth'],
];
const FIELD_KEYS = new Map<string, string>(FIELD_LABELS);

/** Grund des Servers -> Feld und Satz (`SERVER_FIELDS`: test:bank-ui haelt es deckungsgleich mit dem Server). */
const REASON_FIELDS = new Map<string, [DraftKey, string]>([
  ['bank_rule_term_invalid', ['term', 'budget.bank.ruleErrorTerm']],
  ['bank_rule_field_invalid', ['field', 'budget.bank.ruleErrorField']],
  ['bank_rule_category_invalid', ['category', 'budget.bank.ruleErrorCategory']],
  ['bank_rule_subcategory_invalid', ['subcategory', 'budget.bank.ruleErrorSubcategory']],
]);

/** Der Entwurf einer leeren Regel. */
function emptyDraft(): RuleDraft {
  return { term: '', field: 'merchant', category: '', subcategory: '' };
}

/**
 * Der Entwurf „Regel aus dieser Buchung“: der Haendler (auf 100 Zeichen
 * begrenzt, vom Nutzer kuerzbar) und die Kategorie samt Unterkategorie der
 * Buchung. Sammelposten (`__unassigned__`, `__private__`, `__none__`) sind
 * keine Wahl und bleiben leer.
 */
export function ruleDraftFromEntry(entry: Partial<Pick<BudgetEntry, 'merchant' | 'category' | 'subcategory'>>): RuleDraft {
  const real = (key: string | null | undefined) => (key && !key.startsWith('__') ? key : '');
  const category = real(entry.category);
  return {
    term: String(entry.merchant ?? '').normalize('NFC').trim().slice(0, TERM_MAX),
    field: 'merchant',
    category,
    subcategory: category ? real(entry.subcategory) : '',
  };
}

/** Die Pruefung vor dem Speichern: Feld -> Schluessel des Satzes. Leer heisst gueltig. */
export function ruleProblems(draft: RuleDraft): RuleErrors {
  const errors: RuleErrors = {};
  const term = draft.term.normalize('NFC').trim();
  if (term.length < TERM_MIN || term.length > TERM_MAX) errors.term = 'budget.bank.ruleErrorTerm';
  if (!FIELD_KEYS.has(draft.field)) errors.field = 'budget.bank.ruleErrorField';
  if (!draft.category) errors.category = 'budget.bank.ruleErrorCategory';
  else if (draft.subcategory && !getSubcategories(draft.category).some((s) => s.key === draft.subcategory)) {
    errors.subcategory = 'budget.bank.ruleErrorSubcategory';
  }
  return errors;
}

/** Die Absage des Servers: das genannte Feld mit seinem Satz, sonst ein allgemeiner Satz. */
export function ruleFailure(err: unknown): { field: DraftKey | null; key: string | null; message: string } {
  const reason = (err as { data?: { reason?: string } } | null)?.data?.reason;
  const known = reason ? REASON_FIELDS.get(reason) : undefined;
  if (known) return { field: known[0], key: known[1], message: t(known[1]) };
  return { field: null, key: null, message: errorSentence(err, 'budget.bank.rulesFailed') };
}

/** Die Regeln, die zur Suche passen (Suchbegriff, Kategorie, Unterkategorie; ohne Gross/Klein). */
export function visibleRules(rules: Rule[], query: string): Rule[] {
  const needle = query.normalize('NFC').trim().toLocaleLowerCase();
  if (!needle) return rules;
  return rules.filter((rule) => [rule.term, categoryLabel(rule.category), rule.subcategory ? subcategoryLabel(rule.subcategory) : '']
    .some((text) => text.normalize('NFC').toLocaleLowerCase().includes(needle)));
}

function categoryOptions(selected: string): Markup {
  const group = (label: string, list: Array<{ key: string }>) => (list.length ? html`
    <optgroup label="${label}">${list.map((c) => html`<option value="${c.key}" ?selected=${c.key === selected}>${categoryLabel(c.key)}</option>`)}</optgroup>` : nothing);
  return html`
    <option value="" disabled ?selected=${!selected}>${t('budget.categoryPlaceholder')}</option>
    ${group(t('budget.expenses'), expenseCategories())}
    ${group(t('budget.income'), incomeCategories())}`;
}

function fieldError(id: string, message: string | undefined): Markup {
  return message ? html`<p class="form-field__error" id="${id}" role="alert">${message}</p>` : nothing;
}

/** Das Formular einer Regel; Fehler stehen am Feld und sind per aria-describedby verknuepft. */
export function ruleFormMarkup(form: FormState): Markup {
  const { draft, errors } = form;
  const subs = draft.category ? getSubcategories(draft.category) : [];
  const attrs = (key: DraftKey) => ({ invalid: errors[key] ? 'true' : 'false', described: errors[key] ? `bank-rule-${key}-error` : undefined });
  return html`
    <form id="bank-rule-form" novalidate>
      <h3 class="form-section-title">${t(form.id ? 'budget.bank.rulesEditTitle' : 'budget.bank.rulesNewTitle')}</h3>
      <div class="form-group">
        <label class="form-label" for="bank-rule-term">${t('budget.bank.ruleTerm')}</label>
        <input class="form-input" id="bank-rule-term" name="term" type="text" maxlength="${TERM_MAX * 2}" autocomplete="off"
          .value=${draft.term} aria-invalid="${attrs('term').invalid}" aria-describedby="${attrs('term').described ?? 'bank-rule-term-hint'}">
        <p class="budget-bank__hint" id="bank-rule-term-hint">${t('budget.bank.ruleTermHint')}</p>
        ${fieldError('bank-rule-term-error', errors.term ? t(errors.term) : undefined)}
      </div>
      <div class="form-group">
        <label class="form-label" for="bank-rule-field">${t('budget.bank.ruleField')}</label>
        <select class="form-input" id="bank-rule-field" name="field" aria-invalid="${attrs('field').invalid}" aria-describedby="${attrs('field').described ?? nothing}">
          ${FIELD_LABELS.map(([value, key]) => html`<option value="${value}" ?selected=${draft.field === value}>${t(key)}</option>`)}
        </select>
        ${fieldError('bank-rule-field-error', errors.field ? t(errors.field) : undefined)}
      </div>
      <div class="form-group">
        <label class="form-label" for="bank-rule-category">${t('budget.bank.ruleCategory')}</label>
        <select class="form-input" id="bank-rule-category" name="category" aria-invalid="${attrs('category').invalid}" aria-describedby="${attrs('category').described ?? nothing}">
          ${categoryOptions(draft.category)}
        </select>
        ${fieldError('bank-rule-category-error', errors.category ? t(errors.category) : undefined)}
      </div>
      ${subs.length ? html`
      <div class="form-group">
        <label class="form-label" for="bank-rule-subcategory">${t('budget.bank.ruleSubcategory')}</label>
        <select class="form-input" id="bank-rule-subcategory" name="subcategory" aria-invalid="${attrs('subcategory').invalid}" aria-describedby="${attrs('subcategory').described ?? nothing}">
          <option value="" ?selected=${!draft.subcategory}>${t('budget.bank.ruleSubcategoryNone')}</option>
          ${subs.map((s) => html`<option value="${s.key}" ?selected=${draft.subcategory === s.key}>${subcategoryLabel(s.key)}</option>`)}
        </select>
        ${fieldError('bank-rule-subcategory-error', errors.subcategory ? t(errors.subcategory) : undefined)}
      </div>` : nothing}
      ${form.failure ? html`<p class="form-error" role="alert">${form.failure}</p>` : nothing}
      <div class="modal-panel__footer">
        <button type="button" class="btn btn--secondary" data-rule-cancel>${t('common.cancel')}</button>
        <button type="submit" class="btn btn--primary" id="bank-rule-save" ?disabled=${form.busy}>${t('common.save')}</button>
      </div>
    </form>`;
}

/** Das Angebot nach dem Speichern: Anzahl passender „Nicht zugeordnet“-Buchungen. */
export function ruleOfferMarkup(offer: Offer): Markup {
  return html`
    <div class="budget-bank__offer" id="bank-rule-offer" tabindex="-1">
      <p role="status">${t('budget.bank.ruleSaved')} ${offer.matches > 0
    ? t('budget.bank.ruleMatches', { count: offer.matches })
    : t('budget.bank.ruleNoMatches')}</p>
      ${offer.failure ? html`<p class="form-error" role="alert">${offer.failure}</p>` : nothing}
      <div class="modal-panel__footer">
        <button type="button" class="btn btn--secondary" data-rule-later>${offer.matches > 0 ? t('budget.bank.ruleApplyLater') : t('common.close')}</button>
        ${offer.matches > 0 ? html`<button type="button" class="btn btn--primary" data-rule-apply="${offer.ruleId}" ?disabled=${offer.busy}>${t('budget.bank.ruleApply')}</button>` : nothing}
      </div>
    </div>`;
}

function ruleRow(rule: Rule, position: number, total: number): Markup {
  const handle = `${t('shopping.reorderHandle', { name: rule.term })}, ${t('shopping.reorderPosition', { index: position, total })}`;
  const where = rule.category ? [categoryLabel(rule.category), rule.subcategory ? subcategoryLabel(rule.subcategory) : ''].filter(Boolean).join(' › ') : '';
  return html`
    <li class="budget-bank__rule${rule.valid ? '' : ' budget-bank__rule--invalid'}" data-rule-id="${rule.id}">
      <div class="budget-bank__rule-text">
        <strong>${rule.term}</strong>
        <span class="budget-bank__hint">${t(FIELD_KEYS.get(rule.field) ?? 'budget.bank.ruleFieldBoth')} · ${where}</span>
        ${rule.valid ? nothing : html`<span class="badge badge--danger" data-rule-invalid title="${t('budget.bank.ruleInvalidHint')}">${t('budget.bank.ruleInvalid')}</span>
        <span class="sr-only">${t('budget.bank.ruleInvalidHint')}</span>`}
      </div>
      <button type="button" class="row-action" data-rule-edit="${rule.id}" aria-label="${t('budget.bank.ruleEdit', { term: rule.term })}">
        <i data-lucide="pencil" class="icon-md" aria-hidden="true"></i>
      </button>
      <button type="button" class="row-action" data-rule-delete="${rule.id}" aria-label="${t('budget.bank.ruleDelete', { term: rule.term })}">
        <i data-lucide="trash-2" class="icon-md" aria-hidden="true"></i>
      </button>
      <button type="button" class="row-action list-row__drag" data-reorder-handle aria-label="${handle}" title="${t('shopping.reorderHandleHint')}">
        <i data-lucide="grip-vertical" class="icon-md" aria-hidden="true"></i>
      </button>
    </li>`;
}

/** Die Regelliste mit Suchfeld; die Reihenfolge laesst sich nur ohne Suche aendern. */
export function ruleListMarkup(view: RulesView): Markup {
  const shown = visibleRules(view.rules, view.query);
  let body: Markup;
  if (!view.loaded) body = nothing;
  else if (!view.rules.length) body = html`<p class="budget-bank__hint">${t('budget.bank.rulesEmpty')}</p>`;
  else if (!shown.length) body = html`<p class="budget-bank__hint" role="status">${t('budget.bank.rulesNoHit')}</p>`;
  else {
    body = html`<ul class="budget-bank__rules" id="bank-rules-list">${repeat(shown, (r) => r.id, (r) => {
      const index = view.rules.findIndex((x) => x.id === r.id);
      return ruleRow(r, index + 1, view.rules.length);
    })}</ul>`;
  }
  return html`
    <p class="budget-bank__hint">${t('budget.bank.rulesIntro')}</p>
    ${view.failure ? html`<p class="form-error" role="alert">${view.failure}</p>` : nothing}
    ${body}
    <div class="modal-panel__footer">
      <button type="button" class="btn btn--secondary" data-rule-close>${t('common.close')}</button>
      <button type="button" class="btn btn--primary" data-rule-add><i data-lucide="plus" class="icon-sm" aria-hidden="true"></i>${t('budget.bank.rulesAdd')}</button>
    </div>`;
}

/** Die Rueckfrage vor dem Loeschen einer Regel. */
export function ruleConfirmMarkup(confirm: { term: string; busy: boolean }): Markup {
  return html`
    <div class="budget-bank__offer" id="bank-rule-confirm" role="alertdialog" aria-labelledby="bank-rule-confirm-title" tabindex="-1">
      <p id="bank-rule-confirm-title"><strong>${t('budget.bank.ruleDeleteTitle', { term: confirm.term })}</strong></p>
      <p class="budget-bank__hint">${t('budget.bank.ruleDeleteDetail')}</p>
      <div class="modal-panel__footer">
        <button type="button" class="btn btn--secondary" data-rule-delete-cancel>${t('common.cancel')}</button>
        <button type="button" class="btn btn--danger" data-rule-delete-yes ?disabled=${confirm.busy}>${t('common.delete')}</button>
      </div>
    </div>`;
}

/** Was der Dialog gerade zeigt; exportiert fuer test:bank-ui. */
function rulesViewMarkup(view: RulesView): Markup {
  if (view.confirm) return ruleConfirmMarkup(view.confirm);
  if (view.offer) return ruleOfferMarkup(view.offer);
  if (view.form) return ruleFormMarkup(view.form);
  return ruleListMarkup(view);
}

type RulesActions = {
  closeDialog: () => void;
  showForm: (id: number | null) => void;
  closeForm: () => void;
  remove: (id: number) => void;
  cancelRemove: () => void;
  confirmRemove: () => Promise<void>;
  applyOffer: () => Promise<void>;
  submit: () => Promise<void>;
  paint: (focus?: string) => void;
  move: (id: number, delta: number) => void;
};

/** Die Ereignisse des Dialogs: Klicks, Eingaben und die Pfeiltasten am Griff. */
function wireRulesHost(host: HTMLElement, view: RulesView, act: RulesActions) {
  host.addEventListener('click', (event) => {
    const target = event.target as Element;
    const pick = (selector: string) => target.closest<HTMLElement>(selector);
    const edit = pick('[data-rule-edit]');
    const del = pick('[data-rule-delete]');
    if (edit) act.showForm(Number(edit.dataset.ruleEdit));
    else if (del) act.remove(Number(del.dataset.ruleDelete));
    else if (pick('[data-rule-delete-cancel]')) act.cancelRemove();
    else if (pick('[data-rule-delete-yes]')) void act.confirmRemove();
    else if (pick('[data-rule-add]')) act.showForm(null);
    else if (pick('[data-rule-cancel]')) act.closeForm();
    else if (pick('[data-rule-apply]')) void act.applyOffer();
    else if (pick('[data-rule-later]')) { view.offer = null; act.paint('[data-rule-add]'); }
    else if (pick('[data-rule-close]')) act.closeDialog();
  });
  host.addEventListener('submit', (event) => { event.preventDefault(); void act.submit(); });
  host.addEventListener('input', (event) => {
    const el = event.target as HTMLInputElement;
    if (el.id === 'bank-rule-term' && view.form) view.form.draft.term = el.value;
  });
  host.addEventListener('change', (event) => {
    const el = event.target as HTMLSelectElement;
    const form = view.form;
    if (!form) return;
    if (el.id === 'bank-rule-field') form.draft.field = el.value;
    else if (el.id === 'bank-rule-subcategory') form.draft.subcategory = el.value;
    else if (el.id === 'bank-rule-category') {
      form.draft.category = el.value;
      form.draft.subcategory = '';
      delete form.errors.category;
      act.paint('#bank-rule-category');
    }
  });
  host.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const grip = (event.target as Element).closest?.('[data-reorder-handle]');
    const row = grip?.closest<HTMLElement>('[data-rule-id]');
    if (!grip || !row || view.query.trim()) return;
    event.preventDefault();
    act.move(Number(row.dataset.ruleId), event.key === 'ArrowUp' ? -1 : 1);
  });
}

type OpenOptions = {
  /** Der Entwurf, mit dem das Formular einer neuen Regel aufgeht („Regel aus dieser Buchung“). */
  draft?: RuleDraft | null;
};

/**
 * Oeffnet die Regelverwaltung - mit `draft` gleich im Formular einer neuen
 * Regel. Ohne Schreibrecht bleibt der Dialog zu.
 */
export function openBankRules({ draft = null }: OpenOptions = {}) {
  if (readOnly()) return;
  const view: RulesView = { rules: [], query: '', loaded: false, failure: null, form: null, offer: null, confirm: null };
  let host: HTMLElement | null = null;
  let announce: HTMLElement | null = null;
  let searchWrap: HTMLElement | null = null;
  let sortable: { destroy?: () => void } | null = null;
  let busyOrder = false;
  let changed = false;
  let closed = false;

  if (draft) view.form = { id: null, draft: { ...draft }, errors: {}, busy: false, failure: null };

  const paint = (focus?: string) => {
    if (!host) return;
    sortable?.destroy?.();
    sortable = null;
    draw(host, rulesViewMarkup(view));
    // Die Suche gehoert zur Liste: im Formular und im Angebot ist sie weg.
    if (searchWrap) searchWrap.hidden = Boolean(view.form || view.offer || view.confirm);
    if (focus) {
      const target = host.querySelector<HTMLElement>(focus);
      if (target) focusWithFallback(target);
    }
    wireSort();
  };

  const say = (text: string) => { if (announce) announce.textContent = text; };

  const load = async () => {
    try {
      const res = await api.get('/budget/bank/rules');
      view.rules = Array.isArray(res?.data) ? res.data as Rule[] : [];
      view.failure = null;
    } catch (err) {
      view.failure = errorSentence(err, 'budget.bank.rulesFailed');
    }
    view.loaded = true;
    paint();
  };

  // Ein Zug in der Reihenfolge: Server, dann die Liste aus der Antwort. Scheitert er, bleibt die alte.
  const persistOrder = async (ids: number[], movedId: number, focusHandle: boolean) => {
    if (busyOrder) { paint(); return; }
    busyOrder = true;
    try {
      const res = await api.put('/budget/bank/rules/order', { ids });
      if (Array.isArray(res?.data)) view.rules = res.data as Rule[];
      view.failure = null;
      changed = true;
      const moved = view.rules.find((r) => r.id === movedId);
      if (moved) say(t('category.reorderAnnounce', { name: moved.term, position: view.rules.indexOf(moved) + 1, total: view.rules.length }));
    } catch (err) {
      view.failure = ruleFailure(err).message;
    } finally {
      busyOrder = false;
    }
    paint(focusHandle ? `[data-rule-id="${movedId}"] [data-reorder-handle]` : undefined);
  };

  const move = (id: number, delta: number) => {
    const ids = view.rules.map((r) => r.id);
    const from = ids.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= ids.length) return;
    [ids[from], ids[to]] = [ids[to], ids[from]];
    void persistOrder(ids, id, true);
  };

  const wireSort = () => {
    const list = host?.querySelector<HTMLElement>('#bank-rules-list');
    // Mit Suche zeigt die Liste nur einen Ausschnitt: die Reihenfolge gilt aber fuer alle Regeln.
    if (!list || view.query.trim()) return;
    makeSortable(list, {
      handle: '[data-reorder-handle]',
      rendererOwned: true,
      onEnd: (evt: { item?: HTMLElement }) => {
        const ids = Array.from(list.children as HTMLCollectionOf<HTMLElement>).map((el) => Number(el.dataset.ruleId));
        void persistOrder(ids, Number(evt.item?.dataset.ruleId), false);
      },
    } as never).then((instance) => {
      if (instance && list.isConnected && !closed) sortable = instance as { destroy?: () => void };
      else (instance as { destroy?: () => void } | null)?.destroy?.();
    }).catch(() => { /* Ziehen bleibt aus, die Pfeiltasten am Griff gehen weiter. */ });
  };

  const submit = async () => {
    const form = view.form;
    if (!form || form.busy) return;
    form.errors = ruleProblems(form.draft);
    form.failure = null;
    const first = (['term', 'field', 'category', 'subcategory'] as DraftKey[]).find((key) => form.errors[key]);
    if (first) { paint(`#bank-rule-${first}`); return; }
    form.busy = true;
    paint();
    const body = { ...form.draft, term: form.draft.term.normalize('NFC').trim() };
    let saved: Rule & { unassigned_matches: number };
    try {
      const res = form.id
        ? await api.put(`/budget/bank/rules/${form.id}`, body)
        : await api.post('/budget/bank/rules', body);
      saved = res.data as Rule & { unassigned_matches: number };
    } catch (err) {
      const failure = ruleFailure(err);
      form.busy = false;
      if (failure.field && failure.key) {
        form.errors = { [failure.field]: failure.key };
        paint(`#bank-rule-${failure.field}`);
      } else {
        form.failure = failure.message;
        paint();
      }
      return;
    }
    changed = true;
    view.form = null;
    view.offer = { ruleId: saved.id, term: saved.term, matches: Number(saved.unassigned_matches) || 0, busy: false, failure: null };
    await reloadRules();
    paint('#bank-rule-offer');
  };

  const reloadRules = async () => {
    try { const res = await api.get('/budget/bank/rules'); if (Array.isArray(res?.data)) view.rules = res.data as Rule[]; } catch { /* Liste bleibt */ }
  };

  const applyOffer = async () => {
    const offer = view.offer;
    if (!offer || offer.busy) return;
    offer.busy = true;
    offer.failure = null;
    paint();
    try {
      const res = await api.post(`/budget/bank/rules/${offer.ruleId}/apply`, {});
      const applied = Number(res.data?.applied) || 0;
      changed = true;
      showToast(t('budget.bank.ruleApplied', { count: applied }), 'success');
      view.offer = null;
      paint('[data-rule-add]');
    } catch (err) {
      offer.busy = false;
      offer.failure = ruleFailure(err).message;
      paint();
    }
  };

  const remove = (id: number) => {
    const rule = view.rules.find((r) => r.id === id);
    if (!rule) return;
    view.confirm = { id, term: rule.term, busy: false };
    paint('[data-rule-delete-cancel]');
  };

  const cancelRemove = () => {
    const id = view.confirm?.id; view.confirm = null;
    paint(id ? `[data-rule-delete="${id}"]` : '[data-rule-add]');
  };

  const confirmRemove = async () => {
    const pending = view.confirm;
    if (!pending || pending.busy) return;
    const id = pending.id;
    pending.busy = true;
    try {
      await api.delete(`/budget/bank/rules/${id}`);
      view.rules = view.rules.filter((r) => r.id !== id);
      view.failure = null;
      changed = true;
      showToast(t('budget.bank.ruleDeleted'), 'success');
    } catch (err) {
      view.failure = ruleFailure(err).message;
    }
    view.confirm = null;
    paint('[data-rule-add]');
  };

  const showForm = (id: number | null) => {
    const rule = id ? view.rules.find((r) => r.id === id) : null;
    const start = rule ? { term: rule.term, field: rule.field, category: rule.valid ? rule.category : '', subcategory: rule.valid ? rule.subcategory : '' } : emptyDraft();
    view.form = { id: rule?.id ?? null, draft: start, errors: {}, busy: false, failure: null };
    paint('#bank-rule-term');
  };

  const closeForm = () => { view.form = null; paint('[data-rule-add]'); };

  const handle = openModal({
    title: t('budget.bank.rulesTitle'),
    size: 'lg',
    dirtyGuard: false,
    mount: (body: HTMLElement) => draw(body, html`
      <div class="sr-only" role="status" aria-live="polite" id="bank-rules-announce"></div>
      <div id="bank-rules-search-wrap">${foreign(renderPageSearch({
    id: 'bank-rules-search', label: t('budget.bank.rulesSearch'), clearLabel: t('common.searchClear'),
  }))}</div>
      <div id="bank-rules-view"></div>`),
    onSave(panel: HTMLElement) {
      host = panel.querySelector<HTMLElement>('#bank-rules-view');
      announce = panel.querySelector<HTMLElement>('#bank-rules-announce');
      searchWrap = panel.querySelector<HTMLElement>('#bank-rules-search-wrap');
      if (searchWrap) wirePageSearch(searchWrap, { id: 'bank-rules-search', delay: 0, onQuery: (query) => { view.query = query; paint(); } });
      if (host) wireRulesHost(host, view, {
        closeDialog: () => { handle.close({ force: true }); }, showForm, closeForm, remove, cancelRemove, confirmRemove, applyOffer, submit, paint, move,
      });
      paint(view.form ? '#bank-rule-term' : undefined);
      void load();
    },
    async onClose() {
      closed = true;
      sortable?.destroy?.();
      // Zugeordnete Buchungen und geaenderte Kategorien erscheinen erst nach dem Neuladen.
      if (changed) {
        await Promise.all([loadAccounts(), reloadMonth()]);
        budgetHooks.renderBody!();
        refocusAfterRender();
      }
    },
  });
}
