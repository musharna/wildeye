#!/usr/bin/env node
/**
 * qa-fires-faded-tint.mjs — at a past time, active fires' faded cells (no fire in that 6 h, fire in the file's window) show as a soft tint
 * over the regions where they crowd, with no ring (critic 2026-12-08: the 1 px black ring around a 0.12 fill drew a smudge of hollow rings
 * over NE Brazil; its fix, 4 px at alpha 0.15 with no outline, PR 240, read as "no fires" there).
 * Run: heavy-run node scripts/qa-fires-faded-tint.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>] [--try 0.15:4,0.3:5]
 * Desktop 1280x800, Esri imagery, straight down over NE Brazil and over Central Africa. Fires on, one real click back on the time bar (more
 * until the faded cells change, as qa-time-redraws). The frame is captured with the fires drawn and again with the layer's data source
 * hidden, the scene asked to render and its frame number seen to advance each time. Measured on the drawn pixels, per faded cell on the
 * visible side of the globe (its drawn radius r from pixelSize and scaleByDistance at the camera's distance):
 *   tint — the median over the cells of the mean RGB distance (0-441) between the two frames in the dot's middle (within r/2, at least the
 *          1 px around its centre): at least MIN_TINT.
 *   ring — over cells with no other cell within 2r + 4 px, the median of how much darker (luma, Rec. 601) the dot's rim (r - 0.75 to
 *          r + 0.5 px out) is drawn than both its own middle and the ground under the rim: at most MAX_RING. A dot that blends from its fill
 *          to the ground has a rim between the two; Cesium mixing an outline color of black into the edge draws it darker than both.
 * Positive control in the same check: burning cells, drawn as built (0.9 alpha with their ring), clear MIN_TINT by the same measure, and the
 * region has at least MIN_CELLS faded cells on screen. `--try alpha:size[:outline[:color]],...` also measures other faded styles, set on the
 * faded entities in the page, and reports them unjudged (how the shipped value was chosen). outline: a number draws a 1 px black outline of
 * that alpha (0.12:3:0.1 is the style before PR 240), "transparent" no width and the TRANSPARENT outline color (PR 240's), "fill" no width
 * and the fill as the outline color; color: a CSS fill.
 * One JSON line per region; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { mkdirSync, writeFileSync } from 'node:fs';
import { decodePng } from '../src/data/pngDecode.js';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const SHOTS = arg('--shots', null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const TRIES = arg('--try', '').split(',').filter(Boolean).map((s) => s.split(':').map((v) => (Number.isFinite(Number(v)) ? Number(v) : v)));
const REGIONS = [['ne-brazil', -8, -42], ['central-africa', -4, 22]];
// how much a faded dot's middle must change the ground under it: PR 240's 0.15 at 4 px changed it by 11 over NE Brazil and Central Africa
// (2026-12-08), which the critic read as no fires; the ringed style before it, 13; burning cells, about 130
const MIN_TINT = 20;
// how much darker than both its middle and the ground a faded dot's rim may be drawn (luma). Medians seen 2026-12-08 (NE Brazil / Central
// Africa): the shipped edge = fill -2.8 / -6.2; the same dot with a TRANSPARENT outline color 1.4 / -4.7; the ringed style 4.4 / 4.6
const MAX_RING = 0;
const MIN_CELLS = 50;

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed += 1; console.log(JSON.stringify(row)); };

const firesSource = () => {
  const v = window.__godsEyeView.viewer;
  return [...Array(v.dataSources.length).keys()].map((i) => v.dataSources.get(i)).find((d) => d.entities.values.some((e) => String(e.id).startsWith('fires:')));
};

// render with the fires shown or hidden: ask for a frame and wait for the frame number to pass it with the globe's tiles loaded
async function frame(page, show) {
  await page.evaluate((src, show) => new Promise((res) => {
    const ds = new Function(`return (${src})()`)();
    ds.show = show;
    const scene = window.__godsEyeView.viewer.scene;
    const from = scene.frameState.frameNumber;
    let still = 0;
    const tick = () => {
      scene.requestRender();
      still = scene.frameState.frameNumber > from && scene.globe.tilesLoaded ? still + 1 : 0;
      if (still >= 10) res(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }), firesSource.toString(), show);
  return decodePng(new Uint8Array(await page.screenshot({ type: 'png' })));
}

// cells on the visible side of the globe, in window pixels, with their drawn size and whether they are faded
const cells = (page) => page.evaluate((src) => {
  const v = window.__godsEyeView.viewer;
  const ds = new Function(`return (${src})()`)();
  const now = v.clock.currentTime;
  const cam = v.camera.positionWC;
  const out = [];
  for (const e of ds.entities.values) {
    const p = e.position.getValue(now);
    // the horizon test on the sphere: the camera is above the cell's tangent plane
    if ((cam.x - p.x) * p.x + (cam.y - p.y) * p.y + (cam.z - p.z) * p.z <= 0) continue;
    const at = v.scene.cartesianToCanvasCoordinates(p);
    if (!at || at.x < 10 || at.y < 10 || at.x > v.scene.canvas.clientWidth - 10 || at.y > v.scene.canvas.clientHeight - 10) continue;
    // under a panel or the time bar both frames are the same: not a cell the eye sees
    if (document.elementFromPoint(at.x, at.y) !== v.scene.canvas) continue;
    const c = e.point.color.getValue(now);
    // the drawn radius: pixelSize times scaleByDistance at the camera's distance (Cesium interpolates linearly and clamps)
    const s = e.point.scaleByDistance?.getValue(now);
    const dist = Math.hypot(cam.x - p.x, cam.y - p.y, cam.z - p.z);
    const t = s ? Math.min(1, Math.max(0, (dist - s.near) / (s.far - s.near))) : 0;
    const scale = s ? s.nearValue + (s.farValue - s.nearValue) * t : 1;
    out.push({ x: at.x, y: at.y, r: (e.point.pixelSize.getValue(now) * scale) / 2, faded: c.alpha < 0.5 });
  }
  return out;
}, firesSource.toString());

const px = (img, x, y) => { const i = (Math.round(y) * img.width + Math.round(x)) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const luma = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
// the mean over the pixels between r0 and r1 px from (x, y) of f(drawn with fires, drawn without)
const over = (on, off, c, r0, r1, f) => {
  let sum = 0, n = 0;
  const reach = Math.ceil(r1);
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    const d = Math.hypot(dx + Math.round(c.x) - c.x, dy + Math.round(c.y) - c.y);
    if (d < r0 || d > r1) continue;
    sum += f(px(on, c.x + dx, c.y + dy), px(off, c.x + dx, c.y + dy)); n += 1;
  }
  return n ? sum / n : null;
};
const rgbDiff = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const median = (xs) => { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
function measure(on, off, list) {
  const faded = list.filter((c) => c.faded);
  const burning = list.filter((c) => !c.faded);
  // the dot's middle: within half its drawn radius, at least the 1 px around its centre
  const middle = (c, f) => over(on, off, c, 0, Math.max(1, c.r / 2), f);
  const isolated = faded.filter((c) => !list.some((o) => o !== c && Math.hypot(o.x - c.x, o.y - c.y) < 2 * c.r + 4));
  const r1 = (x) => (x === null ? null : Math.round(x * 10) / 10);
  return {
    faded: faded.length, burning: burning.length, isolated: isolated.length, radius: r1(median(faded.map((c) => c.r))),
    tint: r1(median(faded.map((c) => middle(c, rgbDiff)))), burningTint: r1(median(burning.map((c) => middle(c, rgbDiff)))),
    ring: r1(median(isolated.map((c) => {
      const rim = (f) => over(on, off, c, c.r - 0.75, c.r + 0.5, f);
      return Math.min(middle(c, (a) => luma(a)), rim((a, b) => luma(b))) - rim((a) => luma(a));
    }))),
  };
}

// a faded style to try (header: --try), set on the faded entities; outline 0 leaves the outline as built
async function setFaded(page, [alpha, size, outline = 0, color = null]) {
  await page.evaluate((src, alpha, size, outline, color) => {
    const v = window.__godsEyeView.viewer;
    const ds = new Function(`return (${src})()`)();
    const now = v.clock.currentTime;
    for (const e of ds.entities.values) {
      const c = e.point.color.getValue(now);
      if (c.alpha >= 0.5) continue;
      const C = c.constructor; // Cesium.Color
      const fill = (color ? C.fromCssColorString(color) : c.clone()).withAlpha(alpha);
      e.point.color = fill;
      e.point.pixelSize = size;
      if (outline === 'fill') { e.point.outlineWidth = 0; e.point.outlineColor = fill; }
      else if (outline === 'transparent') { e.point.outlineWidth = 0; e.point.outlineColor = C.TRANSPARENT; }
      else if (outline) { e.point.outlineWidth = 1; e.point.outlineColor = C.BLACK.withAlpha(outline); }
    }
  }, firesSource.toString(), alpha, size, outline, color);
}

try {
  for (const [name, lat, lon] of REGIONS) {
    const page = await browser.newPage();
    try {
      await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
      const url = new URL(SITE);
      url.hash = `v=2&lat=${lat}&lon=${lon}&alt=7000000&heading=360&pitch=-90&roll=0&map=esri-imagery`;
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
      await bootSettled(page);
      await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('fires', true, { origin: 'user' }));
      await page.waitForFunction(() => document.getElementById('observed-time')?.style.display === 'flex', { timeout: 120000 });
      await page.waitForFunction((src) => Boolean(new Function(`return (${src})()`)()), { timeout: 120000 }, firesSource.toString());
      const fadedCount = () => page.evaluate((src) => { const ds = new Function(`return (${src})()`)(); const now = window.__godsEyeView.viewer.clock.currentTime; return ds.entities.values.filter((e) => e.point.color.getValue(now).alpha < 0.5).length; }, firesSource.toString());
      const atLive = await fadedCount();
      await page.click('#observed-time .ot-back');
      await page.waitForFunction(() => /showing|newest is|none before/.test(document.querySelector('[data-layer-id="fires"] .data-toggle-meta')?.textContent || ''), { timeout: 30000 });
      for (let k = 0; k < 6 && await fadedCount() === atLive; k++) await page.click('#observed-time .ot-back');
      const label = await page.$eval('#observed-time .ot-label', (e) => e.textContent);
      const list = await cells(page);
      const on = await frame(page, true);
      if (SHOTS) writeFileSync(`${SHOTS}/fires-faded-${name}.png`, Buffer.from(await page.screenshot({ type: 'png' })));
      const off = await frame(page, false);
      const m = measure(on, off, list);
      const ok = m.faded >= MIN_CELLS && m.burningTint >= MIN_TINT && m.tint >= MIN_TINT && m.ring !== null && m.ring <= MAX_RING;
      const tried = [];
      for (const style of TRIES) {
        const [alpha, size, outline = 0, color = null] = style;
        await setFaded(page, style);
        const tOn = await frame(page, true);
        if (SHOTS) writeFileSync(`${SHOTS}/fires-faded-${name}-${style.join('_').replace(/[^\w.]/g, '')}.png`, Buffer.from(await page.screenshot({ type: 'png' })));
        const tOff = await frame(page, false);
        tried.push({ alpha, size, outline, color, ...measure(tOn, tOff, (await cells(page))) });
      }
      report({ check: `${name}: faded fire cells at a past time show as a tint with no ring`, label, ...m, minTint: MIN_TINT, maxRing: MAX_RING, ...(tried.length ? { tried } : {}), ok });
    } catch (e) {
      report({ check: `${name}: run`, error: String(e?.stack || e).slice(0, 400), ok: false });
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
