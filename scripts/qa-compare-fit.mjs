#!/usr/bin/env node
/**
 * qa-compare-fit.mjs — the open Compare panel fits the screen, phone to desktop (critic 2026-12-05: on a 390 px phone it
 * ran off both edges, the left picker read "y)" and ✕ was off-screen).
 * Run: heavy-run node scripts/qa-compare-fit.mjs [--url https://musharna.github.io/wildeye/]
 * One JSON line per viewport; exits 1 when any fails. Per viewport: land cover on, tap Compare; every part of the panel
 * lies inside the viewport, each picker is wide enough to read, each date is shown, ✕ is the element under its own
 * center, and tapping it ends compare (the panel works, not only fits). Each picker and date is the element under its own
 * center: at 1440 px with the Layers panel open, that panel hid the left picker and its date (critic 2026-12-05). Both
 * sides here are yearly land cover, so both dates read as a year (MODIS said "2024-01-01" beside Esri's "2025").
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const LAYER = 'gibs-landcover';
const MIN_PICKER = 90; // px: a few words of the layer's name
const VIEWPORTS = [
  { name: 'phone-390', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'phone-360', width: 360, height: 740, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'tablet-768', width: 768, height: 1024, isMobile: true, hasTouch: true },
  { name: 'desktop-1440', width: 1440, height: 900 },
  // 760 px: a 900 px screen less the browser's chrome, where the open panel comes down past the bar's top
  { name: 'desktop-1440x760-layers-open', width: 1440, height: 760, layersOpen: true },
];

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
try {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  for (const vp of VIEWPORTS.filter((v) => !only || v.name === only)) {
    const page = await browser.newPage();
    await page.setViewport(vp);
    try {
      await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
      await bootSettled(page);
      if (vp.layersOpen && await page.evaluate(() => document.getElementById('data-panel').classList.contains('collapsed'))) {
        await page.click('[data-collapse-target="data-panel"]');
        await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 15000 });
      }
      // the critic's panel reached the bottom of the screen with its groups open; at boot they are shut and it is short
      // one at a time, found again after each click: opening a group re-renders the list, detaching the heads found before it
      if (vp.layersOpen) await page.waitForFunction(() => document.querySelectorAll('#data-panel .layer-group-head').length > 0, { timeout: 30000 });
      if (vp.layersOpen) await page.evaluate(() => {
        for (let i = 0; i < 40; i++) {
          const head = document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]');
          if (!head) return;
          head.click();
        }
      });
      if (vp.layersOpen) await page.waitForFunction(() => !document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]'), { timeout: 15000 });
      await page.evaluate((id) => window.__godsEyeView.dataManager.setEnabled(id, true, { origin: 'user' }), LAYER);
      await page.waitForFunction(() => document.getElementById('compare-toggle')?.getAttribute('aria-disabled') === 'false', { timeout: 120000 });
      await page.evaluate(() => document.getElementById('compare-toggle').click());
      await page.waitForFunction(() => window.__godsEyeView.compare?.getState() && getComputedStyle(document.getElementById('compare-panel')).display === 'flex', { timeout: 120000 });
      // the dates fill in once each side has drawn
      await page.waitForFunction(() => [...document.querySelectorAll('#compare-panel [class$="-date"]')].every((d) => d.textContent && d.textContent !== 'no date'), { timeout: 60000 }).catch(() => {});
      // the case under test needs the open panel down past the bar's top; the panel's layout settles after the groups open
      if (vp.layersOpen) await page.waitForFunction(() => document.getElementById('data-panel').getBoundingClientRect().bottom > document.getElementById('compare-panel').getBoundingClientRect().top, { timeout: 30000 }).catch(() => {});
      const m = await page.evaluate(() => {
        // one basis for both edges: the layout viewport, less any scrollbar (review #208)
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;
        const rect = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width) }; };
        const panel = document.getElementById('compare-panel');
        const parts = [panel, ...panel.querySelectorAll('select, button, [class$="-date"]')];
        const out = parts.filter((e) => { const b = e.getBoundingClientRect(); return b.left < 0 || b.right > vw || b.top < 0 || b.bottom > vh; }).map((e) => e.className || e.id);
        const close = panel.querySelector('.cmp-close');
        const c = close.getBoundingClientRect();
        const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
        return {
          vw, panel: rect(panel), out,
          pickers: [...panel.querySelectorAll('select')].map((s) => rect(s).w),
          dates: [...panel.querySelectorAll('[class$="-date"]')].map((d) => ({ text: d.textContent, w: rect(d).w })),
          closeHit: hit === close || close.contains(hit),
          covered: [...panel.querySelectorAll('select, [class$="-date"]')].filter((e) => {
            // both ends and the middle: the open Layers panel hid only the left picker's first 45 px at 1440
            const b = e.getBoundingClientRect();
            return [b.left + 4, b.left + b.width / 2, b.right - 4].some((x) => {
              const h = document.elementFromPoint(x, b.top + b.height / 2);
              return !(h === e || e.contains(h));
            });
          }).map((e) => e.className || e.tagName),
          openGroups: document.querySelectorAll('#data-panel .layer-group-head[aria-expanded="true"]').length,
          stackLayout: document.getElementById('left-panel-stack')?.className ?? null,
          layersPanel: (() => { const d = document.getElementById('data-panel'); return d.classList.contains('collapsed') ? null : rect(d); })(),
        };
      });
      // a real tap (or click) at ✕: off-screen, puppeteer refuses it, which is the failure this check is for
      const tapError = await (vp.hasTouch ? page.tap('#compare-panel .cmp-close') : page.click('#compare-panel .cmp-close')).then(() => null, (e) => String(e?.message || e).slice(0, 120));
      const ended = !tapError && (await page.waitForFunction(() => !window.__godsEyeView.compare.getState(), { timeout: 10000 }).then(() => true, () => false));
      const ok = m.out.length === 0 && m.pickers.every((w) => w >= MIN_PICKER) && m.dates.every((d) => /^\d{4}$/.test(d.text) && d.w > 0)
        && m.covered.length === 0 && m.closeHit && ended
        // the case under test: the open panel comes down past the Compare bar's top
        && (!vp.layersOpen || (m.layersPanel !== null && m.layersPanel.b > m.panel.t));
      if (!ok) failed++;
      console.log(JSON.stringify({ check: `compare-panel-fits-${vp.name}`, ...m, tapError, ended, ok }));
    } catch (e) {
      failed++;
      console.log(JSON.stringify({ check: `compare-panel-fits-${vp.name}`, error: String(e?.message || e).slice(0, 200), ok: false }));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
