#!/usr/bin/env node
/**
 * qa-drape-opacity.mjs — a value layer's colour on screen is its legend's colour (critic 2026-12-05: sea surface temperature
 * at 0.5 over the dark ocean read olive where its data was orange). Run: heavy-run node scripts/qa-drape-opacity.mjs [--url …]
 * 1. Each value layer listed below, turned on alone, sits on the globe at alpha 1; night lights, a picture with no legend,
 *    keeps its translucency (positive control: the reading can tell).
 * 2. Sea surface temperature over the open Atlantic: the screen pixel at the view's center is the PNG's pixel there, within
 *    TOLERANCE per channel. One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
// one per family: raster ramp, raster classes (pipeline + outlook + phytoplankton), GIBS ramp, GIBS classes, MAP WMS
const VALUE_LAYERS = ['oisst', 'chlor-a', 'ndvi', 'mhw', 'cmems-pft', 'crw-outlook', 'gibs-lst', 'gibs-gpp', 'gibs-landcover', 'malaria'];
const PICTURE = 'gibs-nightlights';
const AT = { lat: 30, lon: -50 }; // open Atlantic, far from any coast at 0.25°
const TOLERANCE = 24; // per channel: texture filtering between neighbouring 0.25° cells

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
const report = (row) => { if (!row.ok) failed++; console.log(JSON.stringify(row)); };

const alphaOnGlobe = (page, id) => page.evaluate(async (layerId) => {
  const g = window.__godsEyeView;
  await g.dataManager.setEnabled(layerId, true, { origin: 'user' });
  const t0 = performance.now();
  for (;;) {
    const e = g.drapeStack().find((d) => d.id === layerId && d.onGlobe);
    if (e) return { alpha: e.alpha };
    if (performance.now() - t0 > 120000) return { error: `${layerId} never reached the globe`, enabled: g.dataManager.isEnabled(layerId) };
    await new Promise((r) => setTimeout(r, 250));
  }
}, id);

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 700 });
  const url = new URL(SITE);
  url.hash = `v=2&lat=${AT.lat.toFixed(4)}&lon=${AT.lon.toFixed(4)}&alt=3000000&heading=360&pitch=-90&roll=0&map=esri-imagery`;
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);

  for (const id of [...VALUE_LAYERS, PICTURE]) {
    const r = await alphaOnGlobe(page, id);
    const ok = id === PICTURE ? r.alpha < 1 : r.alpha === 1;
    report({ check: `alpha-${id}`, ...r, ok });
  }

  // 2. what the eye sees over the Atlantic, against what the data says there
  const r = await alphaOnGlobe(page, 'oisst');
  await page.waitForFunction(() => window.__godsEyeView.viewer.scene.globe.tilesLoaded, { timeout: 120000, polling: 500 });
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
  const { cx, cy } = await page.evaluate(() => { const c = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { cx: Math.round(c.left + c.width / 2), cy: Math.round(c.top + c.height / 2) }; });
  const shot = await page.screenshot({ clip: { x: cx - 2, y: cy - 2, width: 5, height: 5 }, encoding: 'base64' });
  const seen = await page.evaluate(async (b64, at) => {
    const rgbOf = async (blob) => {
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      return { w: bmp.width, h: bmp.height, data: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
    };
    const s = await rgbOf(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const mid = (Math.floor(s.h / 2) * s.w + Math.floor(s.w / 2)) * 4;
    const manifest = await (await fetch(`data/rasters.json?t=${Date.now()}`)).json();
    const entry = (manifest.products || manifest).find?.((p) => p.id === 'oisst') ?? manifest.oisst;
    const png = await rgbOf(await (await fetch(entry.png)).blob());
    const b = entry.bounds;
    const col = Math.floor(((at.lon - b.west) / (b.east - b.west)) * png.w);
    const row = Math.floor(((b.north - at.lat) / (b.north - b.south)) * png.h);
    const i = (row * png.w + col) * 4;
    return { screen: [s.data[mid], s.data[mid + 1], s.data[mid + 2]], data: [png.data[i], png.data[i + 1], png.data[i + 2], png.data[i + 3]] };
  }, shot, AT);
  const diff = Math.max(...seen.screen.map((v, k) => Math.abs(v - seen.data[k])));
  report({ check: 'sst-screen-is-data-color', alpha: r.alpha, ...seen, diff, ok: seen.data[3] === 255 && diff <= TOLERANCE });
} catch (e) {
  report({ check: 'run', error: String(e?.message || e).slice(0, 200), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
