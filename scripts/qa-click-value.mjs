#!/usr/bin/env node
/**
 * qa-click-value.mjs — a plain click on a value layer shows its value there (critic 2026-12-05: a click on sea surface
 * temperature gave coordinates and no temperature). Run: heavy-run node scripts/qa-click-value.mjs [--url …]
 * Per viewport (desktop click, phone tap), over the open Atlantic:
 * 1. positive control: no value layer on, a click opens no card;
 * 2. sea surface temperature on, a click opens "Map values here" with a temperature row, and that row's value is the
 *    layer's own readout at the clicked point (window.__godsEyeView.readoutAt).
 * 3. (desktop, review #211) bird radar and sea surface temperature on: a click inside radar KAKQ's drape opens the radar's
 *    popup, not "Map values here"; positive control, the same layers, a mid-Atlantic click outside every drape reads the values.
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
      if (!vp.hasTouch) {
        const flyTo = (lat, lon) => page.evaluate(({ lat, lon }) => new Promise((res) => {
          const v = window.__godsEyeView.viewer;
          v.camera.setView({ destination: v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: (lon * Math.PI) / 180, latitude: (lat * Math.PI) / 180, height: 1500000 }) });
          v.scene.requestRender(); requestAnimationFrame(() => requestAnimationFrame(res));
        }), { lat, lon });
        const center = await page.evaluate(() => { const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
        const hashBefore = await page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get('l'));
        await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('birds', true, { origin: 'user' }));
        // the share hash is written after a debounce: reload only once it carries birds
        await page.waitForFunction((before) => new URLSearchParams(location.hash.slice(1)).get('l') !== before, { timeout: 30000 }, hashBefore);
        // Reload with both on (the saved layer state restores them): birds then hooks its click before What lives here does,
        // the order in which the radar popup was replaced (review #211). Turned on after boot, the popup won by coming second.
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 180000 });
        await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
        await bootSettled(page);
        await page.waitForFunction(() => {
          const m = window.__godsEyeView.dataManager;
          return m.isEnabled('birds') && m.isEnabled('oisst') && m.layers.get('birds').module.getStats().count > 0;
        }, { timeout: 120000 }).catch(async (e) => {
          const m = await page.evaluate(() => { const d = window.__godsEyeView.dataManager; return { birds: d.isEnabled('birds'), oisst: d.isEnabled('oisst'), count: d.layers.get('birds').module.getStats().count, error: d.layers.get('birds').module.getStats().error }; });
          throw new Error(`after reload: ${JSON.stringify(m)} (${e.message})`);
        });
        // the animated particles are entities wherever they drift; off, the click is on the bare drape, the path under test
        await page.evaluate(() => { window.__godsEyeView.dataManager.layers.get('birds').module.setParams({ particles: false }); });
        const cardAfterClick = async () => {
          await page.evaluate(() => { document.getElementById('bio-card').hidden = true; });
          await page.mouse.click(center.x, center.y);
          await page.waitForFunction(() => !document.getElementById('bio-card').hidden, { timeout: 30000 }).catch(() => {});
          return card(page);
        };
        await flyTo(36.984, -77.0073); // radar KAKQ, inside its drape
        const onRadar = await cardAfterClick();
        report({ check: 'radar-drape-click-opens-radar', text: onRadar?.text.slice(0, 80) ?? null, ok: Boolean(onRadar && /Wakefield VA \(KAKQ\)/.test(onRadar.text) && !/Map values here|Ensemble contact/.test(onRadar.text)) });
        await flyTo(30, -45); // outside every radar's range
        const offRadar = await cardAfterClick();
        report({ check: 'radar-on-atlantic-click-reads-values', text: offRadar?.text.slice(0, 80) ?? null, ok: Boolean(offRadar && /Map values here/.test(offRadar.text) && /Sea surface temperature/.test(offRadar.text)) });
      }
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
