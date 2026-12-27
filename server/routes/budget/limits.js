/**
 * Modul: Budget-Tracker - Grenzen und Hinweise (B12 für B10)
 * Zweck: HTTP-Schicht der persönlichen Ausgabengrenzen und der Hinweise
 *        (FA-019 bis FA-022): Rechte prüfen, Dienst aufrufen, Fehler mit
 *        `reason` und dem Feld beantworten.
 *          - `GET /limits/personal`, `PUT`/`DELETE /limits/personal/:category`:
 *            nur die eigenen Grenzen, nur bei getrennten Budgets, Schreibrecht
 *            am Budget (wie die Regeln, auch für das Lesen).
 *          - `GET /limits/notices`: die Hinweise der anfragenden Person,
 *            beim Lesen berechnet; Leserecht genügt.
 *          - `POST /limits/notices/dismiss`: einen Hinweis für die Person im
 *            laufenden Monat ausblenden; Leserecht genügt (benannte Ausnahme
 *            `budget-notice-dismiss` in server/scopes.js).
 */

// @ts-expect-error express 5 ships no type declarations (TS7016)
import express from 'express';
import { validateRequest } from '../../api/validate-request.ts';
import * as db from '../../db.js';
import { refuseWhileRestoring } from '../../middleware/restore-gate.js';
import {
  BudgetLimitError, deletePersonalLimit, dismissNotice, listPersonalLimits, noticesFor, setPersonalLimit,
} from '../../services/budget-limits.ts';
import { requireBudgetWrite } from './bank-guard.js';

const router = express.Router();

/** @param {any} req @returns {number} */
const viewer = (req) => req.authUserId || req.session.userId;

/**
 * @param {any} res @param {unknown} err @param {(err: unknown) => void} next
 */
function limitRefusal(res, err, next) {
  if (!(err instanceof BudgetLimitError)) return next(err);
  return res.status(err.status).json({
    error: 'The budget limit request was refused.', code: err.status, reason: err.reason, ...(err.field ? { params: { field: err.field } } : {}),
  });
}

router.get('/limits/personal', requireBudgetWrite, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: listPersonalLimits(db.get(), viewer(req)) });
  } catch (err) {
    limitRefusal(res, err, next);
  }
});

router.put('/limits/personal/:category', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: setPersonalLimit(db.get(), viewer(req), req.params.category, req.body ?? {}) });
  } catch (err) {
    limitRefusal(res, err, next);
  }
});

router.delete('/limits/personal/:category', requireBudgetWrite, refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: deletePersonalLimit(db.get(), viewer(req), req.params.category) });
  } catch (err) {
    limitRefusal(res, err, next);
  }
});

router.get('/limits/notices', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: noticesFor(db.get(), viewer(req)) });
  } catch (err) {
    limitRefusal(res, err, next);
  }
});

router.post('/limits/notices/dismiss', refuseWhileRestoring, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: dismissNotice(db.get(), viewer(req), req.body ?? {}) });
  } catch (err) {
    limitRefusal(res, err, next);
  }
});

export default router;
