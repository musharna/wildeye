#!/usr/bin/env node
/**
 * make-og-card.mjs — builds public/og-card.png, the 1200×630 picture a shared link previews as. A live globe shot
 * (animal tracks only, no page chrome) beside the site's name and a legend for its colors, in the site's own font and
 * colors. A bare screenshot read as unlabeled dots, and radar's heading rainbow beside the tracks' group colors could
 * not be told apart, so the card shows one layer (critics 2026-12-05).
 * Run: node scripts/make-og-card.mjs [--url https://musharna.github.io/wildeye/] [--out public/og-card.png]
 * The globe is live data: rerun to refresh it, and look at the result before committing it.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';
import { GROUP_COLORS } from '../src/data/tracks.js';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(arg('--out', path.join(ROOT, 'public', 'og-card.png')));
// the legend's colors come from the layer's own code, so the card cannot drift from the map
const groupChips = Object.entries(GROUP_COLORS)
  .map(([group, css]) => `<span class="chip"><span class="dot" style="background:${css}"></span>${group}</span>`)
  .join('');
const GLOBE = 630; // px, the card's height: the globe takes a square on the right
// straight down, west and north of the US start view so the Pacific whale and Alaska seal tracks face the viewer
const VIEW = 'v=2&lat=36&lon=-108&alt=8200000&heading=0&pitch=-90&roll=0&map=esri-imagery&l=1';

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: GLOBE, height: GLOBE });
  await page.goto(`${SITE}#${VIEW}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  const on = await page.evaluate(() => [...window.__godsEyeView.dataManager.getEnabledLayerIds()].sort());
  if (JSON.stringify(on) !== JSON.stringify(['tracks'])) throw new Error(`expected only tracks on, got ${on}`);
  await page.waitForNetworkIdle({ idleTime: 4000, timeout: 240000 }).catch(() => {});
  // nothing but the globe: every fixed overlay and the imagery credit go (the credit is written on the card instead)
  await page.evaluate(() => {
    const st = document.createElement('style');
    st.textContent = 'body > *:not(#cesiumContainer){display:none!important}.cesium-viewer-bottom,.cesium-widget-credits{display:none!important}';
    document.head.appendChild(st);
  });
  await page.waitForFunction(() => window.__godsEyeView.viewer.scene.globe.tilesLoaded, { timeout: 300000, polling: 500 });
  const globe = (await page.screenshot({ encoding: 'base64' })).toString();
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.close();

  const font = fs.readFileSync(path.join(ROOT, 'public', 'fonts', 'inter-latin.woff2')).toString('base64');
  const card = await browser.newPage();
  await card.setViewport({ width: 1200, height: 630 });
  await card.setContent(`<!doctype html><html><head><style>
@font-face{font-family:Inter;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:100 900}
*{margin:0;box-sizing:border-box}
body{width:1200px;height:630px;display:flex;font-family:Inter,sans-serif;background:${bg}}
.text{width:570px;height:630px;padding:64px 56px;background:#1f2d3a;color:#fff;display:flex;flex-direction:column;box-shadow:inset -6px 0 0 #4f9fd1}
h1{font-size:64px;font-weight:650;letter-spacing:-1px}
.tag{margin-top:10px;font-size:27px;line-height:1.25;color:#b9c6cf}
.legend{margin-top:52px;font-size:28px;font-weight:550}
.chips{margin-top:18px;display:flex;flex-wrap:wrap;gap:14px 26px;font-size:24px;color:#e4eaee}
.chip{display:flex;align-items:center;gap:10px}
.dot{width:20px;height:20px;border-radius:10px}
.foot{margin-top:auto;font-size:20px;color:#b9c6cf}
img{width:${GLOBE}px;height:${GLOBE}px}
</style></head><body>
<div class="text">
  <h1>wildeye</h1>
  <p class="tag">Live biodiversity data on a 3D globe</p>
  <p class="legend">Tracked animals, by group</p>
  <div class="chips">${groupChips}</div>
  <p class="foot">musharna.github.io/wildeye · imagery Esri</p>
</div>
<img src="data:image/png;base64,${globe}">
</body></html>`);
  await card.evaluate(() => document.fonts.ready.then(() => true));
  await card.screenshot({ path: OUT });
  console.log(JSON.stringify({ out: OUT, layers: on }));
} finally {
  await browser.close();
}
