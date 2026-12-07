#!/usr/bin/env node
/**
 * qa-click-value.mjs — a plain click on a value layer shows its value there (critic 2026-12-05: a click on sea surface
 * temperature gave coordinates and no temperature). Run: heavy-run node scripts/qa-click-value.mjs [--url …]
 * Per viewport (desktop click, phone tap), over the open Atlantic:
 * 1. positive control: no value layer on, a click opens no card;
 * 2. sea surface temperature on, a click opens "Map values here" with a temperature row, and that row's value is the
 *    layer's own readout at the clicked point (window.__godsEyeView.readoutAt).
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const AT = { lat: 30, lon: -45 };
const VIEWPORTS = [
  { name: 'desktop-1280', width: 1280, height: 800 },
  { name: 'phone-390', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
];

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
const report = (row) => { if (!row.ok) failed++; console.log(JSON.stringify(row)); };

const card = (page) => page.evaluate(() => {
  const c = document.getElementById('bio-card');
  return c && !c.hidden ? { heading: c.querySelector('h2, h3, .bio-card-title')?.textContent?.trim() ?? null, text: c.textContent.replace(/\s+/g, ' ').trim() } : null;
});

try {
  for (const vp of VIEWPORTS) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport(vp);
    try {
      const url = new URL(SITE);
      url.hash = `v=2&lat=${AT.lat.toFixed(4)}&lon=${AT.lon.toFixed(4)}&alt=6000000&heading=360&pitch=-90&roll=0&map=esri-imagery`;
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
      await bootSettled(page);
      // the canvas center is the view's center, AT; on a phone the panels cover the top, so click the canvas's lower half
      const target = await page.evaluate(() => {
        const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.62) };
      });
      // Under swiftshader a frame blocks the page for seconds, so puppeteer's touchstart and touchend land 2.2–4.1 s apart
      // (measured 2026-12-06) and Cesium reads a touch held past touchHoldDelayMilliseconds (1.5 s) as a long press, with no
      // click. A real tap is ~0.1 s; the threshold is raised in this page only, so the check is of the tap, not of frame time.
      if (vp.hasTouch) {
        await page.evaluate(() => { window.__godsEyeView.viewer.screenSpaceEventHandler.constructor.touchHoldDelayMilliseconds = 60000; });
      }
      const click = () => (vp.hasTouch ? page.touchscreen.tap(target.x, target.y) : page.mouse.click(target.x, target.y));
      const spot = () => page.evaluate(({ x, y }) => {
        const v = window.__godsEyeView.viewer;
        const r = v.scene.canvas.getBoundingClientRect();
        const c = v.camera.pickEllipsoid({ x: x - r.left, y: y - r.top });
        if (!c) return null;
        const g = v.scene.globe.ellipsoid.cartesianToCartographic(c);
        return { lat: (g.latitude * 180) / Math.PI, lon: (g.longitude * 180) / Math.PI };
      }, target).catch(() => null);

      await click();
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      const before = await card(page);
      report({ check: `no-value-layer-no-card-${vp.name}`, card: before, ok: before === null });

      await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('oisst', true, { origin: 'user' }));
      await page.waitForFunction(() => window.__godsEyeView.drapeStack().some((e) => e.id === 'oisst' && e.onGlobe), { timeout: 120000 });
      await click();
      await page.waitForFunction(() => /Sea surface temperature: (?!reading)/.test(document.getElementById('bio-card')?.textContent || ''), { timeout: 60000 }).catch(() => {});
      const after = await card(page);
      const row = after?.text.match(/Sea surface temperature: ([^·]+?) · data of (\d{4}-\d{2}-\d{2})/);
      // the layer's own reading at the clicked point, by another route
      const where = (await spot()) ?? null;
      const truth = where && await page.evaluate(({ lat, lon }) => window.__godsEyeView.readoutAt(lat, lon), where);
      const sst = truth?.find?.((r) => r?.name === 'Sea surface temperature');
      const ok = Boolean(after && /Map values here/.test(after.text) && row && sst?.status === 'value' && row[1].trim() === sst.text);
      report({ check: `click-reads-sst-${vp.name}`, heading: after?.heading, row: row?.[0] ?? null, truth: sst ? `${sst.text} · ${sst.date}` : null, where, ok });
    } catch (e) {
      report({ check: `run-${vp.name}`, error: String(e?.message || e).slice(0, 200), ok: false });
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
