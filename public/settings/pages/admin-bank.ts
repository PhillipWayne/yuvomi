/**
 * Modul: Einstellungen - Bankverbindung (B14, FA-001, TE-003)
 * Zweck: Der Administrator trägt Application-ID und privaten Schlüssel des Datendienstes ein. Der
 *        Server prüft zuerst, speichert dann verschlüsselt und antwortet nur mit Metadaten; nach dem
 *        Speichern zeigt die Seite nur „hinterlegt“, von wem, seit wann, zuletzt geprüft und die
 *        Rücksprungadresse. Ersetzen und Entfernen laufen über dieselben Routen; Entfernen fragt vorab.
 *        Zugangsdaten stehen nie im DOM, sobald sie abgeschickt sind.
 * Abhängigkeiten: /api.js, /i18n.js, /settings/components.ts, /components/modal.js
 */
import { api } from '/api.js';
import { t } from '/i18n.js';
import { dateText } from '/utils/date-format.ts';
import { esc, REQUIRED_MARK } from '/utils/html.ts';
import {
  createInlineError, createRetryState, createStatusSummary, settingRowHtml,
} from '/settings/components.ts';
import { confirmModal, refocusAfterRender, reportFieldErrors } from '/components/modal.js';
import { showToast } from '/utils/toast-show.ts';
import { errorSentence, loadErrorSentence } from '/utils/friendly-error.ts';
import type { SettingsRenderParams } from '/settings/registry.ts';

export type BankAccess = {
  configured: boolean;
  unreadable: boolean;
  created_by: number | null;
  created_at: string | null;
  last_verified_at: string | null;
  redirect_uri: string;
  private_accounts?: number;
  redirect_registered?: boolean;
};

type ApiFailure = { status?: number; data?: { reason?: string; params?: { field?: string } } | null };

/** Grund des Servers -> Schlüssel seines Satzes. Sätze gehören der Oberfläche, nicht dem Server. */
const REASON_KEYS = new Map<string, string>([
  ['bank_service_unreachable', 'settings.bank.errorUnreachable'],
  ['bank_service_rate_limited', 'settings.bank.errorRateLimited'],
  ['bank_service_error', 'settings.bank.errorService'],
  ['bank_session_required', 'settings.bank.errorSession'],
]);

/** Die Felder, an denen eine Absage des Dienstes steht. */
const FIELDS = ['application_id', 'private_key'] as const;
type Field = typeof FIELDS[number];

/**
 * Wer sieht diesen Bereich? Nur Administratoren. Die Seite fragt nicht erst den Server: ein anderer
 * Aufrufer bekommt gar keinen Inhalt, und der Server lehnt ihn ohnehin ab.
 */
export function isBankSettingsVisible(user: SettingsRenderParams['user']): boolean {
  return user?.role === 'admin';
}

/** Der Tag eines Zeitstempels des Servers ("YYYY-MM-DD ..."), in der Datumsform des Nutzers. */
export function bankDay(value: string | null | undefined): string {
  const day = String(value ?? '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? dateText(day) : '';
}

/** Satz zu einem Fehler beim Speichern: Feldfehler gehen ans Feld, alles andere in die Zeile darunter. */
export function bankSaveFailure(error: unknown): { field: Field | null; message: string } {
  const failure = error as ApiFailure | undefined;
  const reason = failure?.data?.reason;
  if (reason === 'bank_access_rejected') {
    const field: Field = failure?.data?.params?.field === 'private_key' ? 'private_key' : 'application_id';
    return { field, message: t(field === 'private_key' ? 'settings.bank.errorPrivateKey' : 'settings.bank.errorApplicationId') };
  }
  const key = reason ? REASON_KEYS.get(reason) : undefined;
  return { field: null, message: key ? t(key) : errorSentence(error, 'settings.bank.saveFailed') };
}

/**
 * Anzahl privater verbundener Bankkonten, die beim Umstellen auf gemeinsames Budget für alle sichtbar
 * würden (OP-09). Ohne Antwort des Servers lässt sich das nicht ausschließen; der Fehler bricht ab.
 */
export async function privateBankAccountCount(): Promise<number> {
  const response = await api.get('/budget/bank/access');
  const count = Number(response.data?.private_accounts);
  return Number.isFinite(count) && count > 0 ? count : 0;
}

function toast(message: string, tone: 'default' | 'success' | 'danger' = 'default') {
  showToast(message, tone);
}

async function memberName(id: number | null): Promise<string> {
  if (id == null) return t('settings.bank.unknownUser');
  try {
    const users = (await api.get('/auth/users')).data as Array<{ id: number; display_name?: string; username?: string }> | undefined;
    const user = (users ?? []).find((entry) => entry.id === id);
    return user?.display_name || user?.username || t('settings.bank.unknownUser');
  } catch {
    return t('settings.bank.unknownUser');
  }
}

function formHtml(): string {
  return `
    <form class="settings-form" id="bank-form" novalidate autocomplete="off">
      <div class="row-carrier settings-group">
        ${settingRowHtml({
          label: t('settings.bank.applicationId'), labelFor: 'bank-application-id', labelExtra: REQUIRED_MARK, field: true,
          control: `<input class="form-input" id="bank-application-id" name="application_id" type="text"
            autocomplete="off" autocapitalize="off" spellcheck="false" required />`,
        })}
        ${settingRowHtml({
          label: t('settings.bank.privateKey'), labelFor: 'bank-private-key', labelExtra: REQUIRED_MARK, field: true,
          description: t('settings.bank.privateKeyHint'), descriptionId: 'bank-private-key-hint',
          control: `<textarea class="form-input" id="bank-private-key" name="private_key" rows="6"
            autocomplete="off" autocapitalize="off" spellcheck="false"
            aria-describedby="bank-private-key-hint" required></textarea>`,
        })}
      </div>
      <div id="bank-error"></div>
      <div class="settings-form-actions">
        <button class="btn btn--secondary" id="bank-cancel" type="button" hidden>${esc(t('common.cancel'))}</button>
        <button class="btn btn--primary" type="submit">${esc(t('settings.bank.check'))}</button>
      </div>
    </form>`;
}

function redirectRow(uri: string, registered: boolean | undefined): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'row-carrier settings-group';
  wrap.insertAdjacentHTML('beforeend', settingRowHtml({
    label: t('settings.bank.redirectLabel'), labelFor: 'bank-redirect',
    description: t('settings.bank.redirectHint'), descriptionId: 'bank-redirect-hint',
    control: `<div class="settings-form-actions">
      <input class="form-input" id="bank-redirect" type="text" readonly value="${esc(uri)}" aria-describedby="bank-redirect-hint" />
      <button class="btn btn--secondary" id="bank-redirect-copy" type="button">${esc(t('settings.bank.copy'))}</button>
    </div>`,
    extra: registered === false ? `<p class="form-hint" role="status">${esc(t('settings.bank.redirectNotRegistered'))}</p>` : '',
  }));
  const field = wrap.querySelector<HTMLInputElement>('#bank-redirect')!;
  wrap.querySelector<HTMLButtonElement>('#bank-redirect-copy')!.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(uri);
      toast(t('settings.bank.copied'), 'success');
    } catch {
      field.select();
      toast(t('settings.bank.copyFailed'), 'danger');
    }
  });
  return wrap;
}

async function renderStored(container: HTMLElement, access: BankAccess, onChange: (next?: BankAccess) => void) {
  const who = await memberName(access.created_by);
  const since = bankDay(access.created_at);
  const checked = bankDay(access.last_verified_at);
  const details = [
    t('settings.bank.storedBy', { name: who }),
    ...(since ? [t('settings.bank.storedSince', { date: since })] : []),
    checked ? t('settings.bank.lastChecked', { date: checked }) : t('settings.bank.neverChecked'),
  ];
  const action = document.createElement('div');
  action.className = 'settings-form-actions';
  action.insertAdjacentHTML('beforeend', `
    <button class="btn btn--secondary" id="bank-replace" type="button">${esc(t('settings.bank.replace'))}</button>
    <button class="btn btn--danger" id="bank-remove" type="button">${esc(t('settings.bank.remove'))}</button>`);

  const unreadable = access.unreadable === true;
  const summary = createStatusSummary({
    title: t('settings.bank.title'),
    status: unreadable ? t('settings.bank.unreadable') : t('settings.bank.stored'),
    details: unreadable ? [t('settings.bank.unreadableHint')] : details,
    tone: unreadable ? 'warning' : 'success',
    action,
    level: 2,
  });
  const section = document.createElement('section');
  section.className = 'settings-section';
  section.append(summary);
  if (!unreadable) section.append(redirectRow(access.redirect_uri, access.redirect_registered));
  container.replaceChildren(section);

  const replaceHost = document.createElement('section');
  replaceHost.className = 'settings-section';
  replaceHost.hidden = true;
  container.append(replaceHost);

  const showForm = () => {
    replaceHost.hidden = false;
    bindForm(replaceHost, onChange, () => { replaceHost.hidden = true; replaceHost.replaceChildren(); });
    replaceHost.querySelector<HTMLElement>('#bank-application-id')?.focus();
  };
  container.querySelector<HTMLButtonElement>('#bank-replace')!.addEventListener('click', showForm);

  container.querySelector<HTMLButtonElement>('#bank-remove')!.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    if (!await confirmModal(t('settings.bank.removeConfirm'), {
      danger: true,
      confirmLabel: t('settings.bank.remove'),
      detail: t('settings.bank.removeDetail'),
    })) return;
    button.disabled = true;
    try {
      await api.delete('/budget/bank/access');
      toast(t('settings.bank.removed'), 'default');
      onChange();
    } catch (error) {
      button.disabled = false;
      toast(errorSentence(error), 'danger');
    }
  });
  if (unreadable) showForm();
}

function bindForm(host: HTMLElement, onSaved: (next?: BankAccess) => void, onCancel?: () => void) {
  host.replaceChildren();
  host.insertAdjacentHTML('beforeend', formHtml());
  const form = host.querySelector<HTMLFormElement>('#bank-form')!;
  const applicationId = form.querySelector<HTMLInputElement>('#bank-application-id')!;
  const privateKey = form.querySelector<HTMLTextAreaElement>('#bank-private-key')!;
  const errorHost = form.querySelector<HTMLElement>('#bank-error')!;
  const cancel = form.querySelector<HTMLButtonElement>('#bank-cancel')!;
  if (onCancel) {
    cancel.hidden = false;
    cancel.addEventListener('click', onCancel);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorHost.replaceChildren();
    const submit = form.querySelector<HTMLButtonElement>('[type="submit"]')!;
    const values = { application_id: applicationId.value.trim(), private_key: privateKey.value.trim() };
    const inputs = { application_id: applicationId, private_key: privateKey };
    if (reportFieldErrors(FIELDS.map((field) => !values[field] && [inputs[field], t('settings.bank.errorRequired')]))) return;
    submit.disabled = true;
    try {
      const response = await api.put('/budget/bank/access', values);
      // Die Eingabe verlässt das Formular sofort: danach steht kein Geheimnis mehr im DOM.
      applicationId.value = '';
      privateKey.value = '';
      toast(t('settings.bank.saved'), 'success');
      onSaved(response.data as BankAccess);
    } catch (error) {
      const { field, message } = bankSaveFailure(error);
      if (field) {
        reportFieldErrors([[inputs[field], message]]);
      } else {
        errorHost.replaceChildren(createInlineError(message));
      }
    } finally {
      submit.disabled = false;
    }
  });
}

async function draw(container: HTMLElement, access: BankAccess | null): Promise<void> {
  const reload = (next?: BankAccess) => {
    if (next) {
      void draw(container, next).then(() => refocusAfterRender());
    } else {
      void render(container, {});
    }
  };
  if (access?.configured) {
    await renderStored(container, access, reload);
    return;
  }
  container.replaceChildren();
  const section = document.createElement('section');
  section.className = 'settings-section';
  container.append(section);
  bindForm(section, reload);
  const uri = access?.redirect_uri;
  if (uri) section.append(redirectRow(uri, undefined));
}

export async function render(container: HTMLElement, params: SettingsRenderParams = {}) {
  // Nicht-Administratoren sehen den Bereich nicht: kein Inhalt, keine Anfrage.
  if (params.user !== undefined && !isBankSettingsVisible(params.user)) {
    container.replaceChildren();
    return;
  }
  try {
    const response = await api.get('/budget/bank/access');
    await draw(container, response.data as BankAccess);
  } catch (error) {
    container.replaceChildren(createRetryState({
      message: loadErrorSentence(error) ?? t('common.errorGeneric'),
      onRetry: () => render(container, params),
    }));
  }
}
