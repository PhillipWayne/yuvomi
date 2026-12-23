/**
 * Modul: Budget-Tracker – Plan-vs-Ist des Budgetplans (Discussion #468)
 * Zweck: `computePlanProgress()` und der reservierte Schlüssel des Sparziels.
 *        Unverändert aus server/routes/budget/plans.js hierher verschoben,
 *        damit die Grenzen und Hinweise (B10, services/budget-limits.ts) und
 *        über sie die Abruf-Zusammenfassung (B8) denselben Stand rechnen wie
 *        der Monatsplan - Dienste dürfen keine Route importieren
 *        (dependency-cruiser `lower-layers-not-to-routes`). Die Route
 *        exportiert beides weiter unter denselben Namen.
 *        Neu ist nur `options.currentMonth`: wer den laufenden Monat schon in
 *        der Zeitzone des Haushalts kennt (B10), gibt ihn mit; ohne die Angabe
 *        gilt wie bisher der Monat der Server-Uhr.
 * Abhängigkeiten: keine. Erasable TS syntax only.
 */

// Reservierter Kategorie-Schlüssel für das Monats-Sparziel in budget_plans.
// '__savings__' kann nicht mit einem echten Kategorie-Slug kollidieren (slugify
// entfernt Unterstriche an den Rändern nicht, aber Nutzerkategorien sind lesbare
// Wörter; zusätzlich validiert das Schreiben gegen die echten Kategorie-Keys).
export const BUDGET_SAVINGS_KEY = '__savings__';

type Statement = { all: (...args: unknown[]) => unknown[]; get: (...args: unknown[]) => unknown };
export type PlanProgressDb = { prepare: (sql: string) => Statement };

/** WHERE-Fragment aus budgetFilter(): beginnt mit ' AND ' oder ist leer. */
type PlanFilter = Readonly<{ clause: string; params: readonly unknown[] }>;
/** Kategorie-Ausdruck aus budgetCategoryExpr(). */
type PlanCategoryExpr = Readonly<{ expr: string; params: readonly unknown[] }>;
export type PlanContext =
  | Readonly<{ filter: PlanFilter; categoryExpr: PlanCategoryExpr; householdWide?: undefined }>
  | Readonly<{ householdWide: true; filter?: undefined; categoryExpr?: undefined }>;

type PlanRow = {
  category: string;
  planned: number;
  actual: number;
  remaining: number;
  ratio: number;
  /** Nur im laufenden Monat ein Urteil, sonst null (#1005). */
  over: boolean | null;
};

export type PlanProgress = {
  month: string;
  isCurrentMonth: boolean;
  plans: PlanRow[];
  savings: { planned: number; actual: number; remaining: number; ratio: number; met: boolean | null; income: number } | null;
  totalPlanned: number;
  totalActual: number;
};

const HOUSEHOLD_WIDE = Object.freeze({
  f: Object.freeze({ clause: '', params: Object.freeze([]) }),
  c: Object.freeze({ expr: 'category', params: Object.freeze([]) }),
});

/** Betrag auf Cent gerundet, wie `cents()` in routes/budget/helpers.js. */
function cents(value: unknown): number {
  return Math.round(Number(value || 0) * 100) / 100;
}

/** Der Monat der Server-Uhr (YYYY-MM), wie `thisMonthLocalKey()` in routes/budget/helpers.js. */
function serverMonthKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Prueft den Kontext von computePlanProgress; wirft bei fehlendem oder halbem. */
function planContext(context: unknown): { f: PlanFilter; c: PlanCategoryExpr } {
  const { filter, categoryExpr, householdWide } = (context || {}) as {
    filter?: { clause?: unknown; params?: unknown };
    categoryExpr?: { expr?: unknown; params?: unknown };
    householdWide?: unknown;
  };
  const isFilter = filter && typeof filter.clause === 'string' && Array.isArray(filter.params);
  const isExpr = categoryExpr && typeof categoryExpr.expr === 'string' && categoryExpr.expr !== ''
    && Array.isArray(categoryExpr.params);
  if (householdWide === true && filter === undefined && categoryExpr === undefined) return HOUSEHOLD_WIDE;
  if (householdWide === undefined && isFilter && isExpr) {
    return { f: filter as PlanFilter, c: categoryExpr as PlanCategoryExpr };
  }
  throw new TypeError('computePlanProgress: context needs { filter, categoryExpr } '
    + 'from budgetFilter()/budgetCategoryExpr(), or an explicit { householdWide: true }');
}

/**
 * Berechnet Plan-vs-Ist für einen Monat.
 * Plan = stetiger Monatsbetrag je Ausgabenkategorie; Ist = tatsächliche Ausgaben
 * des Monats (positiv dargestellt). Das Sparziel vergleicht den geplanten Betrag
 * mit dem Netto-Saldo (Einnahmen − Ausgaben) des Monats.
 *
 * **Kein Urteil über die Vergangenheit (#1005).** `budget_plans` haelt EINEN Betrag je
 * Kategorie ohne Zeitachse - kein `created_at`, und `updated_at` wird bei jeder Aenderung
 * ueberschrieben. Die DB weiss also nicht, was der Plan in einem frueheren Monat sagte.
 * Wer heute seinen Plan senkt, drehte damit das „ueber Budget" auf laengst abgeschlossenen
 * Monaten um. Fuer jeden Monat ausser dem laufenden bleiben `over`/`met` deshalb `null`:
 * geplant und ist sind Tatsachen und werden weiter geliefert, das Urteil nicht. Faellt
 * spaeter eine echte Plan-Historie an (#1001), kann `isCurrentMonth` ersatzlos weg.
 *
 * **Ist ist das, was der Betrachter sieht (#659).** Im personal-Modus gilt dieselbe
 * Regel wie in Summary und Statistik: `filter` aus budgetFilter() (Sichtbarkeit +
 * Mein/Haushalt-Scope), `categoryExpr` aus budgetCategoryExpr(). Fremde private
 * Buchungen zaehlen dann gar nicht, fremde 'shared_amount'-Betraege nur im
 * Sammel-Bucket '__private__'. Fuer den gibt es keinen Plan, er taucht also in
 * keiner Zeile auf und fliesst nur in Einnahmen und Saldo des Sparziels - wie
 * in der Uebersicht, wo sein Betrag zaehlt, sein Zweck aber nicht.
 *
 * **DER KONTEXT IST PFLICHT, FAIL-CLOSED.** Wer einer Person antwortet - Route,
 * Widget, Benachrichtigung -, gibt `{ filter, categoryExpr }` mit. Ein bewusst
 * betrachterloser Aufrufer sagt `{ householdWide: true }` und bekommt den ganzen
 * Haushalt ohne Sichtbarkeit (Altverhalten, identisch zum shared-Modus). Fehlt
 * beides, wirft die Funktion: ein stiller Default auf "alles" hiesse, dass ein
 * kuenftiger Aufrufer, der die Argumente vergisst, fremde private Ausgaben
 * wieder ueber ihre Kategorie-Summe verraet - und zwar gruen, ohne Fehler.
 *
 * @param database
 * @param month  YYYY-MM
 * @param context  `{ filter, categoryExpr }` oder `{ householdWide: true }`
 * @param options  `currentMonth`: der laufende Monat (YYYY-MM); ohne Angabe der der Server-Uhr
 */
export function computePlanProgress(
  database: PlanProgressDb,
  month: string,
  context: PlanContext,
  options: { currentMonth?: string } = {},
): PlanProgress {
  const { f, c } = planContext(context);
  const from = `${month}-01`;
  const to   = `${month}-31`;
  const isCurrentMonth = month === (options.currentMonth ?? serverMonthKey());

  const planRows = database.prepare('SELECT category, amount FROM budget_plans').all() as { category: string; amount: number }[];
  const planMap  = new Map(planRows.map((r) => [r.category, cents(r.amount)]));

  // Ist-Ausgaben je Kategorie (als positive Beträge) für den Monat.
  // GROUP BY 1, nicht GROUP BY category: bei gleichnamigem Output-Alias gewinnt
  // in SQLite die ECHTE Spalte, und der maskierte Betrag landete wieder unter
  // seiner echten Kategorie. Der Bind des Ausdrucks steht in der SELECT-Liste,
  // also VOR den WHERE-Binds. Erwartete Buchungen zaehlen nicht (#637).
  const spentRows = database.prepare(`
    SELECT ${c.expr} AS category, SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS spent
    FROM budget_entries WHERE date BETWEEN ? AND ?${f.clause} AND is_pending = 0 AND transfer_entry_id IS NULL GROUP BY 1
  `).all(...c.params, from, to, ...f.params) as { category: string; spent: number | null }[];
  const spentMap = new Map(spentRows.map((r) => [r.category, cents(r.spent || 0)]));

  const plans: PlanRow[] = [];
  for (const [category, planned] of planMap) {
    if (category === BUDGET_SAVINGS_KEY) continue;
    const actual = spentMap.get(category) || 0;
    plans.push({
      category,
      planned,
      actual,
      remaining: cents(planned - actual),
      ratio: planned > 0 ? actual / planned : 0,
      over: isCurrentMonth ? actual > planned + 0.005 : null,
    });
  }
  // Höchste Auslastung zuerst → die Familie sieht gefährdete Budgets oben.
  plans.sort((a, b) => b.ratio - a.ratio);

  const totalPlanned = cents(plans.reduce((s, p) => s + p.planned, 0));
  const totalActual  = cents(plans.reduce((s, p) => s + p.actual, 0));

  const totals = database.prepare(`
    SELECT SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS income,
           SUM(amount) AS balance
    FROM budget_entries WHERE date BETWEEN ? AND ?${f.clause} AND is_pending = 0 AND transfer_entry_id IS NULL
  `).get(from, to, ...f.params) as { income: number | null; balance: number | null };
  const income  = cents(totals.income || 0);
  const balance = cents(totals.balance || 0); // Netto-Ersparnis des Monats

  const savingsPlanned = planMap.get(BUDGET_SAVINGS_KEY);
  const savings = savingsPlanned != null ? {
    planned: savingsPlanned,
    actual: balance,
    remaining: cents(savingsPlanned - balance),
    ratio: savingsPlanned > 0 ? balance / savingsPlanned : 0,
    met: isCurrentMonth ? balance >= savingsPlanned - 0.005 : null,
    income,
  } : null;

  return { month, isCurrentMonth, plans, savings, totalPlanned, totalActual };
}
