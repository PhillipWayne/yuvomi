/**
 * Modul: Budget-Tracker - Bank-Integration, Regeln für Kategorien (B12)
 * Zweck: HTTP-Schicht der Regelverwaltung (B9: FA-012, FA-014, FA-015,
 *        NFA-012): Rechte prüfen, Dienst aufrufen, Fehler mit `reason` und
 *        dem Feld beantworten. Jede Route betrifft nur die Regeln der
 *        anfragenden Person; fremde Regeln gibt es für sie nicht (404).
 */

// @ts-expect-error express 5 ships no type declarations (TS7016)
import express from 'express';
import { validateRequest } from '../../api/validate-request.ts';
import * as db from '../../db.js';
import { refuseWhileRestoring } from '../../middleware/restore-gate.js';
import {
  applyRule, BankRuleError, createRule, deleteRule, listRules, reorderRules, updateRule,
} from '../../services/bank/rules.ts';
import { requireBudgetWrite } from './bank-guard.js';

const router = express.Router();

/** @param {any} req @returns {number} */
const viewer = (req) => req.authUserId || req.session.userId;

/**
 * @param {any} res @param {unknown} err @param {(err: unknown) => void} next
 */
function ruleRefusal(res, err, next) {
  if (!(err instanceof BankRuleError)) return next(err);
  return res.status(err.status).json({
    error: 'The categorisation rule was refused.', code: err.status, reason: err.reason, ...(err.field ? { params: { field: err.field } } : {}),
  });
}

router.get('/bank/rules', requireBudgetWrite, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: listRules(db.get(), viewer(req)) });
  } catch (err) {
    ruleRefusal(res, err, next);
  }
});

router.post('/bank/rules', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.status(201).json({ data: createRule(db.get(), viewer(req), req.body ?? {}) });
  } catch (err) {
    ruleRefusal(res, err, next);
  }
});

// Vor `/bank/rules/:id`, sonst wäre "order" eine Regelkennung.
router.put('/bank/rules/order', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: reorderRules(db.get(), viewer(req), req.body?.ids) });
  } catch (err) {
    ruleRefusal(res, err, next);
  }
});

router.put('/bank/rules/:id', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: updateRule(db.get(), viewer(req), req.params.id, req.body ?? {}) });
  } catch (err) {
    ruleRefusal(res, err, next);
  }
});

router.delete('/bank/rules/:id', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: deleteRule(db.get(), viewer(req), req.params.id) });
  } catch (err) {
    ruleRefusal(res, err, next);
  }
});

router.post('/bank/rules/:id/apply', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: applyRule(db.get(), viewer(req), req.params.id) });
  } catch (err) {
    ruleRefusal(res, err, next);
  }
});

export default router;
