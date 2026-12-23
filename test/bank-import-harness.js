/**
 * Test helper: Bank-Übernahme (B7) gegen echtes SQLite im Speicher
 * Zweck: Gemeinsames Gerüst für test:bank-import und test:bank-matching. Baut
 *        eine migrierte Datenbank, setzt sie als Verbindung von server/db.js
 *        (die Abo-Verlängerung B11 schreibt über db.get()), hängt Budget- und
 *        Abo-Routen auf einem freien Port ein (Serien, Abos, Monatsübersicht
 *        und Liste wie in der App) und legt verbundene Konten so an, wie es
 *        der Freigabe-Ablauf (B5) tut: Verbindung, verbundenes Konto,
 *        Budget-Konto. Die Übernahme selbst wird direkt aufgerufen, denn B7
 *        bekommt nur ProviderTxn[] und kennt den Dienst nicht.
 * Ausführen: wird von den Suiten importiert, keine eigene Suite.
 */
import http from 'node:http';
import { randomBytes } from 'node:crypto';
// @ts-expect-error better-sqlite3-multiple-ciphers ships no type declarations (TS7016)
import Database from 'better-sqlite3-multiple-ciphers';
import { createBudgetApp } from './budget-app.js';

/**
 * @typedef {{ ref?: string | null, date: string, cents: number, valueDate?: string | null,
 *   counterparty?: string | null, remittance?: string | null }} TxnSpec
 */

/** Ein gebuchter Umsatz im neutralen Format des Adapters. @param {TxnSpec} spec */
export function txn(spec) {
  return {
    entryReference: spec.ref ?? null,
    bookingDate: spec.date,
    valueDate: spec.valueDate === undefined ? spec.date : spec.valueDate,
    amountCents: spec.cents,
    currency: 'EUR',
    counterparty: spec.counterparty ?? null,
    remittance: spec.remittance ?? null,
  };
}

export async function startBankImportHarness() {
  process.env.DB_PATH = ':memory:';
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(24).toString('hex');
  process.env.BANK_SECRETS_KEY = randomBytes(32).toString('hex');

  const { MIGRATIONS, get, _setTestDatabase } = await import('../server/db.js');
  const moduleDatabase = get();
  const database = new Database(':memory:');
  database.pragma('foreign_keys = ON');
  database.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))");
  for (const m of MIGRATIONS) {
    if (typeof m.up === 'function') m.up(database); else database.exec(m.up);
    if (typeof m.afterUp === 'function') m.afterUp(database);
    database.prepare('INSERT INTO schema_migrations (version, description) VALUES (?, ?)').run(m.version, m.description);
  }
  _setTestDatabase(database);
  moduleDatabase.close();
  database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('language', 'de')").run();

  const insertUser = database.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, 'x', ?)");
  const OWNER = Number(insertUser.run('owner', 'Owner', 'admin').lastInsertRowid);
  const OTHER = Number(insertUser.run('other', 'Other', 'admin').lastInsertRowid);

  /** Wer gerade anfragt. */
  const actor = { id: OWNER };
  const app = await createBudgetApp({
    auth: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {() => void} */ next) => {
      req.authUserId = actor.id;
      req.authRole = 'admin';
      req.authMethod = 'session';
      req.sessionID = 'sid';
      req.session = { userId: actor.id, role: 'admin' };
      next();
    },
  });
  const server = http.createServer((req, res) => { app(req, res); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(undefined)); });
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/v1/budget`;

  /**
   * @param {string} method @param {string} path @param {unknown} [body] @param {number} [as]
   * @returns {Promise<{ status: number, body: any }>}
   */
  async function call(method, path, body, as = OWNER) {
    actor.id = as;
    const res = await fetch(`${base}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }

  const { importAccountTransactions } = await import('../server/services/bank/import.ts');
  const { accountKeyForIban } = await import('../server/services/bank/normalize.ts');

  let ibanCounter = 0;
  /**
   * Ein verbundenes Konto wie nach dem Freigabe-Ablauf. Ohne `budgetAccountId`
   * entsteht ein neues Budget-Girokonto mit Anfangsbestand 0.
   * @param {{ ownerId?: number, visibility?: 'shared' | 'private', budgetAccountId?: number, iban?: string,
   *   accountRefEnc?: string, sessionRefEnc?: string, validUntil?: string }} [opts]
   */
  function linkAccount(opts = {}) {
    const ownerId = opts.ownerId ?? OWNER;
    ibanCounter += 1;
    const iban = opts.iban ?? `DE${String(ibanCounter).padStart(20, '0')}`;
    const now = '2026-12-01T10:00:00Z';
    const budgetAccountId = opts.budgetAccountId ?? Number(database.prepare(
      "INSERT INTO budget_accounts (name, type, starting_balance, currency, created_by) VALUES (?, 'checking', 0, 'EUR', ?)",
    ).run(`Giro ${ibanCounter}`, ownerId).lastInsertRowid);
    const connectionId = Number(database.prepare(`
      INSERT INTO budget_bank_connections (owner_id, provider, institution_name, session_ref_enc, consent_granted_at, consent_valid_until, created_at, updated_at)
      VALUES (?, 'enablebanking', 'Sparkasse Test', ?, ?, ?, ?, ?)
    `).run(ownerId, opts.sessionRefEnc ?? null, now, opts.validUntil ?? '2027-06-01', now, now).lastInsertRowid);
    const bankAccountId = Number(database.prepare(`
      INSERT INTO budget_bank_accounts (connection_id, budget_account_id, account_ref_enc, iban, account_key, currency, visibility)
      VALUES (?, ?, ?, ?, ?, 'EUR', ?)
    `).run(connectionId, budgetAccountId, opts.accountRefEnc ?? 'v1:test', iban, accountKeyForIban(iban), opts.visibility ?? 'shared').lastInsertRowid);
    return { bankAccountId, budgetAccountId, connectionId, iban };
  }

  /**
   * @param {number} bankAccountId
   * @param {ReturnType<typeof txn>[]} transactions
   * @param {{ balance?: { amount: number, date: string | null } | null, alignStartingBalance?: boolean, now?: Date }} [opts]
   */
  function importTxns(bankAccountId, transactions, opts = {}) {
    return importAccountTransactions(get(), {
      bankAccountId,
      transactions,
      balance: opts.balance ?? null,
      alignStartingBalance: opts.alignStartingBalance,
      now: opts.now,
    });
  }

  /** @param {'shared' | 'personal'} mode */
  function setBudgetMode(mode) {
    database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('budget_mode', ?)").run(mode);
  }

  /** @param {number} budgetAccountId @returns {any[]} */
  function entriesOn(budgetAccountId) {
    return database.prepare('SELECT * FROM budget_entries WHERE account_id = ? ORDER BY date, id').all(budgetAccountId);
  }

  /** @param {number} id @returns {any} */
  function entry(id) {
    return database.prepare('SELECT * FROM budget_entries WHERE id = ?').get(id);
  }

  /**
   * Eine Regel wie in der Regelliste (B9 schreibt sie später über die Route).
   * @param {{ ownerId?: number, term: string, field?: 'merchant' | 'remittance' | 'both',
   *   category: string, subcategory?: string, sortOrder: number }} rule
   */
  function addRule(rule) {
    return Number(database.prepare(`
      INSERT INTO budget_bank_rules (owner_id, term, field, category, subcategory, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, '2026-12-01T10:00:00Z', '2026-12-01T10:00:00Z')
    `).run(rule.ownerId ?? OWNER, rule.term, rule.field ?? 'merchant', rule.category, rule.subcategory ?? '', rule.sortOrder).lastInsertRowid);
  }

  async function close() {
    await new Promise((resolve) => { server.close(() => resolve(undefined)); });
  }

  return {
    database, OWNER, OTHER, call, linkAccount, importTxns, setBudgetMode, entriesOn, entry, addRule, close,
  };
}
