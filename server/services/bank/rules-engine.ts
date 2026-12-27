/**
 * Module: bank - B7, the categorisation rules applied to a transaction
 * Purpose: Finds the category of a new bank booking: the FIRST valid rule of
 *          the owner of the linked account, in the order of the rule list,
 *          whose term is contained in the searched field - compared after NFC
 *          normalisation and toLowerCase(), so upper and lower case do not
 *          matter (FA-013, A-09 to A-12). No rule -> `__unassigned__`.
 *
 * A rule is VALID while its category still exists, and its subcategory (if it
 * names one) still belongs to that category. A deleted category makes the rule
 * inert instead of writing a key no list knows.
 *
 * The rules are loaded once per import and matched in memory (NFA-006). Rule
 * management (create, order, apply to "unassigned") is B9 (rules.ts); it
 * matches with firstMatchingRule() as well, so both decide alike.
 *
 * Dependencies: none besides the connection passed in. Erasable TS only.
 */

type RuleField = 'merchant' | 'remittance' | 'both';

export type BankRule = {
  id: number;
  term: string;
  field: RuleField;
  category: string;
  subcategory: string;
  sortOrder: number;
  /** The term as compared: NFC, lower case, trimmed. */
  needle: string;
};

export type RuleMatch = { ruleId: number; category: string; subcategory: string };

type RulesDb = {
  prepare: (sql: string) => { all: (...args: unknown[]) => unknown[] };
};

/** The form both sides of a comparison take: NFC, then toLowerCase(). */
function normalizeForMatch(text: string): string {
  return text.normalize('NFC').toLowerCase();
}

/** The valid rules of `ownerId`, in the order of the rule list. */
export function loadOwnerRules(database: RulesDb, ownerId: number): BankRule[] {
  const rows = database.prepare(`
    SELECT r.id, r.term, r.field, r.category, r.subcategory, r.sort_order
      FROM budget_bank_rules r
     WHERE r.owner_id = ?
       AND EXISTS (SELECT 1 FROM budget_categories c WHERE c.key = r.category)
       AND (r.subcategory = ''
            OR EXISTS (SELECT 1 FROM budget_subcategories s
                        WHERE s.key = r.subcategory AND s.category_key = r.category))
     ORDER BY r.sort_order ASC, r.id ASC
  `).all(ownerId) as Array<{
    id: number; term: string; field: RuleField; category: string; subcategory: string; sort_order: number;
  }>;
  return rows
    .map((row) => ({
      id: row.id,
      term: row.term,
      field: row.field,
      category: row.category,
      subcategory: row.subcategory || '',
      sortOrder: row.sort_order,
      needle: normalizeForMatch(String(row.term)).trim(),
    }))
    .filter((rule) => rule.needle.length > 0);
}

type Prepared = { merchant: string; remittance: string };

function prepare(text: { merchant: string | null; remittance: string | null }): Prepared {
  return {
    merchant: text.merchant ? normalizeForMatch(text.merchant) : '',
    remittance: text.remittance ? normalizeForMatch(text.remittance) : '',
  };
}

function matchesPrepared(rule: BankRule, text: Prepared): boolean {
  if (rule.field === 'merchant') return text.merchant.includes(rule.needle);
  if (rule.field === 'remittance') return text.remittance.includes(rule.needle);
  return text.merchant.includes(rule.needle) || text.remittance.includes(rule.needle);
}

/** The first matching rule, or null. `rules` must be in list order (loadOwnerRules). */
export function firstMatchingRule(
  rules: readonly BankRule[],
  text: { merchant: string | null; remittance: string | null },
): RuleMatch | null {
  if (rules.length === 0) return null;
  const prepared = prepare(text);
  for (const rule of rules) {
    if (matchesPrepared(rule, prepared)) return { ruleId: rule.id, category: rule.category, subcategory: rule.subcategory };
  }
  return null;
}
