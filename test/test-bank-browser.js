/**
 * Modul: Bank-Integration - Browser-Suite (Platzhalter)
 * Zweck: Reserviert die Suite `test:bank-browser` (Puppeteer/Chromium, AF-1 bis AF-9).
 *        Der Test ist übersprungen, bis die Browser-Abläufe der Bank-Integration entstehen.
 *        Den Browser startet die Suite wie der Bestand über `launchBrowser()`
 *        (gepinnter Chrome aus `~/.cache/puppeteer`, den `npm ci` mitbringt).
 * Ausführen: npm run test:bank-browser
 */
import test from 'node:test';
import puppeteer from 'puppeteer';
import { launchBrowser } from '../scripts/lib/chrome-executable.js';

test.skip('bank-browser: Abläufe der Bank-Integration im Browser', async () => {
  const browser = await launchBrowser(puppeteer, { headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  await browser.close();
});
