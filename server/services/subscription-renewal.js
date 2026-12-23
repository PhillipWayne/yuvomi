/**
 * Modul: Abo-Verlaengerung (B11)
 * Zweck: Verlaengern eines Abos (renewBooking) und das Zuruecknehmen einer
 *        Verlaengerung (revertRenewal), dazu die Buchungsrechnung, die beide
 *        brauchen. Unveraendert aus routes/subscriptions.js hierher verschoben,
 *        damit auch die Bank-Uebernahme (services/bank/import.ts) eine
 *        Abo-Zahlung im selben synchronen Schritt verlaengern kann: Dienste
 *        duerfen keine Route importieren (.dependency-cruiser.mjs,
 *        lower-layers-not-to-routes). Die Route importiert alles von hier.
 *
 *        Was am Request haengt (Rechte, Kursabruf, der Rueckweg des Toasts im
 *        Speicher), bleibt in der Route. Die Erklaerung zum Rennen um den Kurs
 *        (#2004) steht dort ueber applyBooking(). Wie jeder Dienst nimmt jede
 *        Funktion die Verbindung als ersten Parameter; die Route gibt db.get().
 * Abhängigkeiten: db/tx.ts, services/subscriptions.js,
 *        services/subscription-budget-projection.js
 */

import { withTx } from '../db/tx.ts';
import { convertAmount, reminderDate, resolveRenewal } from './subscriptions.js';
import {
  subscriptionBudgetAmount, subscriptionBudgetCurrency, subscriptionBudgetTitle,
} from './subscription-budget-projection.js';

export function syncReminder(/** @type {any} */ database, /** @type {any} */ subscription) {
  database.prepare(`
    DELETE FROM reminders WHERE entity_type = 'subscription' AND entity_id = ?
  `).run(subscription.id);
  if (!subscription.enabled || !subscription.reminder_enabled) return;
  database.prepare(`
    INSERT INTO reminders (entity_type, entity_id, remind_at, created_by)
    VALUES ('subscription', ?, ?, ?)
  `).run(
    subscription.id,
    reminderDate(subscription.next_payment_date, subscription.reminder_days),
    subscription.created_by,
  );
}

/**
 * DAS KONTO AM ABO (#1277), mitgelesen: Name und ob es archiviert ist. Eine
 * Huelle (archived = 2, budget/helpers.js) zaehlt als archiviert - eine
 * Vorgabe zeigt nie auf sie, denn das Loeschen eines Kontos leert jede.
 */
export const ACCOUNT_COLUMNS = 'a.name AS account_name, a.archived AS account_archived';

/**
 * Das Konto, auf das die Buchung des Abos geht: die Vorgabe, solange ihr Konto
 * aktiv ist. Ist es archiviert, bucht das Abo OHNE Konto (Entscheidung zu
 * #1277) und sagt es am Abo (`account_archived`) - auf ein archiviertes Konto
 * soll nichts Neues mehr laufen, und eine Absage braeche jede Zahlung ab.
 * @param {any} row
 * @returns {number | null}
 */
export function bookingAccountId(row) {
  return row.account_id != null && !row.account_archived ? row.account_id : null;
}

/** @param {any} database @param {number} id @returns {any} */
export function loadSubscription(database, id) {
  return database.prepare(`
    SELECT s.*, c.name AS category_name, c.color AS category_color,
           c.label_key AS category_label_key, c.budget_subcategory_key,
           p.name AS payment_method_name, p.label_key AS payment_method_label_key,
           u.display_name AS creator_name, ${ACCOUNT_COLUMNS}
    FROM budget_subscriptions s
    LEFT JOIN subscription_categories c ON c.id = s.category_id
    LEFT JOIN subscription_payment_methods p ON p.id = s.payment_method_id
    LEFT JOIN users u ON u.id = s.created_by
    LEFT JOIN budget_accounts a ON a.id = s.account_id
    WHERE s.id = ?
  `).get(id);
}

/** @param {any} database @returns {string} */
function budgetCurrency(database) {
  return subscriptionBudgetCurrency(database);
}

/**
 * Die Waehrung eines Kontos, ohne eigene die des Haushalts. Dieselbe Abfrage
 * wie budgetAccountCurrency() in routes/budget/helpers.js, das dieser Dienst
 * nicht importieren darf.
 * @param {any} database
 * @param {number} id
 * @returns {string}
 */
function accountCurrency(database, id) {
  return database.prepare('SELECT currency FROM budget_accounts WHERE id = ?').get(id)?.currency
    || database.prepare("SELECT value FROM sync_config WHERE key = 'currency'").get()?.value || 'EUR';
}

/**
 * Die Waehrung der Buchung (#2302): die ihres Kontos, ohne Konto die
 * Budget-Waehrung. Eine Buchung auf einem Konto in Fremdwaehrung steht in
 * dessen Waehrung wie jede andere dort; das Abo rechnet mit demselben
 * Kurs-Cache in sie um wie bisher in die Budget-Waehrung.
 * @param {any} database
 * @param {any} row
 * @returns {string}
 */
export function bookingCurrency(database, row) {
  const accountId = bookingAccountId(row);
  return accountId != null ? accountCurrency(database, accountId) : budgetCurrency(database);
}

/**
 * Betrag der Buchung aus einer Zeile; undefined, wenn der Kurs nicht zur
 * Zeile passt, null, wenn es fuer das Paar keinen Kurs gibt. KEIN KURS, KEIN
 * BETRAG (Codex zu #2302): ein fehlender Kurs buchte den Betrag des Abos
 * unveraendert, und auf einem Konto in Fremdwaehrung wurden aus 30 EUR still
 * 30 USD. Ohne Kurs zur Kontowaehrung bleibt eine Buchung, wie sie ist, und
 * eine neue entsteht erst mit dem Kurs.
 * @param {any} database
 * @param {any} row
 * @param {string} budgetCur
 * @param {any} fetched
 * @returns {number | null | undefined}
 */
export function bookingAmount(database, row, budgetCur, fetched) {
  if (row.currency === budgetCur) return subscriptionBudgetAmount(row, budgetCur, {});
  if (!fetched || fetched.currency !== row.currency || fetched.budgetCurrency !== budgetCur) return undefined;
  // Die Budget-Waehrung behaelt ihren Rueckfall auf den Betrag des Abos: ohne
  // FIXER_API_KEY gibt es dort oft gar keinen Kurs, und ein Abo in Fremdwaehrung
  // buchte sonst nie. Fuer die Waehrung eines Kontos gibt es ihn nicht.
  if (budgetCur === budgetCurrency(database)) return subscriptionBudgetAmount(row, budgetCur, fetched.rates);
  const converted = convertAmount(row.amount, row.currency, budgetCur, fetched.rates);
  return converted == null ? null : Math.abs(converted);
}

/**
 * Schreibt die verknuepfte Buchung aus `row`, legt sie an, wenn es sie nicht
 * (mehr) gibt, und verknuepft sie. Eigentuemer + Sichtbarkeit kommen aus der
 * Zeile (#476/#505): ein privates Abo hat eine private Buchung. Das Konto auch
 * (#1277, bookingAccountId); es ist von der Sichtbarkeit unabhaengig wie bei
 * jeder Buchung - Konten tragen keine.
 * @param {any} database
 * @param {any} row
 * @param {string} budgetCur
 * @param {number} amount
 * @returns {number}
 */
export function writeLinkedBooking(database, row, budgetCur, amount) {
  const values = [
    subscriptionBudgetTitle(row, budgetCur), -amount, row.budget_subcategory_key || '', row.next_payment_date,
    row.owner_id ?? row.created_by, row.visibility || 'shared', bookingAccountId(row),
  ];
  if (row.budget_entry_id) {
    const updated = database.prepare(`
      UPDATE budget_entries
      SET title = ?, amount = ?, category = 'subscriptions', subcategory = ?, date = ?,
          owner_id = ?, visibility = ?, account_id = ?
      WHERE id = ?
    `).run(...values, row.budget_entry_id);
    if (updated.changes) return row.budget_entry_id;
  }
  const [title, signed, subcategory, date, ownerId, visibility, accountId] = values;
  const entryId = database.prepare(`
    INSERT INTO budget_entries
      (title, amount, category, subcategory, date, is_recurring, created_by, owner_id, visibility, account_id)
    VALUES (?, ?, 'subscriptions', ?, ?, 0, ?, ?, ?, ?)
  `).run(title, signed, subcategory, date, row.created_by, ownerId, visibility, accountId).lastInsertRowid;
  database.prepare('UPDATE budget_subscriptions SET budget_entry_id = ? WHERE id = ?').run(entryId, row.id);
  return Number(entryId);
}

/**
 * Verlaengern, synchron: Datum und Zaehler vorruecken (oder bei der letzten
 * Zahlung abschliessen), die bezahlte Buchung auf den Stand des Abos bringen
 * und abkoppeln, und - ausser beim Abschluss - die naechste anlegen und
 * verknuepfen. Kennt die bezahlte ihren Betrag noch nicht (fremde Waehrung),
 * traegt sie den der letzten Buchung, und `paid` sagt, welche Zeile nach dem
 * Kurs nachzutragen ist. Die naechste traegt ihn vorlaeufig auch; ihren
 * eigenen schreibt der Sync danach aus der frischen Zeile.
 *
 * Der Abschluss behaelt die letzte bezahlte Buchung wie jedes Verlaengern
 * (Entscheidung zu #2008; bis dahin loeschte er sie, seit #594). Aus der
 * Monatssumme der Abos und aus der Vorschau faellt das Abo trotzdem, denn
 * beide lesen nur laufende Abos.
 *
 * Auch der Abschluss rueckt das Datum vor (#2009): der bezahlte Tag ist
 * bezahlt. Blieb er stehen, buchte eine Reaktivierung (PUT enabled, hoeherer
 * Zaehler, spaeteres Ende) ihn ein zweites Mal und zaehlte ihn doppelt. Das
 * vorgerueckte Datum liegt bei `on_date` immer nach dem Ende; ein
 * abgeschlossenes Abo leitet daraus nichts ab - es bucht nicht, erinnert
 * nicht, steht in keiner Vorschau, und die Karte zeigt es nicht als faellig.
 * Reaktivieren ohne spaeteres Ende lehnt endConfigErrors ab.
 *
 * Innerhalb einer offenen Transaktion (Bank-Uebernahme) wird withTx() ein
 * Savepoint; der Aufrufer bleibt Herr ueber Commit und Rollback.
 * @type {(database: any, current: any, step: { completed: boolean, nextDate: string, occurrencesDone: number })
 *   => { paid: { id: number, budgetCurrency: string } | null }}
 */
export const renewBooking = (database, current, { completed, nextDate, occurrencesDone }) => withTx(database, () => {
  if (completed) {
    database.prepare(`
      UPDATE budget_subscriptions
      SET next_payment_date = ?, occurrences_done = ?, enabled = 0,
          completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE id = ?
    `).run(nextDate, occurrencesDone, current.id);
  } else {
    database.prepare('UPDATE budget_subscriptions SET next_payment_date = ?, occurrences_done = ? WHERE id = ?')
      .run(nextDate, occurrencesDone, current.id);
  }
  // Ein pausiertes Abo bucht nichts und gibt nichts ab: eine Verknuepfung
  // aus dem Altbestand bleibt stehen, und der Sync danach loescht ihre
  // Buchung wie auf main - abgekoppelt bliebe sie als Waise liegen.
  if (!current.enabled) return { paid: null };
  database.prepare('UPDATE budget_subscriptions SET budget_entry_id = NULL WHERE id = ?').run(current.id);
  const budgetCur = bookingCurrency(database, current);
  const amount = bookingAmount(database, current, budgetCur, null);
  const linked = current.budget_entry_id
    ? database.prepare('SELECT id, amount, account_id FROM budget_entries WHERE id = ?').get(current.budget_entry_id)
    : null;
  const known = amount ?? (linked ? Math.abs(Number(linked.amount)) : subscriptionBudgetAmount(current, budgetCur, {}));
  // Die bezahlte Buchung kann fuer diese eine Zahlung auf ein anderes Konto
  // gestellt sein (#1277); ihr Betrag steht in DESSEN Waehrung (Codex zu
  // #2302), nicht in der der Vorgabe.
  const paidCur = linked
    ? (linked.account_id != null ? accountCurrency(database, linked.account_id) : budgetCurrency(database))
    : budgetCur;
  const paidAmount = linked ? bookingAmount(database, current, paidCur, null) : undefined;
  if (linked) {
    // Die bezahlte Buchung: Betrag, Titel und Tag nach dem Stand des Abos am
    // bezahlten Tag, dann abgekoppelt. Eigentuemer und Sichtbarkeit bleiben,
    // wie sie sind - wie auf main: wer die Buchung selbst privat gestellt
    // hat, bekommt die bezahlte Zahlung nicht fuer den Haushalt geoeffnet
    // (Codex zu #2008). Enger als das Abo ist sie damit hoechstens; weiter
    // nicht, denn jedes Privatstellen des Abos engt sie im selben synchronen
    // Schritt ein (applyBooking). Verlaengern heisst bezahlt: eine im
    // Budget-Dialog auf "erst nach Bestaetigung" gestellte Buchung (#2534)
    // zaehlt ab hier in Summen und Kontostand.
    database.prepare(`
      UPDATE budget_entries
      SET title = ?, amount = ?, category = 'subscriptions', subcategory = ?, date = ?, is_pending = 0
      WHERE id = ?
    `).run(
      subscriptionBudgetTitle(current, paidCur), -(paidAmount ?? Math.abs(Number(linked.amount))),
      current.budget_subcategory_key || '', current.next_payment_date,
      linked.id,
    );
  }
  if (!completed) writeLinkedBooking(database, { ...current, next_payment_date: nextDate, budget_entry_id: null }, budgetCur, known);
  return { paid: linked && paidAmount === undefined ? { id: linked.id, budgetCurrency: paidCur } : null };
});

/**
 * EINE ZAHLUNG ZURUECKNEHMEN (Critique R23, D6), der schreibende Teil von
 * POST /subscriptions/:id/renew/undo: Faelligkeit und Zaehler stehen wie
 * vorher, ein Abschluss ist aufgehoben, die beim Bezahlen angelegte Buchung
 * der naechsten Zahlung ist weg, und die bezahlte Buchung ist wieder die
 * verknuepfte "naechste Zahlung" - der Sync des Aufrufers schreibt sie danach
 * aus der Zeile, wie vor dem Tipp.
 *
 * `saved` ist der Stand vor der Zahlung. Zurueckgenommen wird nur, wenn die
 * Zeile genau der Stand ist, den EIN Verlaengern aus `saved` macht - sonst
 * hat seither jemand anderes bezahlt oder bearbeitet, nichts wird
 * geschrieben, und die Antwort ist false (die Route antwortet 409).
 * Pruefen und Zuruecksetzen liegen in einem synchronen Schritt.
 * @param {any} database
 * @param {any} current  loadSubscription() im jetzigen Stand
 * @param {{ next_payment_date: string, occurrences_done: number, enabled: number,
 *   paid_entry_id: number | null, next_entry_id: number | null }} saved
 * @returns {boolean} true, wenn zurueckgenommen
 */
export function revertRenewal(database, current, saved) {
  const id = current.id;
  const prev = { ...current, next_payment_date: saved.next_payment_date, occurrences_done: saved.occurrences_done };
  const step = resolveRenewal(prev);
  if (step.nextDate !== current.next_payment_date || step.occurrencesDone !== Number(current.occurrences_done || 0)
    || Boolean(step.completed) !== Boolean(current.completed_at)
    || (current.budget_entry_id ?? null) !== saved.next_entry_id) return false;
  const paid = saved.paid_entry_id == null ? null : database.prepare(`
    SELECT id FROM budget_entries
    WHERE id = ? AND category = 'subscriptions' AND date = ?
      AND NOT EXISTS (SELECT 1 FROM budget_subscriptions s WHERE s.budget_entry_id = budget_entries.id)
  `).get(saved.paid_entry_id, saved.next_payment_date);
  if (saved.paid_entry_id != null && !paid) return false;
  const prevDate = { value: saved.next_payment_date };
  const prevDone = saved.occurrences_done;
  const b = { enabled: saved.enabled };
  withTx(database, () => {
    if (current.budget_entry_id) database.prepare('DELETE FROM budget_entries WHERE id = ?').run(current.budget_entry_id);
    database.prepare(`
      UPDATE budget_subscriptions
      SET next_payment_date = ?, occurrences_done = ?, budget_entry_id = ?,
          enabled = CASE WHEN ? THEN ? ELSE enabled END,
          completed_at = CASE WHEN ? THEN NULL ELSE completed_at END
      WHERE id = ?
    `).run(prevDate.value, prevDone, paid?.id ?? null, step.completed ? 1 : 0, b.enabled ? 1 : 0, step.completed ? 1 : 0, id);
  });
  return true;
}
