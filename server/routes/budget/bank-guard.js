/**
 * Modul: Budget-Tracker - Bank-Integration, gemeinsame Rechteprüfung (B12)
 * Zweck: Schreibrecht am Budget für die Bank-Routen, auch für lesende Aufrufe
 *        (Institutsliste, Verbindungen, Regeln).
 */
import { MODULE_ACCESS_ALLOW, moduleAccessVerdict } from '../../authorize/index.ts';
import { sendModuleGateRefusal } from '../../middleware/gate-now.js';
import { tokenAllows } from '../../scopes.js';

/**
 * Schreibrecht am Budget auch für lesende Aufrufe dieses Ablaufs (Institutsliste).
 * @param {any} req @param {any} res @param {() => void} next
 */
export function requireBudgetWrite(req, res, next) {
  if (req.authMethod === 'api_token' && !tokenAllows(req.authScopes ?? null, 'budget', 'write')) {
    return res.status(403).json({ error: 'Token scope does not permit this operation.', code: 403, reason: 'bank_write_required' });
  }
  const verdict = moduleAccessVerdict(req.sessionModuleAccess, 'budget', 'write');
  if (verdict !== MODULE_ACCESS_ALLOW && sendModuleGateRefusal(res, verdict)) return undefined;
  return next();
}
