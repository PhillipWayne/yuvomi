/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 */

import { html } from 'lit-html';
import { api } from '/api.js';
import { openModal } from '/components/modal.js';
import { t } from '/i18n.js';
import { dateRangeText } from '/utils/date-format.ts';
import { draw } from '/utils/lit-draw.ts';
import type { Markup } from '/utils/lit-draw.ts';
import { loadErrorSentence } from '/utils/friendly-error.ts';
import { state } from '../state.ts';
import { categoryLabel, merchantLabel } from '../categories.ts';
import { entryRows } from '../views/entry-rows.ts';
import { openEntryReadView } from './entry-read.ts';
import type { BudgetEntry } from '../types.ts';

/** Was die Statistik oeffnet: der Zeitraum und genau ein Haendler oder eine Kategorie. */
export interface StatsEntriesQuery {
  from: string;
  to: string;
  merchant?: string;
  category?: string;
}

/** Die Anfrage an die Buchungsliste (B13): from/to und merchant bzw. category, Scope wie die Statistik. */
export function statsEntriesPath({ from, to, merchant, category }: StatsEntriesQuery): string {
  const params = new URLSearchParams({ from, to });
  if (merchant != null) params.set('merchant', merchant);
  else if (category != null) params.set('category', category);
  if (state.budgetMode === 'personal') params.set('scope', state.scope);
  return `/budget?${params.toString()}`;
}

/**
 * Die Zeilen, die die Statistik zaehlt - nicht mehr und nicht weniger. Die Liste
 * kennt auch erwartete Buchungen, Abo-Vorschauen und Umbuchungen; die Auswertung
 * nimmt nur Gebuchtes ohne Umbuchung, die Haendler-Auswertung nur Ausgaben.
 * Ohne diesen Schnitt zeigte der Klick mehr Zeilen, als die Zahl daneben nennt.
 */
export function countedEntries(list: BudgetEntry[], { merchant }: Pick<StatsEntriesQuery, 'merchant'>): BudgetEntry[] {
  return list.filter((e) => !e.is_pending && !e.expected && !e.transfer_entry_id && (merchant == null || Number(e.amount) < 0));
}

function listMarkup(rows: BudgetEntry[] | null, failed: unknown): Markup {
  if (failed) return html`<p class="form-error" role="alert">${loadErrorSentence(failed)}</p>`;
  if (!rows) return html`<p class="form-hint" role="status">${t('common.loading')}</p>`;
  if (!rows.length) return html`<p class="form-hint">${t('budget.bank.drillEmpty')}</p>`;
  return html`<div class="budget-list" data-stats-entries>${entryRows(rows, { fullDate: true })}</div>`;
}

/** Die Buchungen des Zeitraums zu einem Haendler oder einer Kategorie der Statistik. */
export function openStatsEntries(query: StatsEntriesQuery) {
  const name = query.merchant != null ? merchantLabel(query.merchant) : categoryLabel(query.category ?? '');
  let rows: BudgetEntry[] | null = null;
  let failed: unknown = null;
  let view: HTMLElement | null = null;
  const paint = () => { if (view) draw(view, listMarkup(rows, failed)); };

  const handle = openModal({
    title: t('budget.bank.drillTitle', { name }),
    size: 'md',
    dirtyGuard: false,
    mount: (body: HTMLElement) => draw(body, html`
      <p class="form-hint">${dateRangeText(query.from, query.to)}</p>
      <div id="stats-entries-view"></div>
      <div class="modal-panel__footer">
        <button type="button" class="btn btn--secondary" id="stats-entries-close">${t('common.close')}</button>
      </div>`),
    onSave(panel: HTMLElement) {
      view = panel.querySelector<HTMLElement>('#stats-entries-view');
      panel.querySelector('#stats-entries-close')?.addEventListener('click', () => { handle.close({ force: true }); });
      view?.addEventListener('click', (event) => {
        const row = (event.target as Element).closest<HTMLElement>('.budget-entry[data-id]');
        const entry = row ? rows?.find((e) => String(e.id) === row.dataset.id) : undefined;
        if (entry) openEntryReadView(entry);
      });
      paint();
    },
  });

  (async () => {
    try {
      const res = await api.get(statsEntriesPath(query));
      rows = countedEntries((res.data ?? []) as BudgetEntry[], query);
    } catch (err) {
      failed = err;
    }
    paint();
  })();
  return handle;
}
