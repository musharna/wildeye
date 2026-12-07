#!/usr/bin/env node
/**
 * qa-forest-loss-visible.mjs — forest loss shows at the opening view, and the time bar names its year (critic 2026-12-05:
 * the layer looked empty until zoomed in, and a scrub read "2005-10-03 00:00 UTC" for a yearly product).
 * Run: heavy-run node scripts/qa-forest-loss-visible.mjs [--url https://musharna.github.io/wildeye/]
 * 1. At the opening view, the share of globe pixels that change when forest loss turns on is at least MIN_CHANGED.
 *    Positive control: two screenshots with it off differ by under a tenth of that (the scene is still).
 * 2. At Live the bar's label is the newest year (it was empty) and the row gives its age (positive control for 4).
 * 3. A real click on the bar's back button with forest loss alone on: the bar leaves Live and its label is a bare year.
 * 4. The row then says "showing <that year>", not "just now" (it had just been fetched, for a past year).
 * 5. With fires on too the bar runs past 2025; one step back from Live, the forest-loss row says "newest is 2025", not
 *    "showing 2026" (the bar's time is past its data). Check 4 is its positive control.
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';
import { decodePng } from '../src/data/pngDecode.js';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
// Alpha = intensity changed 1.2% of the globe's pixels at this view, which a first visitor read as empty (critic 2026-12-05);
// the intensity curve changes 7.2% (both measured 2026-12-06). 3% sits between them.
const MIN_CHANGED = 0.03;
const DIFF = 40; // summed RGB change for a pixel to count as changed

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
const report = (row) => { if (!row.ok) failed++; console.log(JSON.stringify(row)); };

// Every tile asked for has arrived and a frame has been drawn with them.
const settle = (page) => page.waitForFunction(() => {
  const s = window.__godsEyeView.viewer.scene;
  s.requestRender();
  return s.globe.tilesLoaded;
}, { timeout: 180000, polling: 500 }).then(() => page.evaluate(() => new Promise((res) => {
  const s = window.__godsEyeView.viewer.scene;
  const off = s.postRender.addEventListener(() => { off(); res(); });
  s.requestRender();
})));
// What is on screen (a WebGL canvas cannot be read back without preserveDrawingBuffer), as RGBA bytes.
const pixels = async (page) => decodePng(await page.screenshot({ type: 'png' }));
// Only the middle of the screen, inside the globe: the time bar that appears with the layer and the panels stay out.
const share = ({ width, height, data: a }, { data: b }) => {
  let globe = 0, changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    const x = (i / 4) % width, y = Math.floor(i / 4 / width);
    if (x < width * 0.3 || x > width * 0.7 || y < height * 0.15 || y > height * 0.75) continue;
    // the sky and space around the globe are near-uniform; count only pixels that are globe in the off frame
    if (a[i] + a[i + 1] + a[i + 2] > 700) continue;
    globe++;
    if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > DIFF) changed++;
  }
  return { globe, changed, share: globe ? changed / globe : 0 };
};

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await settle(page);
  const off1 = await pixels(page);
  await settle(page);
  const off2 = await pixels(page);
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('hansen-loss', true, { origin: 'user' }));
  await page.waitForFunction(() => window.__godsEyeView.dataManager.isEnabled('hansen-loss'), { timeout: 60000 });
  await settle(page);
  const on = await pixels(page);
  const still = share(off1, off2);
  const shown = share(off1, on);
  report({ check: 'loss-visible-at-opening-view', still: +still.share.toFixed(4), changed: +shown.share.toFixed(4), globePx: shown.globe, min: MIN_CHANGED,
    ok: shown.share >= MIN_CHANGED && still.share < MIN_CHANGED / 10 });

  // the bar: forest loss alone, one real click back from Live
  const onIds = await page.evaluate(() => [...window.__godsEyeView.dataManager.layers.keys()].filter((id) => window.__godsEyeView.dataManager.isEnabled(id)));
  await page.waitForFunction(() => document.getElementById('observed-time')?.style.display === 'flex', { timeout: 60000 });
  const rowMeta = () => page.$eval('[data-layer-id="hansen-loss"] .data-toggle-meta', (e) => e.textContent).catch(() => null);
  // at Live the bar names the newest year it reaches, and the row its age (critic 2026-12-05: no timestamp at Live)
  const liveLabel = await page.$eval('#observed-time .ot-label', (e) => e.textContent);
  const liveMeta = await rowMeta();
  report({ check: 'live-names-its-time', liveLabel, liveMeta, ok: /^\d{4}$/.test(liveLabel) && Boolean(liveMeta) && !/showing/.test(liveMeta) });
  await page.click('#observed-time .ot-back');
  // a step back is a week, so the year may not change: wait for the bar to leave Live
  await page.waitForFunction(() => document.querySelector('#observed-time .ot-live')?.getAttribute('aria-pressed') === 'false', { timeout: 15000 });
  const label = await page.$eval('#observed-time .ot-label', (e) => e.textContent);
  report({ check: 'bar-names-the-year', onIds, label, ok: onIds.length === 1 && /^\d{4}$/.test(label) });
  // scrubbed, the row says the time it shows, not "just now" (critic 2026-12-05)
  await page.waitForFunction((l) => document.querySelector('[data-layer-id="hansen-loss"] .data-toggle-meta')?.textContent.includes(`showing ${l}`), { timeout: 15000 }, label).catch(() => {});
  const meta = await rowMeta();
  report({ check: 'row-names-the-time-shown', label, meta, ok: Boolean(meta?.includes(`showing ${label}`)) && !/just now|ago/.test(meta) });
  // with fires on, the bar reaches past forest loss's 2025; one step back from Live is then a time forest loss has no data for,
  // and its row names the edge it stops at, not "showing 2026" (review #218)
  await page.click('#observed-time .ot-live');
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('fires', true, { origin: 'user' }));
  await page.waitForFunction(() => { const t = document.querySelector('#observed-time .ot-label')?.textContent || ''; return /^20\d\d-/.test(t) && t.slice(0, 4) > '2025'; }, { timeout: 120000 });
  await page.click('#observed-time .ot-back');
  await page.waitForFunction(() => document.querySelector('#observed-time .ot-live')?.getAttribute('aria-pressed') === 'false', { timeout: 15000 });
  const past = await page.$eval('#observed-time .ot-label', (e) => e.textContent);
  await page.waitForFunction(() => /newest is|showing/.test(document.querySelector('[data-layer-id="hansen-loss"] .data-toggle-meta')?.textContent || ''), { timeout: 15000 }).catch(() => {});
  const pastMeta = await rowMeta();
  report({ check: 'row-past-its-data-names-its-edge', label: past, meta: pastMeta, ok: past.slice(0, 4) > '2025' && Boolean(pastMeta?.includes('newest is 2025')) && !/showing/.test(pastMeta) });
} catch (e) {
  report({ check: 'run', error: String(e?.message || e).slice(0, 300), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
