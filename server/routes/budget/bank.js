/**
 * Modul: Budget-Tracker - Bank-Integration, Zugang und Status (B12)
 * Zweck: HTTP-Schicht des Haushaltszugangs (FA-001, FA-024), des
 *        Freigabe-Ablaufs (B5: FA-002, FA-003, FA-005, FA-006, FA-023, NFA-013),
 *        des Abrufs (B8), der Verwaltung der eigenen Verbindungen (B6: FA-004,
 *        FA-005, FA-022, FA-024, NFA-016) und des Aufhebens eines Abgleichs
 *        (B7/B11: FA-017): Rechte prüfen, Eingaben prüfen, Dienste aufrufen,
 *        Fehler mit `reason` bank_* beantworten. Antworten tragen nur
 *        Metadaten, nie Application-ID, Schlüssel, Session- oder Kontokennungen.
 *        Bankdaten (Anmeldename, PIN, TAN) nimmt keine Route an (NFA-010).
 */

// @ts-expect-error express 5 ships no type declarations (TS7016)
import express from 'express';
import { validateRequest } from '../../api/validate-request.ts';
import * as db from '../../db.js';
import { requireAdmin } from '../../middleware/require-admin.js';
import { refuseWhileRestoring } from '../../middleware/restore-gate.js';
import { createLogger } from '../../logger.js';
import {
  BankAccessRejectedError, BankAccessServiceError, countPrivateAccounts, getAccessMeta, hasAccess, removeAccess, saveAccess,
} from '../../services/bank/access.ts';
import { BankSyncStartError, getSyncJob, startSync } from '../../services/bank/sync-jobs.ts';
import {
  alignBalance, BankConnectionError, changeVisibility, disconnectAccount, listConnections,
} from '../../services/bank/connections.ts';
import { BankUnmatchError, unmatchEntry } from '../../services/bank/import.ts';
import {
  BankFlowError, cancelFlow, completeFlow, createFlow, getFlow, handleCallback, listInstitutions,
} from '../../services/bank/link-flow.ts';
import { MODULE_ACCESS_ALLOW, moduleAccessVerdict } from '../../authorize/index.ts';
import { sendModuleGateRefusal } from '../../middleware/gate-now.js';
import { tokenAllows } from '../../scopes.js';
import { getBudgetMode, maskEntries, mayEdit, presentEntry } from './helpers.js';

const router = express.Router();
const log = createLogger('bank');

const CALLBACK_PATH = '/api/v1/budget/bank/callback';
/** Die Budget-Seite, auf die der Rücksprung weiterleitet (Tab "Konten"). */
const FLOW_PAGE = '/budget?tab=accounts';

/**
 * Nur eine angemeldete Browsersitzung, kein API-Token (NFA-013).
 * @param {any} req @param {any} res @param {() => void} next
 */
function requireSession(req, res, next) {
  if (req.authMethod !== 'session' || !req.session) {
    return res.status(403).json({
      error: 'Only a signed-in browser session can change the bank access or connect a bank account.', code: 403, reason: 'bank_session_required',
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

/** @param {any} req @returns {number} */
const viewer = (req) => req.authUserId || req.session.userId;

/**
 * Antwort auf eine Absage des Freigabe-Ablaufs.
 * @param {any} res @param {unknown} err @param {(err: unknown) => void} next
 */
function flowRefusal(res, err, next) {
  if (!(err instanceof BankFlowError)) return next(err);
  return res.status(err.status).json({
    error: 'The bank connection step was refused.', code: err.status, reason: err.reason, ...(err.params ? { params: err.params } : {}),
  });
}

/**
 * Schreibrecht am Budget auch für lesende Aufrufe dieses Ablaufs (Institutsliste).
 * @param {any} req @param {any} res @param {() => void} next
 */
function requireBudgetWrite(req, res, next) {
  if (req.authMethod === 'api_token' && !tokenAllows(req.authScopes ?? null, 'budget', 'write')) {
    return res.status(403).json({ error: 'Token scope does not permit this operation.', code: 403, reason: 'bank_write_required' });
  }
  const verdict = moduleAccessVerdict(req.sessionModuleAccess, 'budget', 'write');
  if (verdict !== MODULE_ACCESS_ALLOW && sendModuleGateRefusal(res, verdict)) return undefined;
  return next();
}

router.get('/bank/institutions', requireBudgetWrite, refuseWhileRestoring, validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    const list = await listInstitutions(db.get(), typeof req.query.q === 'string' ? req.query.q : '');
    res.json({ data: list.map((i) => ({ name: i.name, country: i.country, sandbox: i.sandbox })) });
  } catch (err) {
    flowRefusal(res, err, next);
  }
});

router.post('/bank/flows', requireSession, validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    const body = req.body ?? {};
    const { flowId, redirectTo } = await createFlow(db.get(), {
      userId: viewer(req), sessionId: String(req.sessionID || ''), kind: body.kind, institution: body.institution,
      connectionId: body.connection_id, redirectUrl: redirectUri(req),
    });
    res.status(201).json({ data: { flow_id: flowId, redirect_to: redirectTo } });
  } catch (err) {
    flowRefusal(res, err, next);
  }
});

/**
 * Rücksprung von der Bank: immer eine Weiterleitung auf die Budget-Seite, mit
 * dem Vorgang oder mit dem Grund der Absage (fremder, abgelaufener oder schon
 * verwendeter Vorgang, Abbruch bei der Bank).
 */
router.get('/bank/callback', refuseWhileRestoring, validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  /** @param {string} query */
  const back = (query) => res.redirect(303, `${FLOW_PAGE}&${query}`);
  if (req.authMethod !== 'session' || !req.session) return back('bank_flow_error=bank_session_required');
  try {
    const { flowId } = await handleCallback(db.get(), {
      state: req.query.state, code: req.query.code, error: req.query.error, userId: viewer(req), sessionId: req.sessionID,
    });
    return back(`bank_flow=${encodeURIComponent(flowId)}`);
  } catch (err) {
    if (err instanceof BankFlowError) return back(`bank_flow_error=${encodeURIComponent(err.reason)}`);
    return next(err);
  }
});

router.get('/bank/flows/:id', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: getFlow(db.get(), String(req.params.id), viewer(req)) });
  } catch (err) {
    flowRefusal(res, err, next);
  }
});

router.delete('/bank/flows/:id', validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: await cancelFlow(db.get(), String(req.params.id), viewer(req)) });
  } catch (err) {
    flowRefusal(res, err, next);
  }
});

router.post('/bank/flows/:id/complete', validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: await completeFlow(db.get(), String(req.params.id), viewer(req), req.body ?? {}) });
  } catch (err) {
    flowRefusal(res, err, next);
  }
});

/**
 * Antwort auf eine Absage der Verbindungsverwaltung (B6) oder des Aufhebens
 * eines Abgleichs.
 * @param {any} res @param {unknown} err @param {(err: unknown) => void} next
 */
function connectionRefusal(res, err, next) {
  if (err instanceof BankConnectionError) {
    return res.status(err.status).json({ error: 'The bank connection step was refused.', code: err.status, reason: err.reason });
  }
  if (err instanceof BankUnmatchError) {
    return res.status(err.status).json({ error: 'The match of this booking cannot be undone.', code: err.status, reason: err.reason });
  }
  return next(err);
}

/** Die eigenen Verbindungen mit ihren Konten und Zuständen (FA-022). */
router.get('/bank/connections', requireBudgetWrite, validateRequest(), (/** @type {any} */ req, /** @type {any} */ res) => {
  res.json({ data: listConnections(db.get(), viewer(req)) });
});

/** Sichtbarkeit eines verbundenen Kontos ändern, nur der Eigentümer (FA-005, NFA-012). */
router.patch('/bank/accounts/:id', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: changeVisibility(db.get(), viewer(req), req.params.id, req.body?.visibility) });
  } catch (err) {
    connectionRefusal(res, err, next);
  }
});

/** Anfangsbestand an den Saldo der Bank angleichen, nur der Eigentümer (FA-004). */
router.post('/bank/accounts/:id/align-balance', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: alignBalance(db.get(), viewer(req), req.params.id) });
  } catch (err) {
    connectionRefusal(res, err, next);
  }
});

/** Verbindung eines Kontos trennen, nur der Eigentümer (FA-024, NFA-016). */
router.delete('/bank/accounts/:id', validateRequest(), async (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    res.json({ data: await disconnectAccount(db.get(), viewer(req), req.params.id) });
  } catch (err) {
    connectionRefusal(res, err, next);
  }
});

/**
 * Abgleich aufheben (FA-017): wer die Buchung bearbeiten darf. Beide Buchungen
 * gehen maskiert und ohne `bank_match_prev` hinaus.
 */
router.post('/bank/entries/:id/unmatch', validateRequest(), (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => {
  try {
    const database = db.get();
    const id = Number(req.params.id);
    const entry = Number.isInteger(id) && id > 0 ? database.prepare('SELECT * FROM budget_entries WHERE id = ?').get(id) : undefined;
    if (!entry) return res.status(404).json({ error: 'Entry not found.', code: 404, reason: 'bank_entry_not_found' });
    if (!mayEdit(req, entry)) return res.status(403).json({ error: 'You cannot modify this entry.', code: 403, reason: 'bank_entry_not_editable' });
    const { entryId, createdId } = unmatchEntry(database, entry.id);
    const read = database.prepare('SELECT * FROM budget_entries WHERE id = ?');
    const [restored, created] = maskEntries(req, [read.get(entryId), read.get(createdId)]).map(presentEntry);
    return res.json({ data: { entry: restored, created } });
  } catch (err) {
    return connectionRefusal(res, err, next);
  }
});

export default router;
