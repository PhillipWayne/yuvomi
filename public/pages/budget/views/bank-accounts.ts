/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 *
 * Die Verbindungen im Tab Konten (B14, FA-004, FA-005, FA-022, FA-023, FA-024):
 * die eigenen Verbindungen (GET /budget/bank/connections) mit Sparkasse, je
 * Konto Name und gekuerzter IBAN (letzte vier Stellen), Budget-Konto,
 * Sichtbarkeit, letztem Abruf, aeltestem Umsatz und Anzahl, Gueltigkeit und
 * Zustand (aktiv, laeuft bald ab, abgelaufen, widerrufen, nicht freigegeben).
 * Die Aktionen je Konto richten sich nach dem Zustand (`bankAccountActions`):
 *   - Abrufen nur bei gueltiger Freigabe; bei abgelaufener, widerrufener oder
 *     fuer das Konto nicht erneuerter Freigabe steht statt dessen
 *     "Freigabe erneuern" (je Verbindung, bank-connect.ts `startRenewal`).
 *   - Sichtbarkeit aendern nur fuer den Eigentuemer und nur bei getrennten
 *     Budgets; Kontostand angleichen bei einer Abweichung zur Bank.
 *   - "Verbindung trennen" mit Bestaetigung: die Buchungen bleiben, die
 *     uebrigen Konten derselben Freigabe werden genannt.
 * Fuer andere Betrachter zeigt die Kontenliste nur das Kennzeichen und den
 * letzten Abruf (`bankBadgeMarkup`), keine Aktionen. Getrennte Konten bieten
 * weder Abruf noch Erneuerung an.
 */

import { api } from '/api.js';
import { html, nothing } from 'lit-html';
import { confirmModal } from '/components/modal.js';
import { t } from '/i18n.js';
import { errorSentence } from '/utils/friendly-error.ts';
import { dateText, dateTimeText } from '/utils/date-format.ts';
import { showToast } from '/utils/toast-show.ts';
import type { Markup } from '/utils/lit-draw.ts';
import { state, budgetMod, budgetHooks } from '../state.ts';
import { readOnly } from '../read-only.ts';
import { formatAmount } from '../format.ts';
import { loadAccounts, loadBankConnections, reloadMonth } from '../data.ts';
import { FLOW_ERROR_KEYS, accountLabel, startRenewal } from '../dialogs/bank-connect.ts';
import { openBankSync } from '../dialogs/bank-sync.ts';
import { refocusAfterRender } from '/components/dialog-focus.ts';
import type { BankConnection, BankConnectionAccount, BankConnectionState, BudgetAccount } from '../types.ts';

// --------------------------------------------------------
// Wer was angeboten bekommt
// --------------------------------------------------------

export type BankAccountActions = {
  /** Umsaetze dieses Kontos abrufen. */
  sync: boolean;
  /** Freigabe der Verbindung erneuern (statt Abruf oder daneben). */
  renew: boolean;
  /** Ziel der Sichtbarkeit, wenn sie geaendert werden darf. */
  visibility: 'shared' | 'private' | null;
  /** Kontostand an die Bank angleichen. */
  align: boolean;
  /** Verbindung trennen. */
  disconnect: boolean;
};

const NO_ACTIONS: BankAccountActions = { sync: false, renew: false, visibility: null, align: false, disconnect: false };

/** Eine Freigabe, mit der abgerufen werden darf: noch gueltig (auch kurz vor dem Ablauf). */
function consentUsable(state: BankConnectionState): boolean {
  return state === 'active' || state === 'expiring';
}

/**
 * Die Aktionen eines Kontos. Die Liste des Servers enthaelt nur eigene
 * Verbindungen; ohne Schreibrecht oder fuer ein getrenntes Konto (`disconnected`)
 * gibt es keine. Bei abgelaufener, widerrufener oder nicht erneuerter
 * Freigabe steht Erneuern an der Stelle des Abrufs.
 */
export function bankAccountActions(
  account: Pick<BankConnectionAccount, 'state' | 'visibility' | 'balance_difference' | 'bank_balance'> & { disconnected?: boolean },
  { readOnly: ro, privateAllowed }: { readOnly: boolean; privateAllowed: boolean },
): BankAccountActions {
  if (ro || account.disconnected) return NO_ACTIONS;
  const usable = consentUsable(account.state);
  const diff = account.balance_difference;
  return {
    sync: usable,
    renew: account.state !== 'active',
    visibility: privateAllowed ? (account.visibility === 'private' ? 'shared' : 'private') : null,
    align: account.bank_balance != null && typeof diff === 'number' && Math.abs(diff) >= 0.01,
    disconnect: true,
  };
}

// --------------------------------------------------------
// Saetze
// --------------------------------------------------------

const STATE_KEYS: Record<BankConnectionState, string> = {
  active: 'budget.bank.stateActive',
  expiring: 'budget.bank.stateExpiring',
  expired: 'budget.bank.stateExpired',
  revoked: 'budget.bank.stateRevoked',
  not_granted: 'budget.bank.stateNotGranted',
};

/** Der Zustand als Wort; ein unbekannter Wert des Servers gilt als abgelaufen. */
function bankStateText(value: string): string {
  return t(STATE_KEYS[value as BankConnectionState] ?? STATE_KEYS.expired);
}

/** Warum eine Aktion abgesagt wurde: Satz zum Grund, sonst der allgemeine Satz. */
function bankActionError(err: unknown, fallbackKey: string): string {
  const reason = (err as { data?: { reason?: string } } | null)?.data?.reason;
  if (reason === 'bank_balance_unavailable') return t('budget.bank.errorBalanceUnavailable');
  const key = reason ? FLOW_ERROR_KEYS.get(reason) : undefined;
  return key ? t(key) : errorSentence(err, fallbackKey);
}

/**
 * Die Texte der Rueckfrage zum Trennen (FA-024): was mit den Buchungen
 * geschieht, welche Konten derselben Freigabe bleiben - oder dass die
 * Freigabe bei der Sparkasse endet, wenn es das letzte ist.
 */
export function disconnectTexts(connection: Pick<BankConnection, 'institution' | 'accounts'>, accountId: number) {
  const target = connection.accounts.find((a) => a.id === accountId);
  const others = connection.accounts.filter((a) => a.id !== accountId);
  const name = target ? accountLabel(target) : connection.institution;
  const parts = [t('budget.bank.disconnectKeeps')];
  parts.push(others.length
    ? t('budget.bank.disconnectOthers', { accounts: others.map(accountLabel).join(', ') })
    : t('budget.bank.disconnectLast', { bank: connection.institution }));
  return { title: t('budget.bank.disconnectTitle', { name }), detail: parts.join(' ') };
}

// --------------------------------------------------------
// Kennzeichen in der Kontenliste (fuer jeden Betrachter)
// --------------------------------------------------------

/**
 * Kennzeichen am Konto in der Liste: "Bank verbunden" mit letztem Abruf, oder
 * "Verbindung getrennt". Mehr sehen andere Betrachter nicht, und keine Aktion.
 */
export function bankBadgeMarkup(account: BudgetAccount): Markup {
  const bank = account.bank;
  if (!bank) return nothing;
  if (bank.linked) {
    const last = bank.last_sync_at ? t('budget.bank.lastFetch', { date: dateTimeText(bank.last_sync_at) }) : t('budget.bank.neverFetched');
    return html`<span class="budget-account__meta" data-bank-badge="linked">${t('budget.bank.linkedBadge')} · ${last}</span>`;
  }
  if (bank.disconnected) return html`<span class="budget-account__meta" data-bank-badge="disconnected">${t('budget.bank.disconnectedBadge')}</span>`;
  return nothing;
}

// --------------------------------------------------------
// Die Verbindungen des Eigentuemers
// --------------------------------------------------------

function actionButton(action: string, id: number, label: string, name: string, extra: Markup = nothing): Markup {
  return html`<button type="button" class="btn btn--secondary btn--sm" data-bank-action="${action}" data-bank-id="${id}">${extra}${label}<span class="sr-only"> ${name}</span></button>`;
}

function accountMarkup(connection: BankConnection, account: BankConnectionAccount, privateAllowed: boolean): Markup {
  const name = accountLabel(account);
  const actions = bankAccountActions(account, { readOnly: false, privateAllowed });
  const sharedLabel = account.visibility === 'private' ? t('budget.bank.visibilityBadgePrivate') : t('budget.bank.visibilityBadgeShared');
  const diff = account.balance_difference ?? 0;
  const gap = actions.align
    ? html`<p class="budget-bank__hint" data-bank-gap>${t(diff > 0 ? 'budget.bank.balanceGapBelow' : 'budget.bank.balanceGapAbove', { amount: formatAmount(Math.abs(diff), 'EUR') })}</p>`
    : nothing;
  return html`
    <li class="budget-bank__result budget-bank-account" data-bank-account="${account.id}" data-bank-state="${account.state}">
      <p><strong>${name}</strong> <span class="budget-account__badge" data-bank-state-badge>${bankStateText(account.state)}</span></p>
      <p class="budget-bank__hint">${t('budget.bank.budgetAccount', { name: account.budget_account_name })} · ${sharedLabel}</p>
      <p class="budget-bank__hint">${account.last_sync_at ? t('budget.bank.lastFetch', { date: dateTimeText(account.last_sync_at) }) : t('budget.bank.neverFetched')}
        · ${account.imported_count > 0 && account.oldest_booking_date
    ? html`${t('budget.bank.oldestBooking', { date: dateText(account.oldest_booking_date, { year: true }) })} · ${t('budget.bank.importedCount', { count: account.imported_count })}`
    : t('budget.bank.noImported')}</p>
      <p class="budget-bank__hint">${t('budget.bank.validUntil', { date: dateText(connection.valid_until_date, { year: true }) })}</p>
      ${gap}
      <div class="budget-bank-account__actions">
        ${actions.sync ? actionButton('sync', account.id, t('budget.bank.fetch'), name) : nothing}
        ${actions.renew ? actionButton('renew', connection.id, t('budget.bank.renew'), connection.institution) : nothing}
        ${actions.align ? actionButton('align', account.id, t('budget.bank.alignBalance'), name) : nothing}
        ${actions.visibility
    ? actionButton(`visibility-${actions.visibility}`, account.id, t(actions.visibility === 'private' ? 'budget.bank.makePrivate' : 'budget.bank.makeShared'), name)
    : nothing}
        ${actions.disconnect ? actionButton('disconnect', account.id, t('budget.bank.disconnect'), name) : nothing}
      </div>
    </li>`;
}

/**
 * Der Abschnitt "Verbundene Sparkassen-Konten" unter der Kontenliste. Nur mit
 * Zugang des Haushalts und Schreibrecht; ohne eigene Verbindung nichts.
 */
export function renderBankConnections(): Markup {
  if (readOnly() || state.bankStatus?.available !== true) return nothing;
  if (state.bankConnectionsFailed) {
    return html`<section class="budget-bank-connections"><p class="form-error" role="alert">${t('budget.bank.connectionsLoadFailed')}</p></section>`;
  }
  const connections = state.bankConnections ?? [];
  if (!connections.length) return nothing;
  const privateAllowed = state.bankStatus?.private_allowed === true;
  return html`
    <section class="budget-bank-connections" aria-labelledby="budget-bank-connections-title">
      <h3 class="budget-bank-connections__title" id="budget-bank-connections-title">${t('budget.bank.connectionsTitle')}</h3>
      ${connections.map((connection) => html`
        <div class="budget-bank-connection" data-bank-connection="${connection.id}">
          <h4 class="budget-bank-connection__name">${connection.institution}</h4>
          <ul class="budget-bank__results">${connection.accounts.map((a) => accountMarkup(connection, a, privateAllowed))}</ul>
        </div>`)}
    </section>`;
}

// --------------------------------------------------------
// Aktionen
// --------------------------------------------------------

function findAccount(id: number): { connection: BankConnection; account: BankConnectionAccount } | null {
  for (const connection of state.bankConnections ?? []) {
    const account = connection.accounts.find((a) => a.id === id);
    if (account) return { connection, account };
  }
  return null;
}

/** Nach einer Aktion: Konten, Verbindungen und der Monat neu, dann die Seite. */
async function refresh() {
  await Promise.all([loadAccounts(), loadBankConnections(), reloadMonth()]);
  budgetHooks.renderBody!();
}

async function changeVisibility(id: number, visibility: 'shared' | 'private') {
  try {
    await api.patch(`/budget/bank/accounts/${id}`, { visibility });
  } catch (err) {
    showToast(bankActionError(err, 'budget.bank.visibilityFailed'), 'danger');
    return;
  }
  showToast(t('budget.bank.visibilityChanged'), 'success');
  await refresh();
}

async function alignBalance(id: number) {
  try {
    await api.post(`/budget/bank/accounts/${id}/align-balance`, {});
  } catch (err) {
    showToast(bankActionError(err, 'budget.bank.alignFailed'), 'danger');
    return;
  }
  showToast(t('budget.bank.balanceAligned'), 'success');
  await refresh();
}

async function disconnect(id: number) {
  const found = findAccount(id);
  if (!found) return;
  const { title, detail } = disconnectTexts(found.connection, id);
  const ok = await confirmModal(title, { detail: detail || t('budget.bank.disconnectKeeps'), danger: true, confirmLabel: t('budget.bank.disconnect') });
  if (!ok) return;
  try {
    await api.delete(`/budget/bank/accounts/${id}`);
  } catch (err) {
    showToast(bankActionError(err, 'budget.bank.disconnectFailed'), 'danger');
    return;
  }
  showToast(t('budget.bank.disconnected'), 'success');
  await refresh();
  refocusAfterRender();
}

/** Ein Klick auf einen Knopf des Abschnitts. */
export async function runBankAction(action: string, id: number) {
  if (readOnly()) return;
  if (action === 'sync') openBankSync({ accountId: id });
  else if (action === 'renew') await startRenewal(id);
  else if (action === 'align') await alignBalance(id);
  else if (action === 'visibility-private') await changeVisibility(id, 'private');
  else if (action === 'visibility-shared') await changeVisibility(id, 'shared');
  else if (action === 'disconnect') await disconnect(id);
}

export function wireBankConnections() {
  budgetMod._container!.querySelectorAll<HTMLElement>('[data-bank-action]').forEach((el) => {
    el.addEventListener('click', () => { runBankAction(el.dataset.bankAction!, Number(el.dataset.bankId)); });
  });
}
