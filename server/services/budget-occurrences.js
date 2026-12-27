/**
 * Modul: Budget - Vorkommen wiederkehrender Buchungen
 * Zweck: Rechnet die Faelligkeitstage einer Serie und schreibt ihre Vorkommen
 *        als Buchungen (generateRecurringInstances, materializeSeriesStart,
 *        freezeSeriesPast). Unveraendert aus routes/budget/helpers.js
 *        hierher verschoben, damit auch ein Dienst die erwarteten Buchungen
 *        eines Zeitraums anlegen kann - die Bank-Uebernahme braucht sie als
 *        Kandidaten des Abgleichs (services/bank/import.ts, FA-016). Dienste
 *        duerfen keine Route importieren (.dependency-cruiser.mjs,
 *        lower-layers-not-to-routes); routes/budget/helpers.js exportiert
 *        alles von hier weiter, die Aufrufer dort bleiben, wie sie sind.
 * Abhängigkeiten: db/tx.ts, services/budget-held-periods.js,
 *        services/budget-transfers.js, utils/timezone.js, utils/interval-date.js,
 *        public/shared/budget-recurrence.ts
 */

import { withTx } from '../db/tx.ts';
import { heldPeriods } from './budget-held-periods.js';
import { linkTransfer } from './budget-transfers.js';
import { monthsUntil } from '../utils/timezone.js';
import { dateKey } from '../utils/interval-date.js';
import { MAX_INTERVAL_COUNT } from '../../public/shared/budget-recurrence.ts';

/** Anzahl auf eine ganze Zahl in [1, MAX_INTERVAL_COUNT] bringen. */
export function normalizeIntervalCount(/** @type {unknown} */ value) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(n, MAX_INTERVAL_COUNT);
}

const MS_PER_DAY = 86_400_000;

/**
 * Alle Fälligkeitstage einer Serie innerhalb eines Monats, aufsteigend.
 *
 * Der Starttag selbst zählt nicht mit: dieses Vorkommen ist die erste Buchung,
 * die die Serie trägt - auch wenn ihr Datum seither einzeln korrigiert wurde.
 * Wochenserien liefern hier mehrere Tage - genau daran hing bisher, dass es
 * keine gab: die Materialisierung kannte nur einen Termin je Monat.
 *
 * @param {string} startDate  YYYY-MM-DD, Starttag der Serie (budget_series.start_date)
 * @param {string} interval   'weekly' | 'monthly' | 'yearly'
 * @param {number} count      Anzahl der Einheiten zwischen zwei Vorkommen
 * @param {string} month      YYYY-MM
 * @returns {string[]}        YYYY-MM-DD
 */
export function occurrenceDatesInMonth(startDate, interval, count, month) {
  const step = normalizeIntervalCount(count);
  const [y, m] = month.split('-').map(Number);
  const [sy, sm, sd] = startDate.split('-').map(Number);
  if (!y || !m || !sy) return [];

  if (interval === 'weekly') {
    const start      = Date.UTC(sy, sm - 1, sd);
    const monthStart = Date.UTC(y, m - 1, 1);
    const monthEnd   = Date.UTC(y, m, 0);
    const stepMs     = step * 7 * MS_PER_DAY;
    // Direkt zum ersten Vorkommen im Monat rechnen statt sich hinzuiterieren:
    // eine 2019 begonnene Wochenserie hat sonst hunderte Leerläufe je Aufruf.
    let i = Math.max(1, Math.ceil((monthStart - start) / stepMs));
    const dates = [];
    for (let at = start + i * stepMs; at <= monthEnd; at += stepMs) {
      if (at >= monthStart) dates.push(dateKey(new Date(at)));
    }
    return dates;
  }

  const monthsPer = (interval === 'yearly' ? 12 : 1) * step;
  const monthsDiff = (y - sy) * 12 + (m - sm);
  if (monthsDiff < 1 || monthsDiff % monthsPer !== 0) return [];
  // Monatsüberlauf kappen: der 31. wird im April zum 30.
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return [`${month}-${String(Math.min(sd, lastDay)).padStart(2, '0')}`];
}

/**
 * Die Serien einer Abfrage: Starttag und Werte aus der Definition, Rhythmus
 * und Eigentuemer vom Anker (#1035, #1545). Ob eine Zeile eine Serie traegt,
 * sagt die Definition - nicht mehr `recurrence_parent_id IS NULL`, das seit
 * #1035 nur "von Hand erfasst" heisst.
 */
const SERIES_SELECT = `
    SELECT a.id, a.transfer_entry_id, COALESCE(s.start_date, a.date) AS start_date, a.created_by, a.owner_id,
           a.recurrence_interval, a.recurrence_interval_count,
           a.recurrence_virtual, a.recurrence_confirm,
           s.title, s.amount, s.category, s.subcategory, s.account_id, s.visibility,
           s.grid_from, s.end_date
      FROM budget_series s
      JOIN budget_entries a ON a.id = s.anchor_id
     WHERE a.is_recurring = 1`;

/** Eine Serie aus dieser Abfrage. @param {any} database @param {number} anchorId @returns {any} */
export const seriesRow = (database, anchorId) => database.prepare(`${SERIES_SELECT} AND a.id = ?`).get(anchorId);

/**
 * Schreibt ein Vorkommen einer Serie an einem Tag - oder nichts, wenn es dort
 * schon eines gibt oder es geloescht (uebersprungen) wurde. Die eine Stelle,
 * an der aus einer Definition eine Buchung wird: generateRecurringInstances()
 * und materializeSeriesStart() teilen sie.
 * @param {any} database
 * @returns {(orig: object, date: string) => boolean} true, wenn eine Buchung entstand
 */
function occurrenceWriter(database) {
  const skipStmt = database.prepare(
    'SELECT 1 FROM budget_recurrence_skipped WHERE parent_id = ? AND date = ?'
  );
  const existsStmt = database.prepare(
    'SELECT id FROM budget_entries WHERE recurrence_parent_id = ? AND COALESCE(due_date, date) = ?'
  );
  const held = heldPeriods(database);
  const insertStmt = database.prepare(`
    INSERT INTO budget_entries
      (title, amount, category, subcategory, date, is_recurring, recurrence_parent_id,
       created_by, owner_id, visibility, is_pending, account_id)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
  `);
  // Die Zustaendigen der Serie auf die frische Instanz kopieren (#1057) - aus
  // der Definition, nicht vom Anker (#1035).
  const copyResponsiblesStmt = database.prepare(`
    INSERT OR IGNORE INTO budget_entry_responsibles (entry_id, user_id)
    SELECT ?, user_id FROM budget_series_responsibles WHERE anchor_id = ?
  `);

  const write = (/** @type {any} */ orig, /** @type {string} */ date) => {
    if (orig.transfer_entry_id) {
      const partner = database.prepare(`${SERIES_SELECT} AND a.id = ?`).get(orig.transfer_entry_id);
      if (!partner) throw new Error('Transfer series partner missing');
      return withTx(database, () => {
        if ((orig.grid_from && date < orig.grid_from) || (partner.grid_from && date < partner.grid_from)) return false;
        if (skipStmt.get(orig.id, date) || skipStmt.get(partner.id, date)) return false;
        const first = existsStmt.get(orig.id, date);
        const second = existsStmt.get(partner.id, date);
        if (first && second) return false;
        if (held(orig.id, date) || held(partner.id, date)) return false;
        if (first || second) throw new Error('Unpaired transfer occurrence');
        write({ ...orig, transfer_entry_id: null }, date);
        write({ ...partner, transfer_entry_id: null }, date);
        const firstId = existsStmt.get(orig.id, date).id;
        const secondId = existsStmt.get(partner.id, date).id;
        linkTransfer(database, firstId, secondId);
        return true;
      });
    }
    // VOR DER LETZTEN RASTERAENDERUNG ENTSTEHT NICHTS (#1545, Review-Befund in
    // #1585). Hat eine Serien-Aenderung den Starttag oder den Rhythmus
    // verschoben, stehen die Buchungen davor auf dem ALTEN Raster - ein
    // Vorkommen auf dem neuen daneben waere eine zweite Buchung fuer denselben
    // Zeitraum. Ein Monat davor, der noch nie aufgeschlagen wurde, bleibt
    // deshalb leer: welches Raster damals galt, weiss die Serie nicht mehr.
    if (orig.grid_from && date < orig.grid_from) return false;
    // Übersprungen (eine gelöschte Instanz) oder schon vorhanden? Beides wird am
    // Fälligkeitstag geprüft (`due_date`, sobald das Datum verlegt ist, #3489),
    // nicht am Monat: eine Wochenserie hat mehrere pro
    // Monat, und ein gelöschter Dienstag darf die übrigen nicht mitnehmen.
    // Eine Zahlung aus einem früheren Rhythmus hält ihren ganzen Zeitraum
    // (`covers_until`), solange es sie gibt: gelöscht gibt sie ihn wieder frei.
    if (skipStmt.get(orig.id, date)) return false;
    if (existsStmt.get(orig.id, date) || held(orig.id, date)) return false;

    // Materialisierte Instanz erbt Eigentümer + Sichtbarkeit der Serie
    // (#476/#505). Ohne das würde jede Instanz owner_id=NULL + visibility='shared'
    // (Spalten-Default) bekommen: eine private Serie würde im Haushalt sichtbar und
    // für die Eigentümer:in in scope=mine unsichtbar.
    // Verlangt die Serie eine Bestätigung (#637), entsteht die Buchung als
    // erwartet: sichtbar und planbar, aber in keiner Summe. Der Ursprung
    // selbst bleibt eine echte Buchung - er wurde von Hand eingetragen.
    // Das KONTO gehört in dieselbe Liste (#973): eine Dauerlastschrift geht
    // jeden Monat vom selben Konto ab. Es fehlte hier, seit es die Spalte
    // gibt, und die Wirkung war unauffällig, weil nur die erste Buchung von
    // Hand entsteht - ab dem zweiten Monat trug die Instanz kein Konto, und
    // wer nach Konto filtert, sah die Serie ab dort nicht mehr.
    //
    // AUSSER bei einer virtuellen Serie, und das ist keine Feinheit:
    // deren Instanzen sind Planwerte, keine Zahlungen. 1200 im Jahr stehen
    // dort als 100 je Monat, während die Bank einmal 1200 abbucht.
    // `listAccounts()` summiert jeden nicht-erwarteten Eintrag mit Konto in
    // den Saldo, und die Instanz trägt kein eigenes `recurrence_virtual` -
    // die Saldo-Abfrage könnte einen Planwert also gar nicht erkennen.
    // Gemessen: acht Monate einer virtuellen Jahresserie ergaben -800
    // Kontosaldo für eine Abbuchung, die noch gar nicht stattgefunden hat.
    // Ohne Konto bleibt der Saldo exakt so, wie er vor #973 war.
    const inheritsAccount = orig.recurrence_virtual ? null : (orig.account_id ?? null);
    const created = insertStmt.run(
      orig.title, orig.amount, orig.category, orig.subcategory || '', date,
      orig.id, orig.created_by, orig.owner_id, orig.visibility || 'shared',
      orig.recurrence_confirm ? 1 : 0, inheritsAccount,
    );

    // ZUSTAENDIGE ERBEN MIT (#1057). Anders als das Konto gilt das auch fuer
    // virtuelle Serien: das Etikett bewegt kein Geld, es kann also keinen
    // Saldo verfaelschen - und "wer kuemmert sich darum" ist am Planwert
    // genauso richtig wie an der Zahlung. Als eigene Anweisung statt im
    // INSERT, weil die Zustaendigkeit in einer n:m-Tabelle liegt.
    copyResponsiblesStmt.run(created.lastInsertRowid, orig.id);
    return true;
  };
  return write;
}

/**
 * Die Faelligkeitstage einer Serie (Zeile aus SERIES_SELECT) in einem Monat.
 *
 * Virtuelle Serien tragen in der Definition bereits den Monatsanteil: sie
 * kommen in JEDEM Monat einmal vor, am Tag des Starts, unabhaengig vom
 * Rhythmus - auch Wochenserien, deren Anteil sonst ueber den Monat verstreut
 * laege, ohne dass eine der Buchungen die Zahlung waere.
 * @param {{ recurrence_virtual?: number, start_date: string, recurrence_interval?: string,
 *   recurrence_interval_count?: number, end_date?: string | null }} orig
 * @param {string} month  YYYY-MM
 * @returns {string[]}
 */
export function seriesDatesInMonth(orig, month) {
  let dates;
  if (!orig.recurrence_virtual) {
    dates = occurrenceDatesInMonth(orig.start_date, orig.recurrence_interval || 'monthly',
      orig.recurrence_interval_count ?? 1, month);
  } else {
    const [y, m] = month.split('-').map(Number);
    const day = Math.min(parseInt(orig.start_date.split('-')[2], 10), new Date(Date.UTC(y, m, 0)).getUTCDate());
    dates = [`${month}-${String(day).padStart(2, '0')}`];
  }
  const endDate = orig.end_date;
  return endDate ? dates.filter((d) => d <= endDate) : dates;
}

/**
 * Erstellt fehlende Instanzen wiederkehrender Budget-Einträge für den angefragten Monat.
 * Läuft idempotent - bereits vorhandene oder explizit übersprungene Instanzen werden ignoriert.
 *
 * Virtuelle Serien (recurrence_virtual = 1) halten in der Definition bereits den
 * geglätteten Monatsanteil (amount); es wird in JEDEM Monat eine Instanz erzeugt.
 * Nicht-virtuelle Serien erzeugen den vollen Betrag nur in Fälligkeitsmonaten
 * (an den Tagen aus occurrenceDatesInMonth).
 *
 * DIE WERTE KOMMEN AUS DER DEFINITION, NICHT VOM ANKER (#1035). Titel, Betrag,
 * Kategorie, Unterkategorie, Konto, Sichtbarkeit und Zustaendige stehen in
 * `budget_series` / `budget_series_responsibles`; der Anker - die erste, von
 * Hand erfasste Buchung - traegt nur noch seine eigenen. Bis v227 las diese
 * Funktion sie von dort, und deshalb schrieb jede Serien-Aenderung auf eine
 * Buchung, die schon passiert war. Vom Anker kommen weiterhin der Rhythmus und
 * Ersteller/Eigentuemer, die nie wechseln.
 *
 * AUCH DER STARTTAG KOMMT AUS DER DEFINITION (#1545), nicht aus dem Datum der
 * ersten Buchung. Aus ihm folgt das ganze Raster (Tag im Monat, Wochentag,
 * "alle N"); stand er am Anker, verschob eine Korrektur NUR der ersten Buchung
 * jedes Vorkommen, das noch nicht angelegt war. Ohne Starttag (eine Zeile, die
 * an v229 vorbei entstand) gilt das Datum des Ankers - das Verhalten bis v228.
 * @param {any} database
 * @param {string} month  YYYY-MM
 */
export function generateRecurringInstances(database, month) {
  // Alle laufenden Serien, die vor diesem Monat begonnen haben und noch nicht enden.
  const originals = database.prepare(`
    ${SERIES_SELECT}
       AND strftime('%Y-%m', COALESCE(s.start_date, a.date)) < ?
       AND (s.end_date IS NULL OR strftime('%Y-%m', s.end_date) >= ?)
  `).all(month, month);

  const writeOccurrence = occurrenceWriter(database);

  for (const orig of originals) {
    for (const date of seriesDatesInMonth(orig, month)) writeOccurrence(orig, date);
  }
}

/**
 * Legt das Vorkommen AM Starttag einer Serie an (#1545).
 *
 * generateRecurringInstances() laesst den Starttag bewusst aus: dieses
 * Vorkommen ist die erste Buchung, der Anker - auch nachdem ihr Datum einzeln
 * korrigiert wurde. Verlegt "alle kuenftigen aendern" den Starttag aber,
 * waehrend die erste Buchung schon gebucht ist, bleibt sie, wo sie war (sie
 * behaelt ihre Werte, #1035), und der neue Starttag hat keine Buchung. Liegt
 * er ab heute, entsteht sie hier; was davor liegt, ist gebucht und wird von
 * einer Serien-Aenderung nicht mehr angefasst.
 * @param {any} database
 * @param {number} anchorId
 */
export function materializeSeriesStart(database, anchorId) {
  const orig = database.prepare(`${SERIES_SELECT} AND a.id = ?`).get(anchorId);
  if (orig) occurrenceWriter(database)(orig, orig.start_date);
}

/**
 * Friert die Vergangenheit einer Serie ein, BEVOR sich ihr Raster aendert
 * (#1545, Entscheidung in #1585): jedes Vorkommen vom Monat nach dem Start
 * bis vor `cutoffDate`, das noch nicht angelegt ist, entsteht jetzt - im
 * ALTEN Raster, mit den Werten der Definition, wie es ein Aufruf des Monats
 * vor der Aenderung angelegt haette.
 *
 * Ohne das waere ein vergangener Monat, der nie aufgeschlagen wurde, nach der
 * Aenderung leer: vor grid_from entsteht nichts mehr, und das alte Raster
 * kennt danach niemand. Vorhandene und geloeschte (uebersprungene) Vorkommen
 * laesst occurrenceWriter() stehen, ein zweiter Aufruf legt also nichts
 * doppelt an. Laeuft in der Transaktion des Aufrufers, vor jeder Aenderung
 * an Anker und Definition.
 *
 * Menge: der kleinste Schritt ist eine Woche (52 im Jahr). Gemessen, einmalig
 * je Aenderung: woechentlich seit 2000 rund 1400 Zeilen in 24 ms, seit 1970
 * rund 3000 in 54 ms; das Aeusserste, was die Datumspruefung zulaesst
 * (woechentlich seit dem Jahr 1000), rund 54.000 in 0,9 s. Linear nur dank
 * idx_budget_parent_due (v296) - ohne ihn las jede Existenzfrage alle
 * Buchungen der Serie. Eine Obergrenze gibt es deshalb nicht: sie risse
 * genau die Luecken wieder auf, die das Einfrieren schliesst.
 * @param {any} database
 * @param {number} anchorId
 * @param {string} cutoffDate  YYYY-MM-DD, aus gridStartAfterConfirmed(): heute in der
 *   Haushaltszone oder das Ende des Zeitraums der letzten bestaetigten Buchung
 * @returns {number} neu angelegte Vorkommen
 */
export function freezeSeriesPast(database, anchorId, cutoffDate) {
  const orig = seriesRow(database, anchorId);
  if (!orig) return 0;
  const writeOccurrence = occurrenceWriter(database);
  let created = 0;
  for (const date of seriesDatesBefore(orig, cutoffDate)) if (writeOccurrence(orig, date)) created += 1;
  return created;
}

/**
 * Die Faelligkeitstage einer Serie auf ihrem jetzigen Raster vor `cutoffDate`.
 * @param {any} orig  eine Zeile aus SERIES_SELECT
 * @param {string} cutoffDate  YYYY-MM-DD
 * @returns {Generator<string>}
 */
export function* seriesDatesBefore(orig, cutoffDate) {
  // Wie generateRecurringInstances(): ab dem Monat NACH dem Starttag (dessen
  // Monat gehoert der ersten Buchung), und vor einer frueheren
  // Rasteraenderung entsteht ohnehin nichts (grid_from) - dort beginnen.
  let [y, m] = orig.start_date.slice(0, 7).split('-').map(Number);
  m += 1;
  if (orig.grid_from) {
    const [gy, gm] = orig.grid_from.slice(0, 7).split('-').map(Number);
    if (gy * 12 + gm > y * 12 + m) { y = gy; m = gm; }
  }
  for (const month of monthsUntil(y * 12 + m - 1, cutoffDate)) {
    for (const date of seriesDatesInMonth(orig, month)) if (date < cutoffDate) yield date;
  }
}
