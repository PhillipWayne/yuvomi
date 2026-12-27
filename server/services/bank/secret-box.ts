/**
 * Modul: Tresor für Geheimnisse der Bank-Integration (B3)
 * Zweck: Ver- und Entschlüsseln von `_enc`-Werten mit AES-256-GCM (TE-009).
 *        Format `v1:<iv>:<tag>:<ciphertext>`, je base64, IV 12 Byte.
 *        Schlüssel: `BANK_SECRETS_KEY` (32 Byte; 64 Hexzeichen oder base64),
 *        von server/utils/auto-secrets.js bereitgestellt.
 *        Ein nicht entschlüsselbarer Wert (anderer Schlüssel, Manipulation,
 *        unbekanntes Format) wirft nicht, sondern liefert `{ ok: false }`;
 *        die Aufrufer zeigen dann „neu eintragen“ bzw. „Freigabe erneuern“ (NFA-022).
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const SECRET_BOX_PREFIX = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

type SecretOpenResult =
  | { ok: true; value: string }
  | { ok: false; reason: 'no-key' | 'bad-format' | 'unreadable' };

/** Schlüssel als 32 Byte, sonst `null`. */
export function parseSecretKey(raw: string | undefined | null): Buffer | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  if (/^[0-9a-fA-F]{64}$/.test(text)) return Buffer.from(text, 'hex');
  if (/^[A-Za-z0-9+/]{43}=?$/.test(text)) {
    const buf = Buffer.from(text, 'base64');
    if (buf.length === KEY_BYTES) return buf;
  }
  return null;
}

function currentKey(key?: string | Buffer): Buffer | null {
  if (Buffer.isBuffer(key)) return key.length === KEY_BYTES ? key : null;
  return parseSecretKey(key ?? process.env.BANK_SECRETS_KEY);
}

/** Verschlüsselt `plain`. Wirft, wenn kein gültiger Schlüssel da ist (Konfigurationsfehler). */
export function sealSecret(plain: string, key?: string | Buffer): string {
  const k = currentKey(key);
  if (!k) throw new Error('BANK_SECRETS_KEY is missing or not 32 bytes (64 hex characters or base64).');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', k, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [SECRET_BOX_PREFIX, iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join(':');
}

/** Entschlüsselt; wirft nie. */
export function openSecret(stored: unknown, key?: string | Buffer): SecretOpenResult {
  if (typeof stored !== 'string') return { ok: false, reason: 'bad-format' };
  const parts = stored.split(':');
  if (parts.length !== 4 || parts[0] !== SECRET_BOX_PREFIX) return { ok: false, reason: 'bad-format' };
  const iv = Buffer.from(parts[1], 'base64');
  const tag = Buffer.from(parts[2], 'base64');
  const data = Buffer.from(parts[3], 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return { ok: false, reason: 'bad-format' };
  const k = currentKey(key);
  if (!k) return { ok: false, reason: 'no-key' };
  try {
    const decipher = createDecipheriv('aes-256-gcm', k, iv);
    decipher.setAuthTag(tag);
    return { ok: true, value: Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8') };
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
}
