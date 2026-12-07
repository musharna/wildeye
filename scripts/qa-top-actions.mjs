#!/usr/bin/env node
/**
 * qa-top-actions.mjs — real-browser check: the three top buttons say what they do.
 *   node scripts/qa-top-actions.mjs [--url https://musharna.github.io/wildeye/]
 * A first visitor saw three bare round icons (critic 2026-12-05), one of them an emoji that headless Chrome drew as an empty box.
 *   - 1400x900, 1024x768 and 768x1024 (the narrowest with captions, after the wider spacing): each button shows its caption, on screen, under its own circle, clear of the other captions, the title
 *     block and the left panels; each icon is an SVG with a drawn box.
 *     Each caption reads over any imagery: a fully opaque chip behind it (alpha 1, as the contrast math assumes) with text at contrast ≥ 4.5; neighboring
 *     caption texts are at least 1 em (10 px) apart, about 3.5 word spaces, and their chips do not touch (critic 2026-12-05:
 *     grey text over dark imagery; with one word space between them, "Share" ran into "Reset view").
 *   - 600x900, 390x844 and 667x375: the captions are hidden (at 720 px and below the panels are pinned just under the buttons; review
 *     #202), and the buttons keep their accessible names (positive control).
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };
const WANT = { 'clear-selected-layers': 'Clear', 'share-btn': 'Share', 'reset-globe-view': 'Reset view' };

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await bootSettled(page);
  for (const [w, h, captions] of [[1400, 900, true], [1024, 768, true], [768, 1024, true], [600, 900, false], [390, 844, false], [667, 375, false]]) {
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
        };
      });
      const shownBoxes = rows.filter((r) => r.shown).map((r) => r.box);
      const chipsApart = shownBoxes.every((a, i) => shownBoxes.every((b, j) => i === j || !hit(a, b)));
      const texts = rows.filter((r) => r.shown).map((r) => r.ink).sort((a, b) => a.l - b.l);
      const gaps = texts.slice(1).map((t, i) => t.l - texts[i].r); // compared unrounded; rounded only in the report
      return { rows, apart: chipsApart && gaps.every((g) => g >= 10), gaps: gaps.map((g) => +g.toFixed(1)) };
    }, WANT);
    const named = m.rows.every((r) => r.name.length > 0 && r.iconDrawn && !r.emoji);
    const ok = captions
      ? named && m.apart && m.rows.every((r) => r.shown && r.text === WANT[r.id] && r.onScreen && r.under && r.clear && r.chip.bgAlpha === 1 && r.chip.contrast >= 4.5)
      : named && m.rows.every((r) => !r.shown);
    report(`${w}x${h}: ${captions ? 'captions shown under their buttons, clear of the rest' : 'captions hidden, names kept'}`, ok,
      { rows: m.rows.map(({ box, ink, ...r }) => r), apart: m.apart, gaps: m.gaps });
  }
} finally {
  await browser.close();
}
process.exit(results.length === 6 && results.every((r) => r.ok) ? 0 : 1);
