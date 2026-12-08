#!/usr/bin/env node
/**
 * qa-share-time.mjs — real-browser check that a share link carries the time bar's instant (critic 5: fires stepped back, shared,
 * opened at Live for the recipient).
 * Run: heavy-run node scripts/qa-share-time.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * Sender: fires on, six real clicks back on the bar, then the link the app writes to the address bar. Recipient: that link in a
 * fresh browser context, whose bar must show the same instant and whose fire layer must have drawn it (getStats().observed).
 * Control: the sender presses Live and the Live link opens at Live with fires on (the link's layers restore either way).
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const SHOTS = arg('--shots', null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const STEPS = 6;

let failed = 0;
const report = (check, ok, detail = {}) => {
  const row = { check, ...detail, ok };
  if (!ok) failed++;
  console.log(JSON.stringify(row));
};

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1280, height: 800 },
});
const pageErrors = [];
const open = async (url) => {
  // a fresh context per page: the recipient must not inherit the sender's saved layer state
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e?.message || e).slice(0, 160)));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager && window.__godsEyeView?.styleManager, { timeout: 180000 });
  await page.evaluate(() => window.__godsEyeView.styleManager.initialRestorePromise.then(() => true, () => false));
  await bootSettled(page);
  return page;
};
const state = (page) => page.evaluate(() => {
  const { observedTime, dataManager } = window.__godsEyeView;
  const fires = dataManager.layers.get('fires')?.module;
  return {
    iso: observedTime.get(),
    label: document.querySelector('#observed-time .ot-label')?.textContent ?? null,
    livePressed: document.querySelector('#observed-time .ot-live')?.getAttribute('aria-pressed') ?? null,
    firesOn: dataManager.isEnabled('fires'),
    firesSpan: observedTime.layerSpan('fires'),
    firesObserved: fires?.getStats().observed ?? null,
    ot: new URLSearchParams(window.location.hash.slice(1)).get('ot'),
    hash: window.location.hash,
  };
});
const linkOf = (hash) => `${new URL(SITE).origin}${new URL(SITE).pathname}${hash}`;
// the recipient's fires are on and have told the bar their span: from here on, a bar still at Live is the link, not timing
const firesReady = (page) => page.waitForFunction(() => {
  const { observedTime, dataManager } = window.__godsEyeView;
  return dataManager.isEnabled('fires') && observedTime.layerSpan('fires') !== null;
}, { timeout: 120000, polling: 250 });

try {
  const sender = await open(SITE);
  await sender.evaluate(() => {
    const btn = document.querySelector('[data-layer-id="fires"] .data-toggle-btn');
    if (!btn) throw new Error('no toggle button for fires');
    btn.click();
  });
  await firesReady(sender);
  await sender.waitForFunction(() => document.getElementById('observed-time')?.style.display === 'flex', { timeout: 60000 });
  for (let k = 0; k < STEPS; k++) {
    const before = await sender.evaluate(() => window.__godsEyeView.observedTime.getMs());
    await sender.click('#observed-time .ot-back');
    await sender.waitForFunction((b) => window.__godsEyeView.observedTime.getMs() !== b, { timeout: 15000 }, before);
  }
  // the address bar is written on a 500 ms debounce: wait for the instant to land in it, and report what was there if it never does
  await sender.waitForFunction((want) => new URLSearchParams(window.location.hash.slice(1)).get('ot') === want,
    { timeout: 15000, polling: 250 }, await sender.evaluate(() => window.__godsEyeView.observedTime.get())).catch(() => {});
  const sent = await state(sender);
  report('sender-stepped-back', sent.iso !== null && sent.firesObserved === sent.iso && sent.livePressed === 'false',
    { iso: sent.iso, label: sent.label, firesObserved: sent.firesObserved });
  report('sender-link-names-the-instant', sent.ot === sent.iso, { ot: sent.ot, iso: sent.iso });

  const recipient = await open(linkOf(sent.hash));
  await firesReady(recipient);
  await recipient.waitForFunction((want) => window.__godsEyeView.observedTime.get() === want
    && window.__godsEyeView.dataManager.layers.get('fires')?.module.getStats().observed === want,
  { timeout: 30000, polling: 250 }, sent.iso).catch(() => {});
  const got = await state(recipient);
  report('recipient-bar-at-the-instant', got.iso === sent.iso && got.label === sent.label && got.livePressed === 'false',
    { sent: sent.iso, got: got.iso, sentLabel: sent.label, gotLabel: got.label, livePressed: got.livePressed });
  report('recipient-fires-drew-the-instant', got.firesOn && got.firesObserved === sent.iso, { firesOn: got.firesOn, firesObserved: got.firesObserved });
  if (SHOTS) await recipient.screenshot({ path: `${SHOTS}/share_time_recipient.png` });

  // Control: back to Live, and the Live link opens at Live (with the link's fires on, so the restore itself ran)
  await sender.click('#observed-time .ot-live');
  await sender.waitForFunction(() => window.__godsEyeView.observedTime.isLive()
    && !new URLSearchParams(window.location.hash.slice(1)).has('ot'), { timeout: 15000, polling: 250 }).catch(() => {});
  const liveSent = await state(sender);
  report('live-link-names-no-instant', liveSent.iso === null && liveSent.ot === null, { iso: liveSent.iso, ot: liveSent.ot });
  const liveRecipient = await open(linkOf(liveSent.hash));
  await firesReady(liveRecipient);
  const liveGot = await state(liveRecipient);
  report('live-link-opens-at-live', liveGot.firesOn && liveGot.iso === null && liveGot.firesObserved === null && liveGot.livePressed === 'true',
    { firesOn: liveGot.firesOn, iso: liveGot.iso, firesObserved: liveGot.firesObserved, livePressed: liveGot.livePressed });

  report('no-page-errors', pageErrors.length === 0, { errors: pageErrors.slice(0, 3) });
} catch (e) {
  report('run', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
