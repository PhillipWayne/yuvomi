/**
 * Module: bank - B7, the transaction key and the stored form of a transaction
 * Purpose: Turns the neutral ProviderTxn of the adapter into what the import
 *          writes: the register key `txn_key`, merchant and remittance as they
 *          are stored on a booking, and the title of a new booking. Pure: no
 *          database, no service, no clock.
 *
 * THE KEY (Pflichtenheft, "Umsatzkennung txn_key"):
 *   SHA-256(account_key + "|" + entry reference)                when the bank
 *   sends a reference, otherwise
 *   SHA-256(account_key | booking date | cents | value date | counterparty |
 *           remittance | n)
 * where `n` counts equal transactions inside ONE answer (0, 1, ...). A fetch
 * always starts on a whole day, so the same day comes back with the same order
 * and the same `n`; two real, equal looking transactions get two keys (FA-011).
 * The key hangs on the account key (SHA-256 of the IBAN), not on the service's
 * account id, so a renewed consent or a new connection of the same account
 * finds the keys it wrote before (FA-011, FA-023, FA-024).
 *
 * Dependencies: node:crypto, ./providers/types.ts (types only). Erasable TS only.
 */

import { createHash } from 'node:crypto';
import type { ProviderTxn } from './providers/types.ts';

/** Remittance on a booking: lines joined by a space, at most 500 characters. */
const MAX_REMITTANCE = 500;
/** Merchant on a booking; the title of a booking holds at most 200 (MAX_TITLE). */
const MAX_MERCHANT = 200;
/** A title taken from the remittance uses its first 100 characters. */
const TITLE_FROM_REMITTANCE = 100;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A transaction as the import writes it. */
export type NormalizedTxn = {
  txnKey: string;
  bookingDate: string;
  valueDate: string | null;
  amountCents: number;
  merchant: string | null;
  remittance: string | null;
};

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The account key: SHA-256 of the normalised IBAN (upper case, no spaces). */
export function accountKeyForIban(iban: string): string {
  return sha256(String(iban).replace(/\s+/g, '').toUpperCase());
}

/**
 * Text as stored: NFC, whitespace runs folded to one space, trimmed, cut to
 * `max` characters (by code point, so no half of a surrogate pair stays),
 * empty -> null.
 */
function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const folded = value.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!folded) return null;
  const chars = Array.from(folded);
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : folded;
}

/**
 * The title of a new booking: the merchant, else the first 100 characters of
 * the remittance, else `fallback` (the translated "bank transaction").
 */
export function bookingTitle(merchant: string | null, remittance: string | null, fallback: string): string {
  if (merchant) return merchant;
  if (remittance) return cleanText(remittance, TITLE_FROM_REMITTANCE) ?? fallback;
  return fallback;
}

function checkedTxn(txn: ProviderTxn, index: number): void {
  if (!txn || typeof txn !== 'object') throw new TypeError(`Transaction ${index} is not an object.`);
  if (!DATE_RE.test(String(txn.bookingDate))) throw new TypeError(`Transaction ${index} has no booking date.`);
  if (txn.valueDate != null && !DATE_RE.test(String(txn.valueDate))) {
    throw new TypeError(`Transaction ${index} has an invalid value date.`);
  }
  if (!Number.isSafeInteger(txn.amountCents)) throw new TypeError(`Transaction ${index} has no amount in cents.`);
}

/**
 * Keys and stored form of the transactions of ONE answer, in the order of the
 * answer. A malformed transaction is an error of the adapter and fails the
 * whole import (nothing half written, NFA-023).
 */
export function normalizeTransactions(accountKey: string, txns: readonly ProviderTxn[]): NormalizedTxn[] {
  const seen = new Map<string, number>();
  return txns.map((txn, index) => {
    checkedTxn(txn, index);
    const merchant = cleanText(txn.counterparty, MAX_MERCHANT);
    const remittance = cleanText(txn.remittance, MAX_REMITTANCE);
    const reference = cleanText(txn.entryReference, 1000);
    let txnKey: string;
    if (reference) {
      txnKey = sha256(`${accountKey}|${reference}`);
    } else {
      const tuple = [txn.bookingDate, String(txn.amountCents), txn.valueDate ?? '', merchant ?? '', remittance ?? ''].join('|');
      const n = seen.get(tuple) ?? 0;
      seen.set(tuple, n + 1);
      txnKey = sha256(`${accountKey}|${tuple}|${n}`);
    }
    return {
      txnKey,
      bookingDate: txn.bookingDate,
      valueDate: txn.valueDate ?? null,
      amountCents: txn.amountCents,
      merchant,
      remittance,
    };
  });
}

const MS_PER_DAY = 86_400_000;

function dayNumber(dateKey: string): number {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Date.UTC(Number(y), Number(m) - 1, Number(d)) / MS_PER_DAY;
}

/** Whole calendar days between two `YYYY-MM-DD` keys, without sign. */
export function dayDistance(a: string, b: string): number {
  return Math.abs(dayNumber(a) - dayNumber(b));
}

/** `YYYY-MM-DD` shifted by `days` calendar days. */
export function shiftDay(dateKey: string, days: number): string {
  const at = new Date((dayNumber(dateKey) + days) * MS_PER_DAY);
  return [
    at.getUTCFullYear(),
    String(at.getUTCMonth() + 1).padStart(2, '0'),
    String(at.getUTCDate()).padStart(2, '0'),
  ].join('-');
}

/** Every month `YYYY-MM` from the month of `from` to the month of `to`, inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  let [y, m] = from.slice(0, 7).split('-').map(Number) as [number, number];
  const [ty, tm] = to.slice(0, 7).split('-').map(Number) as [number, number];
  const months: string[] = [];
  while (y * 12 + m <= ty * 12 + tm) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return months;
}
