#!/usr/bin/env node
/**
 * qa-lulc-ross.mjs — real-browser check: Esri land cover's "Water" block on the Ross Ice Shelf is drawn as the service serves it,
 * and the Layers caption names it as the source's error (critic 2026-12-08 read the block as an app artifact).
 *   node scripts/qa-lulc-ross.mjs [--url https://musharna.github.io/wildeye/] [--shot <png>]  (also writes <png>-caption.png)
 * Looking down on 79° S 180° with only land cover on (the newest year, 2025): the screen pixel at 178.5° W is the Water class and
 * the one at 175° W is Snow or ice (the control: the measure tells the two apart), so the block is the data's, not a drape fault;
 * then the land-cover row's caption, drawn in the open Layers panel, names the Ross Ice Shelf strip as a source error.
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';
import { decodePng } from '../src/data/pngDecode.js';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const SHOT = argv.includes('--shot') ? argv[argv.indexOf('--shot') + 1] : null;
// the service's Cartographic Renderer colors (src/data/esriLulc.js CLASSES), typed here, not imported from the code under test
const WATER = [26, 91, 171], SNOW = [242, 250, 255];
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  // canvas px are screenshot px only at scale 1
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  const url = new URL(SITE);
  url.hash = 'v=2&lat=-79&lon=180&alt=1500000&heading=360&pitch=-90&roll=0&map=esri-imagery';
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('esri-lulc', true, { origin: 'user' }));
  await page.waitForFunction(() => window.__godsEyeView.drapeStack().some((e) => e.id === 'esri-lulc' && e.onGlobe), { timeout: 120000 });
  // tilesLoaded held over 60 frames, not its first true (LESSONS 2026-12-07: true between batches while tiles still decode)
  await page.waitForFunction(() => {
    const g = window.__godsEyeView.viewer.scene.globe;
    window.__loadedRun = g.tilesLoaded ? (window.__loadedRun || 0) + 1 : 0;
    return window.__loadedRun >= 60;
  }, { timeout: 300000, polling: 'raf' });
  const spots = await page.evaluate(() => {
    const v = window.__godsEyeView.viewer;
    const box = v.scene.canvas.getBoundingClientRect();
    const at = (lon, lat) => {
      const p = v.scene.cartesianToCanvasCoordinates(v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: (lon * Math.PI) / 180, latitude: (lat * Math.PI) / 180, height: 0 }));
      return p ? { x: Math.round(box.left + p.x), y: Math.round(box.top + p.y) } : null;
    };
    return { block: at(-178.5, -79), shelf: at(-175, -79) };
  });
  const img = await decodePng(new Uint8Array(await page.screenshot({ type: 'png', ...(SHOT ? { path: SHOT } : {}) })));
  const px = (p) => { const i = (p.y * img.width + p.x) * 4; return Array.from(img.data.slice(i, i + 3)); };
  const block = spots.block && px(spots.block), shelf = spots.shelf && px(spots.shelf);
  report('ross block is drawn as the service serves it: Water at 178.5° W, Snow or ice at 175° W (control)',
    Boolean(block && shelf) && dist(block, WATER) <= 12 && dist(shelf, SNOW) <= 12, { spots, block, shelf });

  await page.click('[data-collapse-target="data-panel"]');
  await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 15000 });
  // the land-cover row is drawn inside its open group: open every group, one at a time (a click re-renders the list)
  await page.waitForFunction(() => document.querySelectorAll('#data-panel .layer-group-head').length > 0, { timeout: 30000 });
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      const head = document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]');
      if (!head) return;
      head.click();
    }
  });
  await page.waitForFunction(() => document.querySelector('.data-toggle-row[data-layer-id="esri-lulc"] .data-toggle-legend-item'), { timeout: 60000 });
  const caption = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.data-toggle-row[data-layer-id="esri-lulc"] .data-toggle-legend-item')];
    const last = items.at(-1);
    last.scrollIntoView({ block: 'center' });
    const b = last.getBoundingClientRect();
    return { text: last.textContent, shown: b.width > 0 && b.height > 0 && getComputedStyle(last).visibility !== 'hidden' };
  });
  if (SHOT) await page.screenshot({ path: SHOT.replace(/\.png$/, '') + '-caption.png' });
  report('the land-cover caption names the Ross Ice Shelf strip as a source error, beside its 80° S note',
    caption.shown && /none south of 80° S/.test(caption.text) && /Source error: the 2023–2025 maps show a strip of the Ross Ice Shelf at 180° as water\./.test(caption.text),
    { caption: caption.text.slice(0, 320), shown: caption.shown });
} catch (e) {
  report('qa-lulc-ross', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
process.exit(results.length > 0 && results.every((r) => r.ok) ? 0 : 1);
