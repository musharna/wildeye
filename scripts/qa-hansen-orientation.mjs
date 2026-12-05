#!/usr/bin/env node
/**
 * qa-hansen-orientation.mjs — real-browser known answer: forest loss is drawn the right way up. Every tile was drawn
 * upside down until 2026-12-04 (the recolour worker's ImageBitmap was not flipped for Cesium), which put a coast's inland
 * loss out over the sea. Over the Maine coast, each orange pixel on screen is mapped back to its place and looked up in
 * Global Forest Watch's own tile: drawn right, the tile has loss there; drawn upside down, it has loss at the row
 * mirrored about the tile's middle instead. Unit tests could not see this: the pixels were right, only their placement
 * on the globe was wrong.
 * Run: node scripts/qa-hansen-orientation.mjs [--url https://musharna.github.io/wildeye/]
 * One JSON line per check; exits 1 when any check fails.
 */
import puppeteer from 'puppeteer';
import { decodePng } from '../src/data/pngDecode.js';
import { hansenTileUrl } from '../src/data/hansenLoss.js';
import { FIRST_YEAR, LAST_YEAR, rampColour } from '../src/data/hansenPixels.js';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
// half land, half sea: Maine's coast, straight down from 300 km
const VIEW = 'v=2&lat=43.6&lon=-69.6&alt=300000&heading=0&pitch=-90&roll=0&map=esri-imagery';
const MIN_SAMPLES = 30; // orange pixels needed for a verdict (the right-way-up build drew several hundred)
const RIGHT_SHARE = 0.9; // of them backed by loss at their own place in GFW's tile
const NEAR = 3; // tile pixels around a point: one screen pixel spans more than one tile pixel

const results = [];
const report = (check, ok, detail = {}) => {
  const row = { check, ...detail, ok };
  results.push(row);
  console.log(JSON.stringify(row));
};

// A screen pixel near any colour of the layer's own ramp (yellow → orange → deep red, every year), so no loss year is
// left out (review #193: a fixed orange test missed the reds of 2021 on). The Esri imagery here is green, blue and grey.
const RAMP = Array.from({ length: LAST_YEAR - FIRST_YEAR + 1 }, (_, k) => rampColour(FIRST_YEAR + k));
const NEAR_RAMP = 40; // RGB distance: the drawn colour is the ramp's, softened where loss is sparse
const isLoss = (r, g, b) => RAMP.some(([R, G, B]) => (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2 < NEAR_RAMP ** 2);

async function orangeAt(page) {
  const shot = await decodePng(new Uint8Array(await page.screenshot()));
  const hits = [];
  for (let y = 0; y < shot.height; y += 1)
    for (let x = 0; x < shot.width; x += 1) {
      const i = (y * shot.width + x) * 4;
      if (isLoss(shot.data[i], shot.data[i + 1], shot.data[i + 2])) hits.push([x, y]);
    }
  return hits;
}

async function settle(page, tileState) {
  await page.waitForFunction(() => window.__godsEyeView.viewer.scene.globe.tilesLoaded, { timeout: 300000, polling: 500 });
  // until no forest-loss tile has been asked for in 8 s and the globe is still loaded
  while (Date.now() - tileState.lastAt < 8000) await new Promise((r) => setTimeout(r, 500)); // qa-wait-ok: quiet-network wait for tiles; no interaction follows
  await page.waitForFunction(() => window.__godsEyeView.viewer.scene.globe.tilesLoaded, { timeout: 300000, polling: 500 });
}

const tiles = new Map();
async function tile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (!tiles.has(key)) {
    const res = await fetch(hansenTileUrl(z, x, y));
    if (!res.ok) throw new Error(`GFW tile ${key} HTTP ${res.status}`);
    tiles.set(key, await decodePng(new Uint8Array(await res.arrayBuffer())));
  }
  return tiles.get(key);
}

/** Loss pixels within NEAR of a place in GFW's tile at level z, at its own row and at the mirrored row. */
async function lossNear(z, lat, lon) {
  const n = 2 ** z;
  const fx = ((lon + 180) / 360) * n;
  const r = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const t = await tile(z, Math.floor(fx), Math.floor(fy));
  const px = Math.floor((fx - Math.floor(fx)) * t.width);
  const py = Math.floor((fy - Math.floor(fy)) * t.height);
  const count = (cy) => {
    let k = 0;
    for (let dy = -NEAR; dy <= NEAR; dy += 1)
      for (let dx = -NEAR; dx <= NEAR; dx += 1) {
        const x = px + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < t.width && y < t.height && t.data[(y * t.width + x) * 4 + 3] !== 0) k += 1;
      }
    return k;
  };
  return { own: count(py), mirrored: count(t.height - 1 - py) };
}

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1440, height: 900 },
});
const pageErrors = [];
try {
  const page = await browser.newPage();
  page.on('pageerror', (e) => pageErrors.push(String(e?.stack || e?.message || e).slice(0, 400)));
  const tileState = { lastAt: Date.now(), levels: new Set() };
  page.on('request', (q) => {
    const m = q.url().match(/umd_tree_cover_loss\/[^/]+\/dynamic\/(\d+)\/\d+\/\d+\.png/);
    if (m) {
      tileState.lastAt = Date.now();
      tileState.levels.add(Number(m[1]));
    }
  });

  // detector control: with the layer off, this view has (almost) no orange
  await page.goto(`${SITE}#${VIEW}&l=`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await settle(page, tileState);
  const off = (await orangeAt(page)).length;

  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('hansen-loss', true, { origin: 'user' }));
  tileState.lastAt = Date.now();
  await settle(page, tileState);
  const hits = await orangeAt(page);
  report('detector-sees-the-layer', hits.length >= 10 * Math.max(1, off), { orangeOff: off, orangeOn: hits.length });

  // no level seen means the tile URL changed shape: say so, never ask GFW for level -Infinity (review #193)
  if (!tileState.levels.size) throw new Error('no forest-loss tile request matched umd_tree_cover_loss/…/dynamic/{z}/{x}/{y}.png');
  const z = Math.max(...tileState.levels);
  const step = Math.max(1, Math.floor(hits.length / 400));
  const places = await page.evaluate((pts) => {
    const { viewer } = window.__godsEyeView;
    const toDeg = 180 / Math.PI;
    return pts.map(([x, y]) => {
      const c = viewer.camera.pickEllipsoid({ x, y }, viewer.scene.globe.ellipsoid);
      if (!c) return null;
      const g = viewer.scene.globe.ellipsoid.cartesianToCartographic(c);
      return [g.latitude * toDeg, g.longitude * toDeg];
    });
  }, hits.filter((_, i) => i % step === 0));
  let right = 0, mirroredOnly = 0, sampled = 0;
  for (const p of places) {
    if (!p) continue;
    const { own, mirrored } = await lossNear(z, ...p);
    sampled += 1;
    if (own > 0) right += 1;
    else if (mirrored > 0) mirroredOnly += 1;
  }
  const share = sampled ? right / sampled : 0;
  report('loss-is-drawn-the-right-way-up', sampled >= MIN_SAMPLES && share >= RIGHT_SHARE, {
    level: z,
    sampled,
    backedAtOwnPlace: right,
    backedOnlyMirrored: mirroredOnly,
    share: Number(share.toFixed(3)),
  });
} catch (e) {
  report('run', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
report('no-page-errors', pageErrors.length === 0, { pageErrors: pageErrors.slice(0, 5) });
const failed = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, checks: results.length, failed }));
process.exit(failed ? 1 : 0);
