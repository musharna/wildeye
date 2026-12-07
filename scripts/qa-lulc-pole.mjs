#!/usr/bin/env node
/**
 * qa-lulc-pole.mjs — Esri land cover draws no ring round the South Pole (critic 2026-12-05: a stray circle at the pole in Compare).
 *   node scripts/qa-lulc-pole.mjs [--url https://musharna.github.io/wildeye/]
 * The classes stop at 80° S, beside transparent pixels; filtered, the edge drew a grey ring. Looking straight down on the pole with
 * only the land cover on, the share of points on the 80° S circle with a grey pixel (luminance 90-215, channel spread under 30, so
 * not sea) within 2 px, against the same share on the 78.5° S circle (the control: the measure reads no ring where there is none).
 * --shot <png> saves the screenshot; --slow-lulc <ms> delays each land-cover tile (the cold-cache case). One JSON line; exits 1
 * on failure.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';
import { decodePng } from '../src/data/pngDecode.js';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const SHOT = argv.includes('--shot') ? argv[argv.indexOf('--shot') + 1] : null;
const MAX_GREY = 0.05; // the ring measured 2026-12-06 on the live site is well above this; snow inside reads ~0

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let ok = false;
try {
  const page = await browser.newPage();
  // --slow-lulc MS holds each land-cover tile response back MS ms: the cold-cache case the 60-frame wait below is for
  const SLOW = process.argv.includes('--slow-lulc') ? Number(process.argv[process.argv.indexOf('--slow-lulc') + 1]) : 0;
  if (SLOW > 0) {
    await page.setRequestInterception(true);
    page.on('request', (r) => (/Sentinel2_10m_LandCover/.test(r.url()) ? setTimeout(() => r.continue(), SLOW) : r.continue()));
  }
  // canvas px are screenshot px only at scale 1 (review #217)
  await page.setViewport({ width: 1000, height: 800, deviceScaleFactor: 1 });
  const url = new URL(SITE);
  url.hash = 'v=2&lat=-89.9&lon=0&alt=9000000&heading=360&pitch=-90&roll=0&map=esri-imagery';
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('esri-lulc', true, { origin: 'user' }));
  await page.waitForFunction(() => window.__godsEyeView.drapeStack().some((e) => e.id === 'esri-lulc' && e.onGlobe), { timeout: 120000 });
  // tilesLoaded held over 60 frames, not its first true: on a cold cache it was true while land-cover tiles were still decoding,
  // and the 78.5° S control read the base imagery's grey ice (0.067 on the first run after each deploy, 0.006 warm)
  await page.waitForFunction(() => {
    const g = window.__godsEyeView.viewer.scene.globe;
    window.__loadedRun = g.tilesLoaded ? (window.__loadedRun || 0) + 1 : 0;
    return window.__loadedRun >= 60;
  }, { timeout: 300000, polling: 'raf' });
  // window points round a latitude circle, every 2° of longitude
  const circles = await page.evaluate(() => {
    const v = window.__godsEyeView.viewer;
    const box = v.scene.canvas.getBoundingClientRect();
    const ring = (lat) => Array.from({ length: 180 }, (_, i) => {
      const world = v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: ((i * 2 - 180) * Math.PI) / 180, latitude: (lat * Math.PI) / 180, height: 0 });
      const p = v.scene.cartesianToCanvasCoordinates(world);
      return p ? [Math.round(box.left + p.x), Math.round(box.top + p.y)] : null;
    }).filter(Boolean);
    return { edge: ring(-80.03), inside: ring(-78.5) };
  });
  const png = await page.screenshot({ type: 'png', ...(SHOT ? { path: SHOT } : {}) });
  const img = await decodePng(new Uint8Array(png));
  // grey anywhere within 2 px of each point: the ring is a line about one pixel wide, not on the exact projected pixel
  const grey = (pts) => pts.filter(([x, y]) => {
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const i = ((y + dy) * img.width + (x + dx)) * 4;
      const [r, g, b] = [img.data[i], img.data[i + 1], img.data[i + 2]];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (l >= 90 && l <= 215 && Math.max(r, g, b) - Math.min(r, g, b) < 30) return true;
    }
    return false;
  }).length / pts.length;
  const edge = grey(circles.edge), inside = grey(circles.inside);
  ok = edge <= MAX_GREY && inside <= MAX_GREY && circles.edge.length > 100;
  console.log(JSON.stringify({ check: 'lulc-no-pole-ring', edgeGrey: +edge.toFixed(3), insideGrey: +inside.toFixed(3), points: circles.edge.length, max: MAX_GREY, ok }));
} catch (e) {
  console.log(JSON.stringify({ check: 'lulc-no-pole-ring', error: String(e?.message || e).slice(0, 300), ok: false }));
} finally {
  await browser.close();
}
process.exit(ok ? 0 : 1);
