#!/usr/bin/env node
/**
 * qa-top-actions.mjs — real-browser check: the three top buttons say what they do.
 *   node scripts/qa-top-actions.mjs [--url https://musharna.github.io/wildeye/]
 * A first visitor saw three bare round icons (critic 2026-12-05), one of them an emoji that headless Chrome drew as an empty box.
 *   - 1400x900 and 1024x768: each button shows its caption, on screen, under its own circle, clear of the other captions, the title
 *     block and the left panels; each icon is an SVG with a drawn box.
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
  for (const [w, h, captions] of [[1400, 900, true], [1024, 768, true], [600, 900, false], [390, 844, false], [667, 375, false]]) {
    await page.setViewport({ width: w, height: h });
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    const m = await page.evaluate((WANT) => {
      const box = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
      const hit = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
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
        };
      });
      const shownBoxes = rows.filter((r) => r.shown).map((r) => r.box);
      const apart = shownBoxes.every((a, i) => shownBoxes.every((b, j) => i === j || !hit(a, b)));
      return { rows, apart };
    }, WANT);
    const named = m.rows.every((r) => r.name.length > 0 && r.iconDrawn && !r.emoji);
    const ok = captions
      ? named && m.apart && m.rows.every((r) => r.shown && r.text === WANT[r.id] && r.onScreen && r.under && r.clear)
      : named && m.rows.every((r) => !r.shown);
    report(`${w}x${h}: ${captions ? 'captions shown under their buttons, clear of the rest' : 'captions hidden, names kept'}`, ok,
      { rows: m.rows.map(({ box, ...r }) => r), apart: m.apart });
  }
} finally {
  await browser.close();
}
process.exit(results.length === 5 && results.every((r) => r.ok) ? 0 : 1);
