/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 *
 * Persönliche Grenzen im Tab Plan (B14, FA-020, FA-021): eigene Grenzen je
 * Ausgabenkategorie setzen, ändern und löschen, dazu der Stand der privaten
 * Ausgaben des Monats (Summe auf den eigenen privaten verbundenen Konten,
 * vom Server gerechnet: GET/PUT/DELETE /budget/limits/personal). Der Abschnitt
 * gehört nur zu getrennten Budgets (`budgetMode === 'personal'`), nur mit
 * Schreibrecht und nur mit Bank-Anbindung: im gemeinsamen Modus gibt es ihn
 * nicht (`personalLimitsOffered`), und der Server weist die Wege dann mit 409
 * ab. Die Hinweise zu überschrittenen Grenzen stehen im Abschnitt selbst.
 */

import { api } from '/api.js';
import { html, nothing } from 'lit-html';
import { openModal, closeModal, captureModalContext, reportFieldError } from '/components/modal.js';
import { refocusAfterRender } from '/components/dialog-focus.ts';
import { t } from '/i18n.js';
import { REQUIRED_MARK } from '/utils/html.ts';
import { amountAttrs } from '/utils/amount-attrs.ts';
import { amountFieldError } from '/utils/amount-field.ts';
import { errorSentence } from '/utils/friendly-error.ts';
import { draw, foreign } from '/utils/lit-draw.ts';
import type { Markup } from '/utils/lit-draw.ts';
import { parseAmountInput } from '/utils/money.ts';
import { showToast } from '/utils/toast-show.ts';
import { vibrate } from '/utils/tactile.ts';
import { limitNoticesMarkup } from './bank-notices.ts';
import type { LimitNotice } from './bank-notices.ts';

type PersonalLimit = {
  category: string;
  amount: number;
  spent: number;
  remaining: number;
  ratio: number;
  over: boolean;
  dismissed: boolean;
};

export type PersonalLimitsData = { month: string; limits: PersonalLimit[] };

export type PersonalLimitsTools = {
  currency: string;
  formatAmount: (value: number) => string;
  categoryLabel: (category: string) => string;
  expenseCategories: { key: string; [key: string]: any }[];
};

/** Nur bei getrennten Budgets, mit Schreibrecht und mit Bank-Anbindung (FA-020). */
export function personalLimitsOffered({ budgetMode, readOnly, bankAvailable }: { budgetMode: string; readOnly: boolean; bankAvailable: boolean }): boolean {
  return budgetMode === 'personal' && !readOnly && bankAvailable;
}

/** Die eigenen Grenzen; ein Fehler wirft (der Plan bleibt, der Abschnitt nennt den Fehler). */
export async function loadPersonalLimits(): Promise<PersonalLimitsData> {
  const res = await api.get('/budget/limits/personal');
  const data = res.data as Partial<PersonalLimitsData> | null;
  return { month: String(data?.month ?? ''), limits: Array.isArray(data?.limits) ? data!.limits! : [] };
}

/** Der Satz zu einer Absage des Servers (`reason`), sonst der allgemeine. */
function limitError(err: unknown): string {
  const reason = (err as { data?: { reason?: string } } | null)?.data?.reason;
  if (reason === 'budget_limit_personal_mode_required') return t('budget.limits.errorSharedMode');
  if (reason === 'budget_limit_category_invalid') return t('budget.limits.errorCategory');
  if (reason === 'budget_limit_amount_invalid') return t('budget.limits.errorAmount');
  if (reason === 'budget_limit_not_found') return t('budget.limits.errorGone');
  return errorSentence(err, 'budget.limits.saveFailed');
}

function limitRow(limit: PersonalLimit, tools: PersonalLimitsTools): Markup {
  const pct = Math.max(0, Math.min(100, Math.round(limit.ratio * 100)));
  const foot = limit.over
    ? t('budget.limits.overBy', { amount: tools.formatAmount(Math.abs(limit.remaining)) })
    : t('budget.limits.left', { amount: tools.formatAmount(Math.max(0, limit.remaining)) });
  const label = tools.categoryLabel(limit.category);
  return html`
    <li class="budget-plan-row budget-plan-row--tone-${limit.over ? 'over' : 'under'} budget-limit-row" data-limit-category="${limit.category}">
      <div class="budget-plan-row__top">
        <span class="budget-plan-row__label">${label}</span>
        <span class="budget-plan-row__amounts"><strong>${tools.formatAmount(limit.spent)}</strong> / ${tools.formatAmount(limit.amount)}</span>
      </div>
      <div class="budget-plan-row__track"><div class="budget-plan-row__fill" style="--plan-scale:${pct / 100}"></div></div>
      <div class="budget-plan-row__foot">
        ${limit.over ? html`<i data-lucide="circle-alert" class="icon-sm" aria-hidden="true"></i>` : nothing}<span>${foot}</span>
        <button type="button" class="btn btn--ghost btn--sm" data-bank-action="limit-edit" data-limit-category="${limit.category}">
          ${t('common.edit')}<span class="sr-only"> ${label}</span>
        </button>
      </div>
    </li>`;
}

/**
 * Der Abschnitt "Meine Grenzen": Hinweise, Grenzen mit Stand und der Knopf
 * zum Setzen. `failure` ist der Satz, wenn die Grenzen nicht kamen.
 */
export function personalLimitsMarkup(
  data: PersonalLimitsData | null, tools: PersonalLimitsTools, notices: LimitNotice[], failure: string | null = null,
): Markup {
  const hasFree = tools.expenseCategories.some((c) => !data?.limits.some((l) => l.category === c.key));
  return html`
    <section class="budget-plan__section budget-limits" id="budget-personal-limits" aria-labelledby="budget-personal-limits-title">
      <div class="budget-plan__section-head">
        <h2 class="budget-plan__section-title u-section-title" id="budget-personal-limits-title">${t('budget.limits.title')}</h2>
        ${data && hasFree ? html`<button type="button" class="btn btn--secondary btn--sm" data-bank-action="limit-add">
          <i data-lucide="plus" class="icon-sm" aria-hidden="true"></i>${t('budget.limits.add')}
        </button>` : nothing}
      </div>
      <p class="budget-bank__hint">${t('budget.limits.intro')}</p>
      ${failure ? html`<p class="form-error" role="alert">${failure}</p>` : nothing}
      ${limitNoticesMarkup(notices, tools)}
      ${data && !data.limits.length && !failure ? html`<p class="budget-bank__hint" data-limits-empty>${t('budget.limits.empty')}</p>` : nothing}
      ${data?.limits.length ? html`<ul class="row-carrier budget-limits__list">${data.limits.map((l) => limitRow(l, tools))}</ul>` : nothing}
    </section>`;
}

type EditorHooks = { tools: PersonalLimitsTools; current: PersonalLimitsData | null; onChange: () => Promise<void> };

/** Der Dialog zum Setzen (`category` leer: mit Auswahl) oder Ändern (mit Löschen) einer Grenze. */
function openLimitEditor(category: string | null, { tools, current, onChange }: EditorHooks): void {
  const existing = category ? current?.limits.find((l) => l.category === category) : undefined;
  const taken = new Set((current?.limits ?? []).map((l) => l.category));
  const options = tools.expenseCategories.filter((c) => !taken.has(c.key));
  if (!category && !options.length) return;
  const content = html`
    ${category ? nothing : html`
      <div class="form-group">
        <label class="form-label" for="limit-category">${t('budget.categoryLabel')}</label>
        <select class="form-input" id="limit-category">${options.map((c) => html`<option value="${c.key}">${tools.categoryLabel(c.key)}</option>`)}</select>
      </div>`}
    <div class="form-group">
      <label class="form-label" for="limit-amount">${t('budget.limits.amountLabel')}${foreign(REQUIRED_MARK)}</label>
      <input id="limit-amount" class="form-input" ${amountAttrs(tools.currency, existing ? existing.amount : '')} required />
    </div>
    <div class="modal-panel__footer modal-panel__footer--plain">
      ${existing ? html`<button type="button" class="btn btn--danger-outline" id="limit-delete">
        <i data-lucide="trash-2" class="icon-md" aria-hidden="true"></i>${t('common.delete')}
      </button>` : html`<div></div>`}
      <div class="modal-panel__footer-group">
        <button class="btn btn--secondary" data-action="close-modal">${t('common.cancel')}</button>
        <button class="btn btn--primary" id="limit-save">${t('common.save')}</button>
      </div>
    </div>`;
  openModal({
    title: category ? tools.categoryLabel(category) : t('budget.limits.add'),
    mount: (body: HTMLElement) => draw(body, content),
    onSave: (panel: HTMLElement) => {
      const input = panel.querySelector<HTMLInputElement>('#limit-amount');
      input?.focus();
      input?.select();
      const chosen = () => category ?? panel.querySelector<HTMLSelectElement>('#limit-category')?.value ?? '';
      const save = async () => {
        const problem = amountFieldError(input, tools.currency, { required: true, original: existing ? existing.amount : null });
        if (problem) { reportFieldError(...problem); return; }
        const button = panel.querySelector<HTMLButtonElement>('#limit-save')!;
        const context = captureModalContext();
        button.disabled = true;
        try {
          await api.put(`/budget/limits/personal/${encodeURIComponent(chosen())}`, { amount: parseAmountInput(input!.value) });
          vibrate(10);
          closeModal({ force: true, context });
          await onChange();
          refocusAfterRender();
          showToast(t('budget.limits.saved'), 'success');
        } catch (err) {
          console.error('[Budget] personal limit save error:', err);
          button.disabled = false;
          showToast(limitError(err), 'danger');
        }
      };
      panel.querySelector('#limit-save')!.addEventListener('click', save);
      input?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
      panel.querySelector<HTMLButtonElement>('#limit-delete')?.addEventListener('click', async (e) => {
        const button = e.currentTarget as HTMLButtonElement;
        if (button.disabled) return;
        button.disabled = true;
        const context = captureModalContext();
        try {
          await api.delete(`/budget/limits/personal/${encodeURIComponent(category!)}`);
          vibrate(10);
          closeModal({ force: true, context });
          await onChange();
          refocusAfterRender();
          showToast(t('budget.limits.deleted'), 'default');
        } catch (err) {
          console.error('[Budget] personal limit delete error:', err);
          button.disabled = false;
          showToast(limitError(err), 'danger');
        }
      });
    },
  });
}

/** Verdrahtet "Grenze setzen" und "Bearbeiten" im Abschnitt. */
export function wirePersonalLimits(root: Element, hooks: EditorHooks): void {
  root.querySelector('[data-bank-action="limit-add"]')?.addEventListener('click', () => openLimitEditor(null, hooks));
  root.querySelectorAll<HTMLElement>('[data-bank-action="limit-edit"]').forEach((button) => {
    button.addEventListener('click', () => openLimitEditor(String(button.dataset.limitCategory), hooks));
  });
}
