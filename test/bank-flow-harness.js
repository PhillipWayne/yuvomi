/**
 * Test helper: ein vollständiger Durchlauf gegen die Attrappe (Querschnittssuiten)
 * Zweck: Gemeinsames Gerüst für test:bank-secrets und test:bank-other-bank. Startet
 *        die Attrappe test/fake-enablebanking.js, baut eine migrierte Datenbank im
 *        Speicher (als Verbindung von server/db.js), legt Eigentümer, zweite
 *        Person und Administrator an, speichert den Haushaltszugang, hängt die
 *        Budget-Routen auf einem freien Port ein und sammelt jede Antwort und
 *        jede Protokollzeile (Stufe debug) für die Suche nach Geheimnissen.
 *        `connect()` verbindet Konten der Attrappe über den Freigabe-Ablauf
 *        und wartet auf die Erstübernahme.
 *        Dieses Modul muss vor jedem Import von Servercode geladen werden, denn
 *        die Protokollstufe wird beim ersten Import des Loggers gelesen.
 * Ausführen: wird von den Suiten importiert, keine eigene Suite.
 */
process.env.LOG_LEVEL = 'debug';

import http from 'node:http';
import { randomBytes } from 'node:crypto';
// @ts-expect-error better-sqlite3-multiple-ciphers ships no type declarations (TS7016)
import Database from 'better-sqlite3-multiple-ciphers';
import assert from 'node:assert/strict';
import { createBudgetApp } from './budget-app.js';
import { startFakeEnableBanking } from './fake-enablebanking.js';

export const CALLBACK = 'https://yuvomi.example/api/v1/budget/bank/callback';

/** Alles, was auf der Konsole (und damit im Protokoll) landet. @type {string[]} */
export const logged = [];
for (const level of /** @type {const} */ (['log', 'info', 'warn', 'error', 'debug'])) {
  const original = console[level];
  console[level] = (/** @type {any[]} */ ...args) => {
    logged.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    original.apply(console, args);
  };
}

/** @param {{ fakeOptions?: Record<string, unknown> }} [opts] */
export async function startFlowHarness(opts = {}) {
  const fake = await startFakeEnableBanking({ redirectUrls: [CALLBACK], ...(opts.fakeOptions ?? {}) });
  process.env.DB_PATH = ':memory:';
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || randomBytes(24).toString('hex');
  process.env.BANK_SECRETS_KEY = randomBytes(32).toString('hex');
  process.env.ENABLEBANKING_API_URL = fake.url;
  process.env.BASE_URL = 'https://yuvomi.example/';

  const { MIGRATIONS, get, _setTestDatabase } = await import('../server/db.js');
  const { createEnableBankingProvider } = await import('../server/services/bank/providers/enablebanking.ts');
  const { saveAccess } = await import('../server/services/bank/access.ts');
  const { openSecret } = await import('../server/services/bank/secret-box.ts');
  const { waitForSync } = await import('../server/services/bank/sync-jobs.ts');

  const moduleDatabase = get();
  const database = new Database(':memory:');
  database.pragma('foreign_keys = ON');
  database.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, description TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))");
  database.exec('CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expired_at INTEGER NOT NULL)');
  for (const m of MIGRATIONS) {
    if (typeof m.up === 'function') m.up(database); else database.exec(m.up);
    if (typeof m.afterUp === 'function') m.afterUp(database);
    database.prepare('INSERT INTO schema_migrations (version, description) VALUES (?, ?)').run(m.version, m.description);
  }
  _setTestDatabase(database);
  moduleDatabase.close();
  database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('language', 'de')").run();
  database.prepare("INSERT OR REPLACE INTO sync_config (key, value) VALUES ('budget_mode', 'personal')").run();

  const insertUser = database.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, 'x', ?)");
  const OWNER = Number(insertUser.run('owner', 'Owner', 'member').lastInsertRowid);
  const OTHER = Number(insertUser.run('other', 'Other', 'member').lastInsertRowid);
  const ADMIN = Number(insertUser.run('admin', 'Admin', 'admin').lastInsertRowid);
  const ROLES = new Map([[ADMIN, 'admin']]);

  await saveAccess(get(), { application_id: fake.applicationId, private_key: fake.privateKeyPem }, ADMIN,
    createEnableBankingProvider({ baseUrl: fake.url }));

  /** Wer gerade anfragt. @type {{ id: number, method: string, sid: string, moduleAccess: Record<string, string> | null, scopes: string[] | null }} */
  const actor = { id: OWNER, method: 'session', sid: 'sid-owner', moduleAccess: null, scopes: null };
  const app = await createBudgetApp({
    auth: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {() => void} */ next) => {
      req.authUserId = actor.id;
      req.authRole = ROLES.get(actor.id) ?? 'member';
      req.authMethod = actor.method;
      req.sessionID = actor.method === 'session' ? actor.sid : undefined;
      req.session = { userId: actor.id, role: req.authRole };
      req.sessionModuleAccess = actor.moduleAccess;
      req.authScopes = actor.scopes;
      next();
    },
  });
  const server = http.createServer((req, res) => { app(req, res); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(undefined)); });
  const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}/api/v1/budget`;

  /** Alle Antworttexte, auch Dateien wie der Export. @type {string[]} */
  const responses = [];

  /**
   * @param {string} method @param {string} path @param {unknown} [body]
   * @param {Partial<typeof actor>} [as]
   * @returns {Promise<{ status: number, body: any, text: string, location: string | null }>}
   */
  async function call(method, path, body, as = {}) {
    Object.assign(actor, { id: OWNER, method: 'session', sid: `sid-${as.id ?? OWNER}`, moduleAccess: null, scopes: null }, as);
    const res = await fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    responses.push(text);
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
    return { status: res.status, body: parsed, text, location: res.headers.get('location') };
  }

  /**
   * Verbindet Konten der Attrappe über den Freigabe-Ablauf und wartet auf die
   * Erstübernahme. `targets` nennt je Konto ein vorhandenes Budget-Konto.
   * @param {string[]} names
   * @param {{ as?: number, institution?: string, visibility?: 'shared' | 'private', targets?: Record<string, number> }} [options]
   */
  async function connect(names, options = {}) {
    const as = { id: options.as ?? OWNER };
    const started = await call('POST', '/bank/flows', { institution: options.institution ?? 'Sparkasse KölnBonn' }, as);
    assert.equal(started.status, 201, started.text);
    const back = await fake.authorize(started.body.data.redirect_to);
    const q = new URLSearchParams({ state: String(back.state), code: String(back.code) });
    const ret = await call('GET', `/bank/callback?${q}`, undefined, as);
    assert.equal(ret.status, 303);
    const flowId = started.body.data.flow_id;
    const flow = (await call('GET', `/bank/flows/${flowId}`, undefined, as)).body.data;
    const done = await call('POST', `/bank/flows/${flowId}/complete`, {
      accounts: names.map((name) => ({
        ref: flow.accounts.find((/** @type {any} */ a) => a.name === name).ref,
        target: options.targets?.[name] ? { budget_account_id: options.targets[name] } : { new_name: name },
        visibility: options.visibility ?? 'shared',
      })),
    }, as);
    assert.equal(done.status, 200, done.text);
    const job = await waitForSync(done.body.data.job_id);
    assert.equal(job?.status, 'done');
    assert.equal(job?.summary.failed, 0, JSON.stringify(job));
    return done.body.data;
  }

  /** Die Session-Kennung der Attrappe hinter einer Verbindung. @param {number} connectionId */
  function sessionOf(connectionId) {
    const row = database.prepare('SELECT session_ref_enc FROM budget_bank_connections WHERE id = ?').get(connectionId);
    const opened = openSecret(row.session_ref_enc);
    assert.ok(opened.ok);
    return opened.value;
  }

  async function close() {
    await new Promise((resolve) => { server.close(() => resolve(undefined)); });
    await fake.close();
  }

  return { fake, database, OWNER, OTHER, ADMIN, call, connect, sessionOf, responses, close };
}
