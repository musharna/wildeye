#!/usr/bin/env node
/**
 * qa-polar-caps.mjs — real-browser check: an opaque class drape reaches the poles without a disk of another colour.
 *   node scripts/qa-polar-caps.mjs [--url https://musharna.github.io/wildeye/]
 * MODIS land cover stops at 85.05° (Web Mercator), and the basemap's smeared pole showed above it as a dark disk (critic 2026-12-05).
 * With land cover on, looking down on each pole: the globe's colour at 88° matches its colour at 83° on the same meridian (the cap is the
 * drape's edge colour), and with Compare on the cap draws on its drape's side only. One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';
import { decodePng } from '../src/data/pngDecode.js';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 700 });
  await page.goto(`${SITE}#v=2&lat=0&lon=-40&alt=12000000&heading=0&pitch=-90&roll=0&map=esri-imagery&l=n`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await bootSettled(page);
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('gibs-landcover', true, { origin: 'user' }));
  for (const pole of [1, -1]) {
    // straight down on the pole, 7,000 km up; the destination is built with the viewer's own ellipsoid (no Cesium global on the page)
    await page.evaluate((pole) => {
      const v = window.__godsEyeView.viewer;
      const destination = v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: -40 * Math.PI / 180, latitude: 80 * pole * Math.PI / 180, height: 7e6 });
      v.camera.setView({ destination, orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 } });
    }, pole);
    await page.waitForFunction((pole) => Math.sign(window.__godsEyeView.viewer.camera.positionCartographic.latitude) === pole
      && window.__godsEyeView.viewer.scene.globe.tilesLoaded, { timeout: 180000, polling: 500 }, pole);
    // the caps are read off the edge tile after the drape shows; wait for them on the stack, not for a time
    await page.waitForFunction(() => window.__godsEyeView.drapeStack().some((e) => e.id.startsWith('gibs-landcover#cap') && e.onGlobe), { timeout: 60000 }).catch(() => {});
    await page.waitForFunction(() => window.__godsEyeView.viewer.scene.globe.tilesLoaded, { timeout: 120000, polling: 500 });
    const spots = await page.evaluate((pole) => {
      const v = window.__godsEyeView.viewer;
      const at = (lat) => {
        const ell = v.scene.globe.ellipsoid;
        const c = v.scene.cartesianToCanvasCoordinates(ell.cartographicToCartesian({ longitude: -40 * Math.PI / 180, latitude: lat * Math.PI / 180, height: 0 }));
        return c ? { x: Math.round(c.x), y: Math.round(c.y) } : null;
      };
      return { inner: at(88 * pole), outer: at(83 * pole), caps: window.__godsEyeView.drapeStack().filter((e) => e.id.startsWith('gibs-landcover#cap')).map((e) => e.id) };
    }, pole);
    const png = await decodePng(new Uint8Array(await page.screenshot({ type: 'png' })));
    const px = (p) => { const i = (p.y * png.width + p.x) * 4; return Array.from(png.data.slice(i, i + 3)); };
    const inner = spots.inner ? px(spots.inner) : null;
    const outer = spots.outer ? px(spots.outer) : null;
    const d = inner && outer ? Math.round(dist(inner, outer)) : null;
    report(`${pole > 0 ? 'north' : 'south'} pole: 88° matches 83° under land cover`, d !== null && d <= 40, { inner, outer, distance: d, caps: spots.caps });
  }
  // Compare: the pill pairs land cover with its partner (Esri land cover); each cap must draw on its drape's side only
  await page.waitForFunction(() => document.getElementById('compare-toggle')?.getAttribute('aria-disabled') === 'false', { timeout: 60000 });
  await page.click('#compare-toggle');
  await page.waitForFunction(() => window.__godsEyeView.drapeStack().some((e) => e.id === 'gibs-landcover' && e.onGlobe && e.splitDirection !== 0), { timeout: 120000 }).catch(() => {});
  const split = await page.evaluate(() => window.__godsEyeView.drapeStack().filter((e) => e.id.startsWith('gibs-landcover')));
  const drape = split.find((e) => e.id === 'gibs-landcover');
  const caps = split.filter((e) => e.id.startsWith('gibs-landcover#cap'));
  report('compare: the caps take land cover\'s side of the split', Boolean(drape && drape.splitDirection !== 0 && caps.length > 0
    && caps.every((c) => c.splitDirection === drape.splitDirection)), { split });
} finally {
  await browser.close();
}
process.exit(results.length === 3 && results.every((r) => r.ok) ? 0 : 1);
