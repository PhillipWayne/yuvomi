/**
 * Module: bank - B2, the list of banks Yuvomi offers
 * Purpose: Filters the institutions a BankProvider reports down to the banks the
 *          integration offers, searches and sorts them for the bank picker.
 *          THIS IS THE ONE PLACE WHERE A FURTHER BANK IS ADDED (NFA-025): one
 *          entry in OFFERED_BANKS. Rules, matching, limits, statistics,
 *          visibility and storage do not change for it.
 *
 * WHAT IS OFFERED: every German Sparkasse (the name contains "sparkasse", which
 * also covers Stadt-, Kreis- and Landessparkassen); in the sandbox of the service
 * additionally its mock bank, so the household can try the whole flow without a
 * real account (acceptance step 1 of the Pflichtenheft). Another bank of the
 * service, e.g. a test bank that is no Sparkasse, is not offered until it has an
 * entry here.
 *
 * Dependencies: ./providers/types.ts (types only). Erasable TS syntax only.
 */

import type { BankCredentials, BankProvider, Institution } from './providers/types.ts';

export type OfferedBank = {
  /** Stable key of the entry (for tests and the log, never shown). */
  key: string;
  /** Matches the institution name as the service reports it. */
  match: RegExp;
  /** Only offered when the service marks the institution as a sandbox bank. */
  sandboxOnly?: boolean;
};

export const OFFERED_BANKS: readonly OfferedBank[] = Object.freeze([
  { key: 'sparkasse', match: /sparkasse/i },
  { key: 'sandbox-mock', match: /^mock aspsp$/i, sandboxOnly: true },
]);

function isOffered(inst: Institution, banks: readonly OfferedBank[]): boolean {
  return banks.some((b) => b.match.test(inst.name) && (!b.sandboxOnly || inst.sandbox));
}

function fold(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * The offered institutions of a list, without duplicates (same name), sorted by
 * name, optionally narrowed to those whose name contains every word of `q`
 * (case and accents ignored).
 */
export function filterInstitutions(list: readonly Institution[],
  opts: { q?: string; banks?: readonly OfferedBank[] } = {}): Institution[] {
  const banks = opts.banks ?? OFFERED_BANKS;
  const words = fold(String(opts.q ?? '')).split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const out: Institution[] = [];
  for (const inst of list) {
    if (inst.country !== 'DE' || !isOffered(inst, banks)) continue;
    const name = fold(inst.name);
    if (!words.every((w) => name.includes(w))) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(inst);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Asks the provider for the German institutions and returns the offered ones. */
export async function listOfferedInstitutions(provider: BankProvider, creds: BankCredentials,
  opts: { q?: string; banks?: readonly OfferedBank[] } = {}): Promise<Institution[]> {
  return filterInstitutions(await provider.listInstitutions(creds, 'DE'), opts);
}

/** True when `name` is an offered institution of `list` (check before starting an authorization). */
export function isOfferedInstitution(list: readonly Institution[], name: string,
  banks: readonly OfferedBank[] = OFFERED_BANKS): boolean {
  return filterInstitutions(list, { banks }).some((i) => i.name === name);
}
