#!/usr/bin/env node
/**
 * qa-top-actions.mjs — real-browser check: the three top buttons say what they do.
 *   node scripts/qa-top-actions.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * A first visitor saw three bare round icons (critic 2026-12-05), one of them an emoji that headless Chrome drew as an empty box.
 *   - 1400x900, 1024x768, 768x1024 and 740x900, and since critic 2026-12-07 the phone widths 600x900, 390x844 and 360x740 (three bare
 *     icons there): each button shows its caption, on screen, under its own circle, clear of the other captions, the title
 *     block and the left panels (which start below the captions on a phone); each icon is an SVG with a drawn box.
 *     Each caption reads over any imagery: a fully opaque chip behind it (alpha 1, as the contrast math assumes) with text at contrast ≥ 4.5; neighboring
 *     caption texts are at least 1 em (10 px) apart, about 3.5 word spaces, and their chips do not touch (critic 2026-12-05:
 *     grey text over dark imagery; with one word space between them, "Share" ran into "Reset view").
 *   - 667x375 (a short landscape screen, whose columns start just under the buttons) and 340x700 (the spread group would reach the
 *     About button): the captions are hidden, and the buttons keep their accessible names (positive control).
 *   - Critic 2026-12-07: white circles vanished over ice, and the Clear icon (crossed-out layers) said nothing. Each circle's edge (its fill
 *     or its ring, the ring composited on the fill) is at contrast >= 3 against both white and black, its icon >= 4.5 on its fill; the
 *     Clear caption names what it clears ("Clear layers"). And over real ice: the camera looks down on Antarctica, and in a screenshot the
 *     Share circle's fill against the globe just above it is at contrast >= 3, where that globe is near white (luminance >= 0.7, the
 *     positive control that the measure was taken over ice).
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { writeFileSync } from 'node:fs';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null; // optional: saves the ice screenshot there
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };
const WANT = { 'clear-selected-layers': 'Clear layers', 'share-btn': 'Share', 'reset-globe-view': 'Reset view' };

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await bootSettled(page);
  for (const [w, h, captions] of [[1400, 900, true], [1024, 768, true], [768, 1024, true], [740, 900, true], [600, 900, true], [390, 844, true],
    [360, 740, true], [667, 375, false], [340, 700, false]]) {
    await page.setViewport({ width: w, height: h });
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    const m = await page.evaluate((WANT) => {
      const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
      const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
      const rgba = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0]; return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 }; };
      const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const contrast = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((a, b) => b - a); return (hi + 0.05) / (lo + 0.05); };
      const others = [...document.querySelectorAll('#title-bar, #left-panel-stack > *')].filter((e) => e.getBoundingClientRect().width > 0).map(box);
      const rows = Object.entries(WANT).map(([id, text]) => {
        const btn = document.getElementById(id);
        const label = btn?.querySelector('.action-label');
        const icon = btn?.querySelector('svg.action-icon');
        const lb = label ? box(label) : null;
        const bb = btn ? box(btn) : null;
        return {
          id, name: btn?.getAttribute('aria-label') || '', iconDrawn: Boolean(icon && box(icon).w > 0), emoji: /\p{Extended_Pictographic}/u.test(btn?.textContent || ''),
          text: label?.textContent || null, shown: Boolean(lb && lb.w > 0 && getComputedStyle(label).display !== 'none'),
          onScreen: Boolean(lb && lb.l >= 0 && lb.r <= innerWidth && lb.t >= 0 && lb.b <= innerHeight),
          under: Boolean(lb && bb && lb.t >= bb.b - 1 && Math.abs((lb.l + lb.r) / 2 - (bb.l + bb.r) / 2) <= 1),
          clear: Boolean(lb && !others.some((o) => hit(lb, o))), box: lb,
          ink: label ? (() => { const r = document.createRange(); r.selectNodeContents(label); const t = r.getBoundingClientRect(); return { l: t.left, r: t.right }; })() : null,
          chip: label ? (() => { const cs = getComputedStyle(label); const bg = rgba(cs.backgroundColor); return { bgAlpha: bg.a, contrast: +contrast(rgba(cs.color), bg).toFixed(2) }; })() : null,
          // the circle's edge over any globe: its fill or its ring (composited on the fill), whichever stands out more, against white and black
          edge: btn ? (() => {
            const cs = getComputedStyle(btn);
            const fill = rgba(cs.backgroundColor);
            const ring = rgba(cs.borderTopColor);
            const over = (c, under) => ({ r: c.r * c.a + under.r * (1 - c.a), g: c.g * c.a + under.g * (1 - c.a), b: c.b * c.a + under.b * (1 - c.a) });
            const shown = { fill: fill.a === 1 ? fill : null, ring: parseFloat(cs.borderTopWidth) > 0 ? over(ring, fill) : null };
            const vs = (bg) => +Math.max(...Object.values(shown).filter(Boolean).map((c) => contrast(c, bg))).toFixed(2);
            return { white: vs({ r: 255, g: 255, b: 255 }), black: vs({ r: 0, g: 0, b: 0 }), icon: +contrast(rgba(cs.color), fill).toFixed(2), fillOpaque: fill.a === 1 };
          })() : null,
        };
      });
      const shownBoxes = rows.filter((r) => r.shown).map((r) => r.box);
      const chipsApart = shownBoxes.every((a, i) => shownBoxes.every((b, j) => i === j || !hit(a, b)));
      const texts = rows.filter((r) => r.shown).map((r) => r.ink).sort((a, b) => a.l - b.l);
      const gaps = texts.slice(1).map((t, i) => t.l - texts[i].r); // compared unrounded; rounded only in the report
      return { rows, apart: chipsApart && gaps.every((g) => g >= 10), gaps: gaps.map((g) => +g.toFixed(1)) };
    }, WANT);
    const named = m.rows.every((r) => r.name.length > 0 && r.iconDrawn && !r.emoji)
      && m.rows.every((r) => r.edge.fillOpaque && r.edge.white >= 3 && r.edge.black >= 3 && r.edge.icon >= 4.5);
    const ok = captions
      ? named && m.apart && m.rows.every((r) => r.shown && r.text === WANT[r.id] && r.onScreen && r.under && r.clear && r.chip.bgAlpha === 1 && r.chip.contrast >= 4.5)
      : named && m.rows.every((r) => !r.shown);
    report(`${w}x${h}: ${captions ? 'captions shown under their buttons, clear of the rest' : 'captions hidden, names kept'}`, ok,
      { rows: m.rows.map(({ box, ink, ...r }) => r), apart: m.apart, gaps: m.gaps });
  }

  // Over real ice: straight down on East Antarctica, the top of the screen is ice sheet; built with the viewer's own ellipsoid
  await page.setViewport({ width: 1400, height: 900 });
  await page.evaluate(() => {
    const v = window.__godsEyeView.viewer;
    const destination = v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: 40 * Math.PI / 180, latitude: -80 * Math.PI / 180, height: 1.2e6 });
    v.camera.setView({ destination, orientation: { heading: 0, pitch: -Math.PI / 2, roll: 0 } });
  });
  // tiles loaded and held for 60 frames: the flag is true between batches while tiles still decode (LESSONS 2026-12-07)
  await page.waitForFunction(() => new Promise((res) => {
    const g = window.__godsEyeView.viewer.scene.globe;
    let n = 0;
    const tick = () => { if (!g.tilesLoaded) return res(false); if (++n >= 60) return res(true); requestAnimationFrame(tick); };
    tick();
  }), { timeout: 180000, polling: 500 });
  const png = await page.screenshot({ encoding: 'base64' });
  if (SHOTS) writeFileSync(`${SHOTS}/top-actions-ice.png`, Buffer.from(png, 'base64'));
  const ice = await page.evaluate(async (png) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    const scale = bitmap.width / innerWidth;
    // mean color of a 5x5 box around a CSS-pixel point
    const at = (x, y) => {
      const d = ctx.getImageData(Math.round(x * scale) - 2, Math.round(y * scale) - 2, 5, 5).data;
      const sum = [0, 0, 0];
      for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k];
      return { r: sum[0] / 25, g: sum[1] / 25, b: sum[2] / 25 };
    };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const contrast = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((a, b) => b - a); return (hi + 0.05) / (lo + 0.05); };
    const b = document.getElementById('share-btn').getBoundingClientRect();
    const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    const fill = at(cx - 12, cy); // inside the circle, left of the 18 px icon
    const globe = at(cx, b.top - 12); // the globe just above the circle, past its shadow
    return { fill, globe, globeLum: +lum(globe).toFixed(3), contrast: +contrast(fill, globe).toFixed(2) };
  }, png);
  report('over Antarctic ice: the Share circle stands out from the white globe around it', ice.globeLum >= 0.7 && ice.contrast >= 3, ice);
} finally {
  await browser.close();
}
process.exit(results.length === 10 && results.every((r) => r.ok) ? 0 : 1);
