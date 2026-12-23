/**
 * Modul: Budget-Tracker - Bank-Integration, Zugang und Status (B12)
 * Zweck: HTTP-Schicht des Haushaltszugangs (FA-001, FA-024): Rechte prüfen,
 *        Eingaben prüfen, B4 aufrufen, Fehler mit `reason` bank_* beantworten.
 *        Antworten tragen nur Metadaten, nie Application-ID oder Schlüssel.
 */

// @ts-expect-error express 5 ships no type declarations (TS7016)
import express from 'express';
import { validateRequest } from '../../api/validate-request.ts';
import * as db from '../../db.js';
import { requireAdmin } from '../../middleware/require-admin.js';
import { createLogger } from '../../logger.js';
import {
  BankAccessRejectedError, BankAccessServiceError, countPrivateAccounts, getAccessMeta, hasAccess, removeAccess, saveAccess,
} from '../../services/bank/access.ts';
import { BankSyncStartError, getSyncJob, startSync } from '../../services/bank/sync-jobs.ts';
import { getBudgetMode } from './helpers.js';

const router = express.Router();
const log = createLogger('bank');

const CALLBACK_PATH = '/api/v1/budget/bank/callback';

/**
 * Nur eine angemeldete Browsersitzung, kein API-Token (NFA-013).
 * @param {any} req @param {any} res @param {() => void} next
 */
function requireSession(req, res, next) {
  if (req.authMethod !== 'session' || !req.session) {
    return res.status(403).json({
      error: 'Only a signed-in browser session can change the bank access.', code: 403, reason: 'bank_session_required',
    });
  }
  return next();
}

/**
 * Rücksprungadresse: BASE_URL, sonst die Adresse des Aufrufs.
 * @param {any} req
 */
function redirectUri(req) {
  const configured = String(process.env.BASE_URL || '').trim();
  let origin = '';
  if (configured) {
    try { origin = new URL(configured).origin; } catch { origin = ''; }
  }
  if (!origin) origin = `${req.protocol}://${req.get('host')}`;
  return `${origin}${CALLBACK_PATH}`;
}

/** @param {any} req @param {Record<string, unknown>} [extra] */
function accessBody(req, extra = {}) {
  const database = db.get();
  return {
    ...getAccessMeta(database),
    redirect_uri: redirectUri(req),
    private_accounts: countPrivateAccounts(database),
    ...extra,
  };
}

router.get('/bank/access', requireAdmin, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res) => {
  res.json({ data: accessBody(req) });
});

router.put('/bank/access', requireAdmin, requireSession, validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    const { meta, redirectUrls } = await saveAccess(db.get(), req.body ?? {}, req.authUserId || req.session.userId);
    log.info('bank access stored', { environment: meta.environment });
    res.json({ data: { ...accessBody(req), redirect_registered: redirectUrls.includes(redirectUri(req)) } });
  } catch (err) {
    if (err instanceof BankAccessRejectedError) {
      return res.status(400).json({
        error: 'The bank data service access was rejected.', code: 400, reason: 'bank_access_rejected', params: { field: err.field },
      });
    }
    if (err instanceof BankAccessServiceError) {
      const limited = err.reason === 'bank_service_rate_limited';
      return res.status(limited ? 429 : 502).json({
        error: limited ? 'The bank data service limits the requests.' : 'The bank data service could not check the access.',
        code: limited ? 429 : 502,
        reason: err.reason,
      });
    }
    return next(err);
  }
});

router.delete('/bank/access', requireAdmin, requireSession, validateRequest(), async (/** @type {any} */ _req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    const result = await removeAccess(db.get());
    log.info('bank access removed', { connections: result.connections, revoked: result.revoked });
    res.json({ data: { removed: result.removed, connections_removed: result.connections } });
  } catch (err) {
    next(err);
  }
});

router.get('/bank/status', validateRequest(), (/** @type {any} */ _req, /** @type {any} */ res) => {
  const available = hasAccess(db.get());
  const mode = getBudgetMode();
  res.json({ data: { available, budget_mode: mode, can_connect: available, private_allowed: mode === 'personal' } });
});

router.post('/bank/sync', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    const raw = req.body?.account_id;
    const accountId = raw === undefined || raw === null ? undefined : Number(raw);
    if (accountId !== undefined && (!Number.isInteger(accountId) || accountId < 1)) {
      return res.status(400).json({ error: 'account_id must be a positive integer.', code: 400, reason: 'bank_account_invalid' });
    }
    const { jobId } = startSync(db.get(), req.authUserId || req.session.userId, accountId === undefined ? {} : { accountId });
    return res.status(202).json({ data: { job_id: jobId } });
  } catch (err) {
    if (err instanceof BankSyncStartError) {
      return res.status(err.status).json({ error: 'The bank fetch was not started.', code: err.status, reason: err.reason });
    }
    return next(err);
  }
});

router.get('/bank/sync/:jobId', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res) => {
  const job = getSyncJob(String(req.params.jobId), req.authUserId || req.session.userId);
  if (!job) return res.status(404).json({ error: 'Fetch job not found.', code: 404, reason: 'bank_sync_not_found' });
  return res.json({ data: job });
});

export default router;
