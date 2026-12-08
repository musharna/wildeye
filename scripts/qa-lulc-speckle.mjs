#!/usr/bin/env node
/**
 * qa-lulc-speckle.mjs — zoomed out to the whole globe, Esri land cover shows each area's main class, not a speckle of single 10 m
 * cells (critic 2026-12-08: Compare's default pair, Esri vs MODIS land cover, looked broken on its Esri half).
 *   node scripts/qa-lulc-speckle.mjs [--url https://musharna.github.io/wildeye/] [--shot <png>]  (writes <png>-esri / -modis)
 * One globe view, three screenshots: the basemap alone, then Esri land cover alone, then MODIS land cover alone. A pixel is drawn
 * where it differs from the basemap shot; speckle is the share of side-by-side drawn pairs (right and below) whose colours differ.
 * MODIS (one 500 m map) is the control: the measure must read it as smooth, so a high Esri reading is the layer, not the measure.
 * Critic 2026-12-08: majority skips cells with no data, so over open sea any atoll or reef drew a whole pixel of Water, blue squares
 * off Somalia and Madagascar. So also: in open-ocean boxes round the Maldives, Chagos, Lakshadweep and the Seychelles, the Esri
 * shot draws at most MAX_OCEAN_SHARE of the pixels, with an inland Indian box of the same view drawn (the control: a blank layer
 * cannot pass).
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';
import { decodePng } from '../src/data/pngDecode.js';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const SHOT = argv.includes('--shot') ? argv[argv.indexOf('--shot') + 1] : null;
// measured 2026-12-08 at this view: live Esri (one nearest 10 m cell per pixel) 0.468, MODIS 0.23
const MAX_SPECKLE = 0.3;
const MIN_DRAWN = 20000; // px: the layer covers Eurasia and Africa in this view, so a blank globe cannot pass as smooth
// [west, south, east, north] degrees: open sea round atolls and reefs. Measured 2026-12-08 at this view: majority alone (live) drew
// 0.284 of their pixels, cut to nearest's footprint 0.075 (what is left is atoll lagoons the source classes Water, as nearest drew them).
const OCEAN = { maldivesChagos: [71, -8, 75, 8], lakshadweep: [71, 9, 73.5, 13], seychelles: [52, -8, 57, -3] };
const LAND = [75, 17, 79, 21]; // the Deccan: crops and rangeland, unlike the basemap there (bare ground on inland Arabia matched its desert)
const MAX_OCEAN_SHARE = 0.15;
const MIN_LAND_SHARE = 0.95;
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };
const dist = (d, i, j) => Math.hypot(d[i] - d[j], d[i + 1] - d[j + 1], d[i + 2] - d[j + 2]);

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  const tileUrls = [];
  page.on('request', (r) => { if (/Sentinel2_10m_LandCover\/ImageServer\/exportImage/.test(r.url())) tileUrls.push(r.url()); });
  // canvas px are screenshot px only at scale 1
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  const url = new URL(SITE);
  url.hash = 'v=2&lat=30&lon=45&alt=20000000&heading=360&pitch=-90&roll=0&map=esri-imagery';
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  // tilesLoaded held over 60 frames, not its first true (LESSONS 2026-12-07: true between batches while tiles still decode)
  const settled = () => page.waitForFunction(() => {
    const g = window.__godsEyeView.viewer.scene.globe;
    window.__loadedRun = g.tilesLoaded ? (window.__loadedRun || 0) + 1 : 0;
    return window.__loadedRun >= 60;
  }, { timeout: 300000, polling: 'raf' });
  const only = async (id) => {
    await page.evaluate((id) => {
      const dm = window.__godsEyeView.dataManager;
      for (const other of ['esri-lulc', 'gibs-landcover']) if (other !== id) dm.setEnabled(other, false, { origin: 'user' });
      if (id) dm.setEnabled(id, true, { origin: 'user' });
    }, id);
    // a turned-off drape stays in the imagery list, hidden: off is read from the manager, on from the drape stack
    await page.waitForFunction((id) => {
      const g = window.__godsEyeView;
      const off = ['esri-lulc', 'gibs-landcover'].filter((o) => o !== id).every((o) => !g.dataManager.isEnabled(o));
      return off && (!id || (g.dataManager.isEnabled(id) && g.drapeStack().some((e) => e.id === id && e.onGlobe)));
    }, { timeout: 120000 }, id);
    await page.evaluate(() => { window.__loadedRun = 0; });
    await settled();
  };
  const shot = async (suffix) => decodePng(new Uint8Array(await page.screenshot({ type: 'png',
    ...(SHOT ? { path: suffix ? SHOT.replace(/\.png$/, '') + `-${suffix}.png` : SHOT } : {}) })));

  await only(null);
  const base = await shot('');
  const measure = (img) => {
    const { width: w, height: h, data: d } = img, b = base.data;
    const drawn = new Uint8Array(w * h);
    let n = 0;
    for (let p = 0; p < w * h; p++) {
      const i = p * 4;
      if (Math.hypot(d[i] - b[i], d[i + 1] - b[i + 1], d[i + 2] - b[i + 2]) > 30) {
        drawn[p] = 1; n += 1;
      }
    }
    let pairs = 0, differ = 0;
    for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
      const p = y * w + x;
      if (!drawn[p]) continue;
      for (const q of [p + 1, p + w]) {
        if (!drawn[q]) continue;
        pairs += 1;
        if (dist(d, p * 4, q * 4) > 20) differ += 1;
      }
    }
    return { drawn: n, speckle: pairs ? +(differ / pairs).toFixed(3) : null, mask: drawn };
  };

  // the screen pixels inside each lon/lat box, read off the globe (canvas px = screenshot px at scale 1)
  const boxPixels = await page.evaluate((boxes) => {
    const v = window.__godsEyeView.viewer, box = v.scene.canvas.getBoundingClientRect();
    const out = Object.fromEntries(Object.keys(boxes).map((k) => [k, []]));
    for (let y = 0; y < box.height; y++) for (let x = 0; x < box.width; x++) {
      const c = v.camera.pickEllipsoid({ x, y });
      if (!c) continue;
      const g = v.scene.globe.ellipsoid.cartesianToCartographic(c);
      const lon = (g.longitude * 180) / Math.PI, lat = (g.latitude * 180) / Math.PI;
      for (const [name, [w, s, e, n]] of Object.entries(boxes)) {
        if (lon >= w && lon <= e && lat >= s && lat <= n) out[name].push(Math.round(box.top + y) * window.innerWidth + Math.round(box.left + x));
      }
    }
    return out;
  }, { ...OCEAN, land: LAND });

  await only('esri-lulc');
  const esri = measure(await shot('esri'));
  const shareDrawn = (name) => { const px = boxPixels[name]; return { px: px.length, drawn: px.filter((p) => esri.mask[p]).length }; };
  const ocean = Object.fromEntries(Object.keys(OCEAN).map((k) => [k, shareDrawn(k)]));
  const land = shareDrawn('land');
  const oceanPx = Object.values(ocean).reduce((a, o) => a + o.px, 0), oceanDrawn = Object.values(ocean).reduce((a, o) => a + o.drawn, 0);
  delete esri.mask;
  // each majority tile is cut to a nearest one of the same box (esriLulc.js lulcMaskUrl), so the two counts match
  const majorityTiles = tileUrls.filter((u) => /interpolation=RSP_Majority/.test(u)).length;
  const nearestTiles = tileUrls.length - majorityTiles;
  await only('gibs-landcover');
  const modis = measure(await shot('modis'));
  delete modis.mask;

  report('control: MODIS land cover at the same view is drawn and reads smooth',
    modis.drawn >= MIN_DRAWN && modis.speckle !== null && modis.speckle <= MAX_SPECKLE, { modis, max: MAX_SPECKLE });
  report('Esri land cover at globe zoom is drawn and reads smooth, not a speckle of single 10 m cells',
    esri.drawn >= MIN_DRAWN && esri.speckle !== null && esri.speckle <= MAX_SPECKLE,
    { esri, max: MAX_SPECKLE, majorityTiles, nearestTiles });
  const oceanShare = oceanPx ? +(oceanDrawn / oceanPx).toFixed(3) : null, landShare = land.px ? +(land.drawn / land.px).toFixed(3) : null;
  report('Esri land cover draws (almost) nothing over open ocean round atolls and reefs, and draws the inland control box',
    oceanPx >= 1000 && oceanShare <= MAX_OCEAN_SHARE && landShare >= MIN_LAND_SHARE,
    { ocean, oceanShare, max: MAX_OCEAN_SHARE, land, landShare, min: MIN_LAND_SHARE });
} catch (e) {
  report('qa-lulc-speckle', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
process.exit(results.length > 0 && results.every((r) => r.ok) ? 0 : 1);
