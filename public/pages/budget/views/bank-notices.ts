/**
 * Part of the budget page; the entry and the order of the layers: budget/index.ts.
 *
 * Hinweise im Budget (B14, FA-019, FA-021, FA-022): "Kategorie: Stand von
 * Grenze, Betrag überschritten" beim Monatsplan (Art `household`) bzw. bei den
 * persönlichen Grenzen (Art `personal`), ausblendbar für den laufenden Monat,
 * und der Ablaufhinweis "Freigabe für ‚Konto‘ läuft am … ab" mit "Freigabe
 * erneuern". Die Hinweise berechnet der Server je Person beim Lesen
 * (GET /budget/limits/notices); ausgeblendet wird mit POST
 * /budget/limits/notices/dismiss (Leserecht genügt). Ein ausgeblendeter
 * Hinweis kehrt im selben Monat nicht wieder: der Server lässt ihn weg, und
 * die Seite merkt ihn sich zusätzlich, falls eine ältere Antwort noch einläuft.
 */

import { api } from '/api.js';
import { html, nothing } from 'lit-html';
import { t } from '/i18n.js';
import { dateText } from '/utils/date-format.ts';
import type { Markup } from '/utils/lit-draw.ts';

export type LimitNoticeKind = 'household' | 'personal';

export type LimitNotice = {
  kind: LimitNoticeKind;
  category: string;
  month: string;
  limit: number;
  spent: number;
  over_by: number;
};

type ConsentNotice = {
  kind: 'consent';
  connection_id: number;
  institution: string;
  state: 'expiring' | 'expired' | 'revoked';
  valid_until_date: string;
  accounts: { id: number; name: string }[];
};

export type NoticesData = { month: string; limits: LimitNotice[]; consents: ConsentNotice[] };

type NoticeTools = {
  categoryLabel: (category: string) => string;
  formatAmount: (value: number) => string;
};

/** Im laufenden Monat ausgeblendet: "Monat|Art|Kategorie". */
const hidden = new Set<string>();

const hiddenKey = (month: string, kind: string, category: string) => `${month}|${kind}|${category}`;

/** Die Hinweise der Person; ein Fehler ergibt null (die Seite zeigt dann keine, der Plan bleibt lesbar). */
export async function loadNotices(): Promise<NoticesData | null> {
  try {
    const res = await api.get('/budget/limits/notices');
    const data = res.data as Partial<NoticesData> | null;
    if (!data || typeof data !== 'object') return null;
    return {
      month: String(data.month ?? ''),
      limits: Array.isArray(data.limits) ? data.limits : [],
      consents: Array.isArray(data.consents) ? data.consents : [],
    };
  } catch (err) {
    console.error('[Budget] notices load error:', err);
    return null;
  }
}

/** Die noch nicht ausgeblendeten Grenz-Hinweise einer Art. */
export function visibleLimitNotices(data: NoticesData | null, kind: LimitNoticeKind): LimitNotice[] {
  if (!data) return [];
  return data.limits.filter((n) => n.kind === kind && !hidden.has(hiddenKey(n.month || data.month, n.kind, n.category)));
}

/** Blendet einen Hinweis für den laufenden Monat aus; false bei einem Fehler. */
async function dismissLimitNotice(kind: LimitNoticeKind, category: string, month: string): Promise<boolean> {
  try {
    await api.post('/budget/limits/notices/dismiss', { kind, category });
  } catch (err) {
    console.error('[Budget] notice dismiss error:', err);
    return false;
  }
  hidden.add(hiddenKey(month, kind, category));
  return true;
}

/** "Kategorie: Stand von Grenze, Betrag überschritten". */
function limitNoticeText(notice: LimitNotice, tools: NoticeTools): string {
  return t('budget.limits.noticeOver', {
    category: tools.categoryLabel(notice.category),
    spent: tools.formatAmount(notice.spent),
    limit: tools.formatAmount(notice.limit),
    over: tools.formatAmount(notice.over_by),
  });
}

/** Der Name des Kontos (oder der Konten) in der Freigabe; ohne Konto die Bank. */
function consentName(notice: ConsentNotice): string {
  const names = notice.accounts.map((a) => a.name).filter(Boolean);
  return names.length ? names.join(', ') : notice.institution;
}

/** "Freigabe für ‚Konto‘ läuft am … ab" bzw. abgelaufen/widerrufen. */
function consentNoticeText(notice: ConsentNotice): string {
  const key = notice.state === 'expiring' ? 'consentExpiring' : notice.state === 'expired' ? 'consentExpired' : 'consentRevoked';
  return t(`budget.limits.${key}`, { account: consentName(notice), date: dateText(notice.valid_until_date, { year: true }) });
}

/** Die Hinweise einer Art als Liste; `dismissable` zeigt "Ausblenden" je Hinweis. */
export function limitNoticesMarkup(notices: LimitNotice[], tools: NoticeTools, { dismissable = true }: { dismissable?: boolean } = {}): Markup {
  if (!notices.length) return nothing;
  return html`
    <ul class="budget-notices" aria-label="${t('budget.limits.noticesLabel')}">
      ${notices.map((n) => html`
        <li class="budget-notice budget-notice--limit" data-notice-kind="${n.kind}" data-notice-category="${n.category}">
          <i data-lucide="circle-alert" class="icon-md" aria-hidden="true"></i>
          <span class="budget-notice__text">${limitNoticeText(n, tools)}</span>
          ${dismissable ? html`<button type="button" class="btn btn--ghost btn--sm" data-notice-dismiss="${n.kind}" data-notice-category="${n.category}" data-notice-month="${n.month}">
            ${t('budget.limits.dismiss')}<span class="sr-only"> ${tools.categoryLabel(n.category)}</span>
          </button>` : nothing}
        </li>`)}
    </ul>`;
}

/** Die Ablaufhinweise; "Freigabe erneuern" nur mit Schreibrecht. */
export function consentNoticesMarkup(data: NoticesData | null, { readOnly }: { readOnly: boolean }): Markup {
  const notices = data?.consents ?? [];
  if (!notices.length) return nothing;
  return html`
    <ul class="budget-notices" aria-label="${t('budget.limits.consentsLabel')}">
      ${notices.map((n) => html`
        <li class="budget-notice budget-notice--consent" data-notice-kind="consent" data-notice-connection="${n.connection_id}">
          <i data-lucide="clock-alert" class="icon-md" aria-hidden="true"></i>
          <span class="budget-notice__text">${consentNoticeText(n)}</span>
          ${readOnly ? nothing : html`<button type="button" class="btn btn--secondary btn--sm" data-bank-action="renew" data-bank-id="${n.connection_id}">
            ${t('budget.bank.renew')}<span class="sr-only"> ${consentName(n)}</span>
          </button>`}
        </li>`)}
    </ul>`;
}

/**
 * Verdrahtet "Ausblenden" und "Freigabe erneuern" unterhalb von `root`;
 * `onChange` zeichnet nach dem Ausblenden neu, `renew` startet die Erneuerung
 * der Verbindung (startRenewal in bank-connect.ts; hier nicht eingebunden,
 * weil bank-connect.ts über bank-sync.ts auf diese Datei zurückführt).
 */
export function wireNotices(root: Element, onChange: () => void, renew: (connectionId: number) => void): void {
  root.querySelectorAll<HTMLElement>('[data-notice-dismiss]').forEach((button) => {
    button.addEventListener('click', async () => {
      if ((button as HTMLButtonElement).disabled) return;
      (button as HTMLButtonElement).disabled = true;
      const ok = await dismissLimitNotice(button.dataset.noticeDismiss as LimitNoticeKind, String(button.dataset.noticeCategory), String(button.dataset.noticeMonth));
      if (ok) onChange();
      else (button as HTMLButtonElement).disabled = false;
    });
  });
  root.querySelectorAll<HTMLElement>('[data-notice-kind="consent"] [data-bank-action="renew"]').forEach((button) => {
    button.addEventListener('click', () => { renew(Number(button.dataset.bankId)); });
  });
}
