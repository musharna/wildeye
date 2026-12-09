#!/usr/bin/env node
/**
 * qa-layer-fetch-fails.mjs — a layer whose data request fails says so, and nothing throws past it (review #222: 24 layers' update()
 * catch called resumeEvents() with no suspension open, and Cesium's DeveloperError ships, so a network failure threw from the catch).
 * Run: heavy-run node scripts/qa-layer-fetch-fails.mjs [--url https://musharna.github.io/wildeye/]
 * Active fires' data request is aborted (a network failure); fires is turned on. Then:
 * 1. update() throws nothing (the manager logs a throw as "fires update error"; Cesium's text is "resumeEvents can not be called");
 * 2. the layer reports the load error (getStats().error), not a thrown one.
 * Positive control: a second load with the request let through succeeds (the harness can tell a working layer).
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed++; console.log(JSON.stringify(row)); };
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  let block = true;
  await page.setRequestInterception(true);
  page.on('request', (r) => (block && /\/data\/fires\.geojson/.test(r.url()) ? r.abort('failed') : r.continue()));
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  const fires = () => page.evaluate(() => { const r = window.__godsEyeView.dataManager.layers.get('fires'); return r?.module.getStats?.().error ?? null; });
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('fires', true, { origin: 'user' }).catch((e) => console.log(`setEnabled rejected: ${e?.message}`)));
  await page.waitForFunction(() => { const r = window.__godsEyeView.dataManager.layers.get('fires'); return Boolean(r?.module.getStats?.().error); }, { timeout: 60000 }).catch(() => {});
  const error = await fires();
  // update() reports a failed load by returning false, which the manager logs as "fires update error: LifecycleRejectedError";
  // anything update() throws it logs under the same prefix with the thrown error (live: the minified DeveloperError, "[object f]")
  const thrown = logs.filter((l) => /fires update error: (?!LifecycleRejectedError)|resumeEvents can not be called/.test(l));
  report({ check: 'no-throw-from-catch', thrown: thrown.map((t) => t.slice(0, 160)), ok: thrown.length === 0 });
  report({ check: 'error-reported', error, ok: /load error/.test(error || '') });
  // positive control: let the request through and load again
  block = false;
  const reloaded = await page.evaluate(() => window.__godsEyeView.dataManager.layers.get('fires').module.update());
  report({ check: 'loads-when-reachable', reloaded, error: await fires(), ok: reloaded === true && (await fires()) === null });
} catch (e) {
  report({ check: 'run', error: String(e?.message || e).slice(0, 300), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
