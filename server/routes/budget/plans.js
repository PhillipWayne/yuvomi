/**
 * Modul: Budget-Tracker – Budgetplan (Discussion #468)
 * Zweck: geplantes/geschätztes Monatsbudget je Ausgabenkategorie + Sparziel; Plan-vs-Ist.
 */

import express from 'express';
import { validateRequest } from '../../api/validate-request.ts';
import * as db from '../../db.js';
import { num, collectErrors } from '../../api/formats.ts';
import { BUDGET_SAVINGS_KEY, computePlanProgress } from '../../services/budget-plan-progress.ts';
import {
  cents, thisMonthLocalKey, validExpenseCategoryKeys, budgetFilter, budgetCategoryExpr,
} from './helpers.js';

const router = express.Router();

// Plan-vs-Ist rechnet seit den Grenzen und Hinweisen (B10) der Dienst
// services/budget-plan-progress.ts; die Namen bleiben hier exportiert.
export { BUDGET_SAVINGS_KEY, computePlanProgress };

/**
 * GET /api/v1/budget/plans
 * Budgetplan-Fortschritt für einen Monat: geplant vs. Ist je Kategorie + Sparziel.
 * Query: ?month=YYYY-MM (default: aktueller Monat)
 */
router.get('/plans', validateRequest(), (req, res) => {
  // `month` is `YYYY-MM` with a month 01-12 or absent: the schema refuses
  // anything else (#2810), the fallback is only the default.
  const month = req.query.month || thisMonthLocalKey();
  // Sichtbarkeit/Scope wie Summary und Statistik (#476/#505/#659).
  res.json({
    data: computePlanProgress(db.get(), month, {
      filter: budgetFilter(req, 'budget_entries'),
      categoryExpr: budgetCategoryExpr(req, 'budget_entries'),
    }),
  });
});

/**
 * PUT /api/v1/budget/plans/:category
 * Legt den geplanten Monatsbetrag einer Ausgabenkategorie (oder das Sparziel via
 * BUDGET_SAVINGS_KEY) fest. Body: { amount } — positiv, sonst 400.
 */
router.put('/plans/:category', validateRequest(), (req, res) => {
  const category  = req.params.category;
  const isSavings = category === BUDGET_SAVINGS_KEY;
  if (!isSavings && !validExpenseCategoryKeys().includes(category))
    return res.status(400).json({ error: 'Invalid category.', code: 400 });

  const vAmount = num(req.body.amount, 'Amount', { required: true });
  const errors  = collectErrors([vAmount]);
  if (errors.length) return res.status(400).json({ error: errors.join(' '), code: 400 });
  if (!(vAmount.value > 0))
    return res.status(400).json({ error: 'Amount must be greater than zero.', code: 400 });

  const amount = cents(vAmount.value);
  db.get().prepare(`
    INSERT INTO budget_plans (category, amount, created_by, updated_at)
    VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    ON CONFLICT(category) DO UPDATE SET
      amount = excluded.amount, updated_at = excluded.updated_at
  `).run(category, amount, req.authUserId || req.session.userId);

  res.json({ data: { category, amount } });
});

/**
 * DELETE /api/v1/budget/plans/:category
 * Entfernt den Budgetplan einer Kategorie bzw. das Sparziel.
 */
router.delete('/plans/:category', validateRequest(), (req, res) => {
  db.get().prepare('DELETE FROM budget_plans WHERE category = ?').run(req.params.category);
  res.json({ data: { deleted: true } });
});

export default router;
