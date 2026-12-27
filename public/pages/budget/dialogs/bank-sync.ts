/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 *
 * Umsaetze abrufen (B14, FA-009, FA-025, FA-004, FA-008, NFA-002): der Abruf
 * laeuft nur auf Anstoss des Eigentuemers ueber POST /budget/bank/sync (alle
 * eigenen Konten), die Seite fragt GET /budget/bank/sync/:jobId jede Sekunde
 * ab. Der Fortschritt steht in einer Live-Region (role="status"), die nur bei
 * einer Aenderung ihres Satzes neu spricht. Am Ende eine Zusammenfassung je
 * Konto: Zeitraum, neu, abgeglichen, nicht zugeordnet, die Abweichung zum
 * Saldo der Bank mit dem Angebot zum Angleichen, oder der Fehler des Kontos in
 * Alltagssprache mit dem naechsten Schritt. Saetze gehoeren der Oberflaeche:
 * der Server nennt nur `reason`.
 */

import { api } from '/api.js';
import { html, nothing } from 'lit-html';
import { openModal } from '/components/modal.js';
import { focusWithFallback, refocusAfterRender } from '/components/dialog-focus.ts';
import { t } from '/i18n.js';
import { draw } from '/utils/lit-draw.ts';
import type { Markup } from '/utils/lit-draw.ts';
import { clockText, dateRangeText, dateTimeText } from '/utils/date-format.ts';
import { errorSentence } from '/utils/friendly-error.ts';
import { showToast } from '/utils/toast-show.ts';
import { budgetHooks } from '../state.ts';
import { formatAmount } from '../format.ts';
import { categoryLabel } from '../categories.ts';
import { limitNoticesMarkup } from '../views/bank-notices.ts';
import type { LimitNotice } from '../views/bank-notices.ts';
import { loadAccounts, loadBankConnections, reloadMonth } from '../data.ts';

/** Abstand der Abfragen des Fortschritts (Pflichtenheft AF-3: jede Sekunde). */
export const SYNC_POLL_MS = 1000;

export type SyncAccountError = { reason: string; retryAfter?: string };

export type SyncAccountResult = {
  account_id: number;
  budget_account_id?: number;
  name?: string;
  status: 'waiting' | 'running' | 'done' | 'error';
  created: number;
  matched: number;
  unassigned: number;
  from: string | null;
  to: string | null;
  balance_gap?: number | null;
  error: SyncAccountError | null;
};

export type SyncJob = {
  job_id: string;
  status: 'running' | 'done';
  started_at?: string;
  finished_at: string | null;
  accounts: SyncAccountResult[];
  summary: { created: number; matched: number; unassigned: number; failed: number };
  /** Die Hinweise des Starters nach dem Abruf (FA-021); leer, solange er läuft. */
  notices?: LimitNotice[];
};

type ApiFailure = { status?: number; data?: { reason?: string } | null };

/**
 * Grund eines Kontos (B8, `SyncReason` in server/services/bank/sync-jobs.ts)
 * -> Satz mit Ursache und naechstem Schritt (FA-025). Eine Map, damit ein
 * Grund wie `__proto__` nichts findet. test:bank-ui haelt die Liste
 * deckungsgleich mit den Gruenden des Servers.
 */
export const SYNC_ERROR_KEYS = new Map<string, string>([
  ['bank_consent_expired', 'budget.bank.errorConsentExpired'],
  ['bank_account_not_granted', 'budget.bank.errorAccountNotGranted'],
  ['bank_service_unreachable', 'budget.bank.errorUnreachable'],
  ['bank_access_invalid', 'budget.bank.errorAccessInvalid'],
  ['bank_service_rate_limited', 'budget.bank.errorRateLimited'],
  ['bank_institution_unavailable', 'budget.bank.errorInstitutionUnavailable'],
  ['bank_service_error', 'budget.bank.errorService'],
  ['bank_account_missing', 'budget.bank.errorAccountMissing'],
  ['bank_import_failed', 'budget.bank.errorImportFailed'],
  ['bank_restore_in_progress', 'budget.bank.errorRestoring'],
]);

/**
 * Absagen beim Start und beim Abfragen (POST /bank/sync, GET /bank/sync/:id).
 * Die Gruende eines einzelnen Kontos gelten hier genauso.
 */
export const SYNC_START_KEYS = new Map<string, string>([
  ...SYNC_ERROR_KEYS,
  ['bank_no_accounts', 'budget.bank.errorNoAccounts'],
  ['bank_not_owner', 'budget.bank.errorNotOwner'],
  ['bank_account_not_found', 'budget.bank.errorAccountMissing'],
  ['bank_account_invalid', 'budget.bank.errorAccountMissing'],
  ['bank_sync_not_found', 'budget.bank.errorSyncGone'],
]);

/**
 * Ab wann der Dienst wieder Abrufe annimmt: `Retry-After` ist eine Zahl von
 * Sekunden oder ein HTTP-Datum. Unlesbares ergibt null, dann bleibt es beim
 * Satz ohne Zeit.
 */
export function retryAt(value: string | undefined | null, now = Date.now()): Date | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) return new Date(now + Number(text) * 1000);
  const ms = Date.parse(text);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/** Der Satz zum Fehler eines Kontos: Ursache und naechster Schritt (FA-025). */
export function syncErrorText(error: SyncAccountError | null | undefined, now = Date.now()): string {
  const reason = error?.reason ?? '';
  if (reason === 'bank_service_rate_limited') {
    const at = retryAt(error?.retryAfter, now);
    if (at) return t('budget.bank.errorRateLimitedUntil', { time: clockText(at) });
  }
  return t(SYNC_ERROR_KEYS.get(reason) ?? 'budget.bank.errorSyncFailed');
}

/** Der Satz zu einer Absage beim Start oder beim Abfragen des Abrufs. */
export function syncStartError(err: unknown): string {
  const reason = (err as ApiFailure | null)?.data?.reason;
  const key = reason ? SYNC_START_KEYS.get(reason) : undefined;
  return key ? t(key) : errorSentence(err, 'budget.bank.errorSyncFailed');
}

/**
 * Was die Live-Region sagt. Sie spricht nur, wenn sich dieser Satz aendert:
 * ein Satz je Konto, das fertig wird, und einer am Ende.
 */
export function syncProgressText(job: SyncJob | null): string {
  if (!job) return t('budget.bank.syncStarting');
  const total = job.accounts.length;
  const done = job.accounts.filter((a) => a.status === 'done' || a.status === 'error').length;
  if (job.status === 'done') return t(job.summary?.failed ? 'budget.bank.syncDoneWithErrors' : 'budget.bank.syncDone');
  return t('budget.bank.syncProgress', { done, total });
}

/** Die Abweichung, die ein Angleichen lohnt: nicht null, nicht 0 (auf Cent gerundet). */
export function balanceGapOf(result: SyncAccountResult): number | null {
  const gap = Number(result.balance_gap);
  if (result.balance_gap == null || !Number.isFinite(gap)) return null;
  return Math.round(gap * 100) === 0 ? null : gap;
}

/** Ein Warten, das beim Schliessen des Dialogs sofort endet. */
function pause(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return; }
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', done);
      resolve();
    }
    signal?.addEventListener?.('abort', done, { once: true });
  });
}

type PollOptions = {
  signal?: AbortSignal | null;
  onUpdate?: (job: SyncJob) => void;
  wait?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
};

/**
 * Fragt den Auftrag jede Sekunde ab, bis er fertig ist oder der Dialog
 * schliesst (dann null; der Auftrag laeuft am Server weiter). Ein Fehler der
 * Abfrage wirft.
 */
export async function pollSyncJob(jobId: string, { signal = null, onUpdate, wait = pause }: PollOptions = {}): Promise<SyncJob | null> {
  for (;;) {
    if (signal?.aborted) return null;
    const res = await api.get(`/budget/bank/sync/${encodeURIComponent(jobId)}`);
    if (signal?.aborted) return null;
    const job = res.data as SyncJob;
    onUpdate?.(job);
    if (job.status === 'done') return job;
    await wait(SYNC_POLL_MS, signal);
  }
}

type AlignState = Map<number, 'busy' | 'done' | string>;

function accountTitle(result: SyncAccountResult): string {
  return result.name || t('budget.bank.unnamedAccount');
}

function resultStatusText(result: SyncAccountResult): string {
  if (result.status === 'waiting') return t('budget.bank.syncWaiting');
  if (result.status === 'running') return t('budget.bank.syncRunning');
  return '';
}

function gapMarkup(result: SyncAccountResult, aligned: AlignState): Markup {
  const gap = balanceGapOf(result);
  if (gap === null) return nothing;
  const state = aligned.get(result.account_id);
  if (state === 'done') {
    return html`<p tabindex="-1" data-aligned="${result.account_id}">${t('budget.bank.balanceAligned')}</p>`;
  }
  return html`
    <p>${t(gap > 0 ? 'budget.bank.balanceGapBelow' : 'budget.bank.balanceGapAbove', { amount: formatAmount(Math.abs(gap), 'EUR') })}</p>
    ${state && state !== 'busy' ? html`<p class="form-error" role="alert">${state}</p>` : nothing}
    <button type="button" class="btn btn--secondary btn--sm" data-align="${result.account_id}" ?disabled=${state === 'busy'}>
      <i data-lucide="scale" class="icon-sm" aria-hidden="true"></i>${t('budget.bank.alignBalance')}
    </button>`;
}

function resultMarkup(result: SyncAccountResult, aligned: AlignState): Markup {
  const running = result.status === 'waiting' || result.status === 'running';
  let body: Markup;
  if (running) {
    body = html`<p>${resultStatusText(result)}</p>`;
  } else if (result.status === 'error') {
    body = html`<p class="form-error">${syncErrorText(result.error)}</p>`;
  } else {
    body = html`
      <p>${result.from && result.to
        ? t('budget.bank.syncPeriod', { period: dateRangeText(result.from, result.to) })
        : t('budget.bank.syncNoTransactions')}</p>
      <p>${t('budget.bank.syncCounts', { created: result.created, matched: result.matched, unassigned: result.unassigned })}</p>
      ${gapMarkup(result, aligned)}`;
  }
  return html`<li class="budget-bank__result"><p><strong>${accountTitle(result)}</strong></p>${body}</li>`;
}

/** Die Zusammenfassung des Auftrags; exportiert fuer test:bank-ui. */
export function syncViewMarkup(job: SyncJob | null, failure: string | null, aligned: AlignState = new Map()): Markup {
  if (failure) return html`<p class="form-error" role="alert">${failure}</p>`;
  if (!job) return nothing;
  const done = job.status === 'done';
  return html`
    ${done && job.finished_at ? html`<p class="budget-bank__hint">${t('budget.bank.syncFinishedAt', { time: dateTimeText(job.finished_at) })}</p>` : nothing}
    ${done && job.accounts.length > 1 ? html`<p>${t('budget.bank.syncTotal', {
      created: job.summary.created, matched: job.summary.matched, unassigned: job.summary.unassigned,
    })}</p>` : nothing}
    <ul class="budget-bank__results">${job.accounts.map((r) => resultMarkup(r, aligned))}</ul>
    ${done ? limitNoticesMarkup(job.notices ?? [], { categoryLabel, formatAmount: (v: number) => formatAmount(v, 'EUR') }, { dismissable: false }) : nothing}
    ${done ? nothing : html`<p class="budget-bank__hint">${t('budget.bank.syncRunsOn')}</p>`}`;
}

/** Der Satz zu einer Absage beim Angleichen (POST /bank/accounts/:id/align-balance). */
function alignError(err: unknown): string {
  const reason = (err as ApiFailure | null)?.data?.reason;
  if (reason === 'bank_not_owner') return t('budget.bank.errorNotOwner');
  if (reason === 'bank_account_not_found') return t('budget.bank.errorAccountMissing');
  return errorSentence(err, 'budget.bank.alignFailed');
}

type SyncOptions = {
  /** Ein schon laufender Auftrag (Erstuebernahme nach dem Verbinden, B5). */
  jobId?: string | null;
  /** Nur dieses verbundene Konto abrufen (id des verbundenen Kontos, FA-009) statt aller eigenen. */
  accountId?: number | null;
};

/**
 * Oeffnet den Dialog und startet den Abruf aller eigenen Konten - oder folgt
 * einem laufenden Auftrag. Der Dialog geht zuerst auf, die Anfrage laeuft
 * darin: so steht nie ein Dialog auf, den eine spaete Antwort geoeffnet hat.
 */
export function openBankSync({ jobId = null, accountId = null }: SyncOptions = {}) {
  let job: SyncJob | null = null;
  let failure: string | null = null;
  const aligned: AlignState = new Map();
  let spoken = '';
  let view: HTMLElement | null = null;
  let live: HTMLElement | null = null;
  let changed = false;

  const paint = () => {
    if (view) draw(view, syncViewMarkup(job, failure, aligned));
    const text = failure ? t('budget.bank.syncFailedStatus') : syncProgressText(job);
    // Die Live-Region spricht nur, wenn ihr Satz neu ist (NFA-002).
    if (live && text !== spoken) {
      spoken = text;
      live.textContent = text;
    }
  };

  const align = async (accountId: number) => {
    aligned.set(accountId, 'busy');
    paint();
    try {
      await api.post(`/budget/bank/accounts/${accountId}/align-balance`, {});
      aligned.set(accountId, 'done');
      changed = true;
      showToast(t('budget.bank.balanceAligned'), 'success');
    } catch (err) {
      aligned.set(accountId, alignError(err));
    }
    paint();
    // Der Knopf ist weg: der Fokus geht auf den Satz, der an seiner Stelle steht.
    const target = view?.querySelector<HTMLElement>(`[data-aligned="${accountId}"]`)
      ?? view?.querySelector<HTMLElement>(`[data-align="${accountId}"]`) ?? null;
    if (target) focusWithFallback(target);
  };

  const handle = openModal({
    title: t('budget.bank.sync'),
    size: 'sm',
    dirtyGuard: false,
    mount: (body: HTMLElement) => draw(body, html`
      <p class="budget-bank__step" role="status" aria-live="polite" aria-atomic="true" id="bank-sync-status"></p>
      <div id="bank-sync-view"></div>
      <div class="modal-panel__footer">
        <button type="button" class="btn btn--secondary" id="bank-sync-close">${t('common.close')}</button>
      </div>`),
    onSave(panel: HTMLElement) {
      view = panel.querySelector<HTMLElement>('#bank-sync-view');
      live = panel.querySelector<HTMLElement>('#bank-sync-status');
      panel.querySelector('#bank-sync-close')?.addEventListener('click', () => { handle.close({ force: true }); });
      view?.addEventListener('click', (event) => {
        const button = (event.target as Element).closest<HTMLButtonElement>('[data-align]');
        if (button && !button.disabled) align(Number(button.dataset.align));
      });
      paint();
    },
    async onClose() {
      // Neue Buchungen und Salden sind da, auch wenn der Dialog vor dem Ende
      // geschlossen wurde; der Auftrag laeuft am Server weiter.
      if (changed || job) {
        await Promise.all([loadAccounts(), loadBankConnections(), reloadMonth()]);
        budgetHooks.renderBody!();
        refocusAfterRender();
      }
    },
  });

  (async () => {
    try {
      let id = jobId;
      if (!id) {
        const started = await api.post('/budget/bank/sync', accountId ? { account_id: accountId } : {});
        id = String(started.data?.job_id ?? '');
      }
      if (!handle.isOpen() || !id) return;
      await pollSyncJob(id, {
        signal: handle.signal,
        onUpdate: (next) => { job = next; paint(); },
      });
    } catch (err) {
      if (!handle.isOpen()) return;
      failure = syncStartError(err);
      paint();
    }
  })();

  return handle;
}
