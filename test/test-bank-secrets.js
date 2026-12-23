/**
 * Modul: Bank-Integration - Suite secrets
 * Zweck: Tresor (secret-box.ts) und BANK_SECRETS_KEY aus auto-secrets.js.
 * Ausführen: npm run test:bank-secrets
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { sealSecret, openSecret, parseSecretKey } from '../server/services/bank/secret-box.ts';
import { applyAutoSecrets, _resetAutoSecretState } from '../server/utils/auto-secrets.js';

const KEY = randomBytes(32).toString('hex');
const OTHER = randomBytes(32).toString('hex');

test('Rundlauf mit v1-Präfix, 12-Byte-IV und frischem IV je Aufruf', () => {
  const a = sealSecret('geheim ü€', KEY);
  const b = sealSecret('geheim ü€', KEY);
  assert.match(a, /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]*$/);
  assert.equal(a.split(':').length, 4);
  assert.equal(Buffer.from(a.split(':')[1], 'base64').length, 12);
  assert.notEqual(a, b);
  assert.deepEqual(openSecret(a, KEY), { ok: true, value: 'geheim ü€' });
  assert.deepEqual(openSecret(sealSecret('', KEY), KEY), { ok: true, value: '' });
  assert.ok(!a.includes('geheim'));
});

test('Manipulation wird erkannt, ohne Ausnahme', () => {
  const [p, iv, tag, ct] = sealSecret('wert-123', KEY).split(':');
  const flip = (/** @type {string} */ b64) => { const x = Buffer.from(b64, 'base64'); x[0] ^= 1; return x.toString('base64'); };
  for (const bad of [`${p}:${iv}:${tag}:${flip(ct)}`, `${p}:${iv}:${flip(tag)}:${ct}`, `${p}:${flip(iv)}:${tag}:${ct}`]) {
    assert.deepEqual(openSecret(bad, KEY), { ok: false, reason: 'unreadable' });
  }
});

test('falscher Schlüssel, fehlender Schlüssel und fremdes Format sind erkennbar', () => {
  const sealed = sealSecret('wert', KEY);
  assert.deepEqual(openSecret(sealed, OTHER), { ok: false, reason: 'unreadable' });
  assert.deepEqual(openSecret(sealed, 'zu-kurz'), { ok: false, reason: 'no-key' });
  for (const bad of ['', 'klartext', 'v2:a:b:c', 'v1:a:b', null, undefined, 42]) {
    assert.equal(openSecret(bad, KEY).ok, false);
  }
  assert.throws(() => sealSecret('x', 'zu-kurz'), /BANK_SECRETS_KEY/);
});

test('Schlüssel: Hex und base64 mit 32 Byte', () => {
  const raw = randomBytes(32);
  assert.deepEqual(parseSecretKey(raw.toString('hex')), raw);
  assert.deepEqual(parseSecretKey(raw.toString('base64')), raw);
  assert.equal(parseSecretKey('abc'), null);
  assert.equal(parseSecretKey(undefined), null);
});

test('Ohne Umgebungsvariable entsteht .secrets/BANK_SECRETS_KEY neben der Datenbank', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bank-secrets-'));
  const log = { info() {}, warn() {} };
  try {
    _resetAutoSecretState();
    /** @type {Record<string, string>} */
    const env = { DB_PATH: join(dir, 'yuvomi.db'), SESSION_SECRET: 'x' };
    applyAutoSecrets({ env, log });
    const file = join(dir, '.secrets', 'BANK_SECRETS_KEY');
    const stored = readFileSync(file, 'utf8').trim();
    assert.equal(parseSecretKey(stored)?.length, 32);
    assert.equal(env.BANK_SECRETS_KEY, stored);
    assert.equal(statSync(file).mode & 0o077, 0);
    // zweiter Start liest dieselbe Datei
    /** @type {Record<string, string>} */
    const again = { DB_PATH: env.DB_PATH, SESSION_SECRET: 'x' };
    applyAutoSecrets({ env: again, log });
    assert.equal(again.BANK_SECRETS_KEY, stored);
    assert.deepEqual(openSecret(sealSecret('a', again.BANK_SECRETS_KEY), stored), { ok: true, value: 'a' });
    // ausdrücklicher Wert gewinnt
    const own = { DB_PATH: env.DB_PATH, SESSION_SECRET: 'x', BANK_SECRETS_KEY: KEY };
    applyAutoSecrets({ env: own, log });
    assert.equal(own.BANK_SECRETS_KEY, KEY);
  } finally {
    _resetAutoSecretState();
    rmSync(dir, { recursive: true, force: true });
  }
});
