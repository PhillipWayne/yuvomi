/**
 * Modul: Budget-Tracker – Sichtbarkeit und Ausgabeform der Buchungen
 * Zweck: Haushalts-Modus, Sichtbarkeits-/Scope-Filter, Kategorie- und
 *        Haendler-Ausdruck fuer Aggregationen und Filter, Maskierung, die
 *        Schreibregel und die Form, in der eine Buchung den Server verlaesst
 *        (ohne `bank_match_prev`, mit `bank_matched`). Bis zur Bankanbindung
 *        Teil von helpers.js, das diese Helfer weiter unter denselben Namen
 *        anbietet.
 */

import * as db from '../../db.js';
import {
  budgetDetailsVisibleWhere,
  budgetScopeWhere,
  budgetDetailsHiddenWhere,
  canEditEntry,
  resolveBudgetMode,
  maskBudgetEntry,
  BUDGET_MASKED_CATEGORY,
  BUDGET_NONE_CATEGORY,
  visibleWhere,
} from '../../authorize/index.ts';

// --------------------------------------------------------
// Persönlich/geteilt (#476/#505): Haushalts-Modus + Sichtbarkeits-Enforcement.
// Im 'shared'-Modus (Default/Altverhalten) ist alles ungefiltert; erst der
// 'personal'-Modus filtert nach Sichtbarkeit (private/shared) und Ansichts-Scope.
// --------------------------------------------------------

/** Liest den Haushalts-Budget-Modus aus sync_config (geteilter Helfer). */
export function getBudgetMode() {
  return resolveBudgetMode(db.get());
}

/**
 * Betrachtende User-ID (Session oder Token-Auth). requireAuth setzt authUserId immer.
 * @param {any} req
 * @returns {number}
 */
function viewerId(req) {
  return req.authUserId || req.session.userId;
}

/**
 * Baut das Sichtbarkeits-/Scope-WHERE-Fragment (positionale ?-Binds) für einen
 * Lesepfad. Im shared-Modus leer. `scoped:true` fügt den Mein/Haushalt-Filter
 * hinzu (nur für die Eintragsliste/Aggregation sinnvoll; Loans/Subs nutzen
 * scoped:false und folgen nur der Sichtbarkeit).
 *
 * @param {any} req
 * @param {string} alias
 * @param {{ scoped?: boolean }} [options]
 * @returns {{ clause: string, params: number[] }}  clause beginnt mit ' AND ' oder ''
 */
export function budgetFilter(req, alias, { scoped = true } = {}) {
  const mode = getBudgetMode();
  if (mode !== 'personal') return { clause: '', params: [] };
  const me = viewerId(req);
  let clause = ` AND ${visibleWhere('budget', alias, '?', { mode })}`;
  const params = [me];
  if (scoped) {
    const scope = req.query.scope === 'household' ? 'household' : 'mine';
    clause += ` AND ${budgetScopeWhere(scope, alias, '?')}`;
    if (scope === 'mine') params.push(me); // household-Fragment hat keinen Bind
  }
  return { clause, params };
}

/**
 * Wer sieht die erwarteten Abo-Zahlungen der Folgemonate (#1844)? Das
 * WHERE-Fragment fuer services/subscription-budget-projection.js, Aliase `b`
 * (die verknuepfte Buchung) und `sub` (das Abo).
 *
 * AUSLASSEN STATT MASKIEREN, und zwar an EINER Stelle. Eine erwartete Zeile
 * bekommt nur, wer
 *   - die gebuchte Zeile in dieser Ansicht sieht (budgetFilter, wie jede Buchung),
 *   - sie MIT IHREM ZWECK sieht (budgetDetailsVisibleWhere), und
 *   - das Abo selbst sieht (budgetVisibilityWhere, die Regel der Abo-Liste).
 *
 * Eine Buchung, die nur ihren Betrag teilt, bleibt maskiert in der Liste
 * stehen, weil ihr Betrag in den Summen steckt und sie ohne die Zeile nicht
 * aufgingen (#659). Eine erwartete Zeile steckt in KEINER Summe - ihr Fehlen
 * verfaelscht nichts. Maskiert waere sie dagegen eine Reihe gleicher Betraege
 * im Rhythmus eines Abos: der Zweck, nur ohne Titel, und gegen die Abo-Liste
 * zu lesen. Das ist die Faustregel aus authorize/rows/budget.ts: geht es
 * um den Zweck und gibt es keinen Saldo, den ein Weglassen verfaelscht, gilt
 * die Zweck-Regel. Eine maskierte erwartete Zeile gibt es deshalb nicht, und
 * damit auch keine Form, an der man sie erkennen koennte.
 *
 * @param {any} req
 * @returns {{ clause: string, params: number[] }}  clause beginnt mit ' AND ' oder ''
 */
export function expectedSubscriptionFilter(req) {
  const mode = getBudgetMode();
  if (mode !== 'personal') return { clause: '', params: [] };
  const me = viewerId(req);
  const entry = budgetFilter(req, 'b');
  return {
    clause: `${entry.clause}`
      + ` AND ${budgetDetailsVisibleWhere('b', '?', { mode })}`
      + ` AND ${visibleWhere('budget', 'sub', '?', { mode })}`,
    params: [...entry.params, me, me],
  };
}

/**
 * Kategorie-Ausdruck für Aggregationen (#659). Fremde 'shared_amount'-Einträge
 * laufen unter einem neutralen Sammel-Bucket statt unter ihrer echten
 * Kategorie - sonst verriete ausgerechnet die Kategorie-Auswertung den Zweck,
 * den die Stufe schützt, obwohl der Betrag korrekt mitzählt.
 *
 * Der Bind gehört in die SELECT-Liste und damit VOR die WHERE-Binds:
 *   .all(...categoryExpr.params, from, to, ...filter.params)
 *
 * @param {any} req
 * @param {string} alias
 * @param {string} [category]
 * @returns {{ expr: string, params: number[] }}
 */
export function budgetCategoryExpr(req, alias, category = `${alias}.category`) {
  const mode = getBudgetMode();
  if (mode !== 'personal') return { expr: category, params: [] };
  return {
    expr: `CASE WHEN ${budgetDetailsHiddenWhere(alias, '?', { mode })}`
        + ` THEN '${BUDGET_MASKED_CATEGORY}' ELSE ${category} END`,
    params: [viewerId(req)],
  };
}

/**
 * Maskiert die Zweck-Felder fremder 'shared_amount'-Einträge in einer bereits
 * geladenen Liste (#659). Betrag, Datum und Konto bleiben stehen; der Saldo
 * bleibt dadurch aus der Liste nachvollziehbar.
 * @param {any} req
 * @param {any[]} rows
 * @returns {any[]}
 */
export function maskEntries(req, rows) {
  const mode = getBudgetMode();
  if (mode !== 'personal') return rows;
  const me = viewerId(req);
  return rows.map((row) => maskBudgetEntry(row, me, mode));
}

/**
 * Prüft Schreib-Berechtigung im personal-Modus; im shared-Modus immer erlaubt.
 * @param {any} req
 * @param {any} row
 */
export function mayEdit(req, row) {
  if (getBudgetMode() !== 'personal') return true;
  return canEditEntry(row, { id: viewerId(req) });
}

/**
 * Haendler-Ausdruck fuer Filter und Auswertungen (FA-007, FA-018), das
 * Gegenstueck zu budgetCategoryExpr(). Eine Buchung ohne Haendler laeuft unter
 * `__none__`; fremde 'shared_amount'-Eintraege laufen unter dem Sammel-Bucket
 * `__private__`, sonst verriete ein Filter oder eine Haendler-Auswertung genau
 * den Zweck, den die Stufe verbirgt. Der Bind gehoert an die Stelle des
 * Ausdrucks, also VOR den Vergleichswert.
 *
 * @param {any} req
 * @param {string} alias
 * @returns {{ expr: string, params: number[] }}
 */
export function budgetMerchantExpr(req, alias) {
  const merchant = `CASE WHEN COALESCE(${alias}.merchant, '') = '' THEN '${BUDGET_NONE_CATEGORY}' ELSE ${alias}.merchant END`;
  const mode = getBudgetMode();
  if (mode !== 'personal') return { expr: merchant, params: [] };
  return {
    expr: `CASE WHEN ${budgetDetailsHiddenWhere(alias, '?', { mode })}`
        + ` THEN '${BUDGET_MASKED_CATEGORY}' ELSE ${merchant} END`,
    params: [viewerId(req)],
  };
}

/**
 * Die Form, in der eine Buchung den Server verlaesst (Pflichtenheft,
 * "Sichtbarkeit"). `bank_match_prev` haelt den Zustand vor dem Abgleich samt
 * Rohdaten des Bankumsatzes - Haendler und Verwendungszweck auch dann, wenn das
 * Konto inzwischen privat ist. Es verlaesst den Server nie; nach aussen gibt es
 * nur `bank_matched` (ja/nein). Eine Zeile ohne die Spalte (eine erwartete
 * Abo-Zahlung, eine Teilauswahl) bleibt, wie sie ist.
 * @param {any} row
 * @returns {any}
 */
export function presentEntry(row) {
  if (!row || !Object.hasOwn(row, 'bank_match_prev')) return row;
  const { bank_match_prev: previous, ...rest } = row;
  return { ...rest, bank_matched: previous != null };
}

/** Die Herkunftswerte einer Buchung (budget_entries.origin). */
const ENTRY_ORIGINS = ['manual', 'bank'];

/**
 * Die Filter `merchant` und `origin` der Buchungsliste (B13, FA-013, FA-018).
 *
 * `merchant` vergleicht mit budgetMerchantExpr(), also mit der Sicht der
 * Antwort: `__none__` trifft Buchungen ohne Haendler, `__private__` die fremden
 * 'shared_amount'-Buchungen, deren Haendler verborgen ist - genau die
 * Sammelposten der Haendler-Auswertung, damit jede ihrer Zeilen einen Drilldown
 * hat. Ein echter Haendler trifft nur Buchungen, deren Details der Betrachter
 * sieht. `origin` ist `manual` oder `bank`; ein anderer Wert filtert nicht.
 *
 * `expected` sagt, ob erwartete Abo-Zahlungen den Filter passieren: sie haben
 * keinen Haendler und stammen nicht von der Bank.
 *
 * @param {any} req
 * @param {string} alias
 * @returns {{ clause: string, params: unknown[], expected: boolean }}  clause beginnt mit ' AND ' oder ''
 */
export function entryListFilters(req, alias) {
  const first = (/** @type {unknown} */ value) => (Array.isArray(value) ? value[0] : value);
  const merchant = first(req.query.merchant);
  const origin = first(req.query.origin);
  let clause = '';
  const params = [];
  if (typeof merchant === 'string' && merchant !== '') {
    const expr = budgetMerchantExpr(req, alias);
    clause += ` AND ${expr.expr} = ?`;
    params.push(...expr.params, merchant);
  }
  if (ENTRY_ORIGINS.includes(origin)) {
    clause += ` AND ${alias}.origin = ?`;
    params.push(origin);
  }
  const merchantFits = typeof merchant !== 'string' || merchant === '' || merchant === BUDGET_NONE_CATEGORY;
  return { clause, params, expected: merchantFits && origin !== 'bank' };
}
