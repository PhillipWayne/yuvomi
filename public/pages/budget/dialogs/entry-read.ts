/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 */

import { attachmentLinksNode } from '/components/document-attach.ts';
import { openDetailView, closeDetailView, withPrimaryEdit } from '/components/detail-view.ts';
import { t } from '/i18n.js';
import { api } from '/api.js';
import { confirmModal } from '/components/modal.js';
import { refocusAfterRender } from '/components/dialog-focus.ts';
import { errorSentence } from '/utils/friendly-error.ts';
import { showToast } from '/utils/toast-show.ts';
import { dateText } from '/utils/date-format.ts';
import { intervalUnitLabel } from '/rrule-ui.ts';
import { state, budgetHooks } from '../state.ts';
import { reloadMonth, loadAccounts } from '../data.ts';
import { categoryLabel, subcategoryLabel } from '../categories.ts';
import { accountName } from '../accounts.ts';
import { amountByRole } from '../format.ts';
import { openBudgetModal } from './entry-form.ts';
import { openBankRules, ruleDraftFromEntry } from './bank-rules.ts';
import type { BudgetEntry } from '../types.ts';

/** Woher die Buchung stammt: leer bei selbst erfasster, sonst Bank, mit Abgleich. */
function bankOriginText(entry: BudgetEntry): string {
  if (entry.bank_matched) return t('budget.bank.matchedBadge');
  return entry.origin === 'bank' ? t('budget.bank.originBadge') : '';
}

/** Die Absagen des Servers zu „Abgleich aufheben"; sonst der allgemeine Satz. */
const UNMATCH_ERRORS = new Map([
  ['bank_entry_not_editable', 'budget.bank.unmatchNotEditable'],
  ['bank_entry_not_matched', 'budget.bank.unmatchNotMatched'],
  ['bank_unmatch_stale', 'budget.bank.unmatchStale'],
]);

/**
 * „Abgleich aufheben" (FA-017): erst die Rueckfrage, dann der Server. Die
 * Buchung bekommt ihren Zustand vor dem Abgleich zurueck, der Bankumsatz wird
 * eine eigene Buchung - die Rueckfrage sagt beides, damit niemand ueberrascht
 * wird, wenn danach eine Zeile mehr dasteht.
 * @returns {Promise<boolean>} true, wenn aufgehoben wurde
 */
export async function unmatchEntryWithConfirm(entry: BudgetEntry): Promise<boolean> {
  const ok = await confirmModal(t('budget.bank.unmatchTitle'), {
    detail: t('budget.bank.unmatchDetail'), danger: true, confirmLabel: t('budget.bank.unmatch'),
  });
  if (!ok) return false;
  try {
    await api.post(`/budget/bank/entries/${entry.id}/unmatch`, {});
  } catch (err) {
    const reason = (err as { data?: { reason?: string } } | null)?.data?.reason;
    const key = reason ? UNMATCH_ERRORS.get(reason) : undefined;
    showToast(key ? t(key) : errorSentence(err, 'budget.bank.unmatchFailed'), 'danger');
    return false;
  }
  showToast(t('budget.bank.unmatched'), 'success');
  await Promise.all([reloadMonth(), loadAccounts()]);
  budgetHooks.renderBody!();
  refocusAfterRender();
  return true;
}

/**
 * Die Zeilen der Leseansicht einer Buchung (#1265 P7) - alles, was der
 * Bearbeiten-Dialog zeigt, als Text. Eine reine Funktion, damit sich messen
 * laesst, WAS ein Nur-lesen-Mitglied zu sehen bekommt.
 *
 * Der Betrag steht wie im Dialog: bei einer virtuellen Serie der eingegebene
 * Periodenbetrag, nicht der Monatsanteil der Zeile. Zeilen ohne Wert (keine
 * Unterkategorie, kein Konto, keine Wiederholung) faellt `detailRowEl` selbst
 * weg - die Antwort folgt dem Datensatz. Die Belege gehoeren dem
 * Dokumente-Modul und fragen dessen Recht (`attachmentLinksNode`).
 */
export function entryReadSections(entry: BudgetEntry) {
  const amount = entry.recurrence_virtual && entry.recurrence_full_amount != null
    ? Math.sign(entry.amount || -1) * Math.abs(entry.recurrence_full_amount)
    : entry.amount;
  const interval = entry.recurrence_interval || 'monthly';
  const count = Math.min(99, Math.max(1, Number(entry.recurrence_interval_count) || 1));
  const every = count === 1
    ? t(`budget.interval${interval.charAt(0).toUpperCase()}${interval.slice(1)}`)
    : `${t('rrule.labelEvery')} ${count} ${intervalUnitLabel(interval, count)}`;
  const recurrence = entry.is_recurring
    ? [every, entry.recurrence_virtual ? t('budget.virtualBudgetLabel') : '',
      entry.recurrence_confirm ? t('budget.confirmFirstLabel') : ''].filter(Boolean).join(' · ')
    : '';
  return [
    { icon: 'banknote', label: t('budget.amountLabel'), value: amountByRole(amount, 'flow').text },
    { icon: 'calendar', label: t('budget.detailDateLabel'), value: entry.date ? dateText(entry.date, { weekday: true }) : '' },
    { icon: 'tag', label: t('budget.categoryLabel'), value: entry.category ? categoryLabel(entry.category) : '' },
    { icon: 'tags', label: t('budget.subcategoryLabel'), value: entry.subcategory ? subcategoryLabel(entry.subcategory) : '' },
    { icon: 'wallet', label: t('budget.accountLabel'), value: accountName(entry.account_id) },
    // Bank (B14, FA-007, FA-017): Haendler und Verwendungszweck des Umsatzes - bei einer
    // fremden Nur-Betrag-Buchung liefert der Server beides nicht, die Zeilen entfallen.
    { icon: 'store', label: t('budget.bank.merchantLabel'), value: entry.details_hidden ? '' : (entry.merchant ?? '') },
    { icon: 'text', label: t('budget.bank.remittanceLabel'), value: entry.details_hidden ? '' : (entry.remittance ?? ''), multiline: true },
    {
      icon: entry.bank_matched ? 'link-2' : 'landmark',
      label: t('budget.bank.originLabel'),
      value: bankOriginText(entry),
    },
    {
      icon: entry.visibility === 'private' ? 'lock' : 'eye',
      label: t('budget.visibilityLabel'),
      value: state.budgetMode === 'personal' && entry.visibility ? t(`budget.visibility_${entry.visibility}`) : '',
    },
    {
      icon: (entry.responsible_users?.length ?? 0) > 1 ? 'users' : 'user',
      label: t('budget.responsibleLabel'),
      value: (entry.responsible_users ?? []).map((u) => u.display_name).filter(Boolean).join(', '),
    },
    { icon: 'repeat', label: t('budget.recurringLabel'), value: recurrence },
    { icon: 'receipt', label: t('budget.receiptsLabel'), node: attachmentLinksNode(entry.attachments) },
  ];
}

/**
 * Die Buchung als LESEBLATT (R24, E1; Critique G4-Budget-P2-4).
 *
 * Bei `budget: read` (#1265 P7) die reine Leseansicht ohne `actions` - weder
 * „Bearbeiten" noch eine Fusszeile, kein gesperrter Knopf. Seit R24 oeffnet
 * auch der Zeilen-Tipp mit Schreibrecht zuerst dieses Blatt: wer eine Buchung
 * antippt, will sie meist ansehen (Betrag, Kategorie, Konto, Beleg, Serie);
 * Bearbeiten ist darin der EINE Primaerknopf (withPrimaryEdit), dieselbe
 * Antwort wie Inventar, Notiz, Termin und Mahlzeit.
 */
export function openEntryReadView(entry: BudgetEntry, { editable = false }: { editable?: boolean } = {}) {
  const actions = editable ? withPrimaryEdit([], {
    id: 'budget-read-edit',
    label: t('common.edit'),
    onClick: async ({ close }: { close?: typeof closeDetailView } = {}) => {
      await (close ?? closeDetailView)({ force: true });
      openBudgetModal({ mode: 'edit', entry } as any);
    },
  }) : [];
  // „Abgleich aufheben" nur, wer die Buchung bearbeiten darf (der Server prueft es ebenso).
  const unmatch = editable && entry.bank_matched && !entry.details_hidden ? [{
    id: 'budget-read-unmatch',
    label: t('budget.bank.unmatch'),
    icon: 'unlink',
    variant: 'secondary',
    more: true,
    onClick: async ({ close }: { close?: typeof closeDetailView } = {}) => {
      if (await unmatchEntryWithConfirm(entry)) await (close ?? closeDetailView)({ force: true });
    },
  }] : [];
  // „Regel aus dieser Buchung anlegen“ (FA-012): Haendler und Kategorie der
  // Bankbuchung vorbelegt; wer die Buchung nicht bearbeiten darf, legt auch keine Regel an.
  const rule = editable && entry.origin === 'bank' && !entry.details_hidden && entry.merchant ? [{
    id: 'budget-read-rule',
    label: t('budget.bank.rulesFromEntry'),
    icon: 'list-filter',
    variant: 'secondary',
    more: true,
    onClick: async ({ close }: { close?: typeof closeDetailView } = {}) => {
      await (close ?? closeDetailView)({ force: true });
      openBankRules({ draft: ruleDraftFromEntry(entry) });
    },
  }] : [];
  return openDetailView({
    title: entry.details_hidden ? t('budget.maskedEntryTitle') : entry.title,
    key: `budget-entry:${entry.id}`,
    size: 'sm',
    sections: entryReadSections(entry),
    actions: [...rule, ...unmatch, ...actions],
  });
}
