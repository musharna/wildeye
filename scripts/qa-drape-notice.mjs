#!/usr/bin/env node
/**
 * qa-drape-notice.mjs — turning on a second map layer says what it turned off (critic 2026-12-05: three clicks left
 * one layer on, silently). Run: heavy-run node scripts/qa-drape-notice.mjs [--url https://musharna.github.io/wildeye/]
 * Per viewport, with real clicks in the Layers panel: land cover on (positive control: no notice, it turned nothing
 * off), then sea surface temperature on; land cover is off, and a notice naming it is in view and not covered.
 * One JSON line per viewport; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const FIRST = 'gibs-landcover';
const SECOND = 'oisst';
const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'phone-390', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
];

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});

// The row's own switch, clicked where a visitor would: its group opened, scrolled into view.
async function switchOn(page, id) {
  await page.evaluate((layerId) => {
    const row = document.querySelector(`#data-panel [data-layer-id="${layerId}"]`);
    const head = row.closest('.layer-group')?.querySelector('.layer-group-head');
    if (head?.getAttribute('aria-expanded') === 'false') head.click();
  }, id);
  const sel = `#data-panel [data-layer-id="${id}"] .data-toggle-btn`;
  await page.waitForFunction((s) => document.querySelector(s)?.offsetParent, { timeout: 15000 }, sel);
  await page.$eval(sel, (b) => b.scrollIntoView({ block: 'center' }));
  await page.click(sel);
  await page.waitForFunction((layerId) => window.__godsEyeView.dataManager.isEnabled(layerId), { timeout: 60000 }, id);
}

const noticeState = (page) => page.evaluate(() => {
  const n = document.querySelector('#data-panel .layers-notice');
  if (!n || n.hidden) return { shown: false };
  const b = n.getBoundingClientRect();
  const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
  return {
    shown: true,
    text: n.textContent,
    inView: b.top >= 0 && b.left >= 0 && b.bottom <= innerHeight && b.right <= document.documentElement.clientWidth && b.height > 0,
    uncovered: n === hit || n.contains(hit),
  };
});

let failed = 0;
try {
  for (const vp of VIEWPORTS) {
    // a fresh context: the saved layer state of the viewport before would be restored, a drape already on
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.setViewport(vp);
    try {
      await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
      await bootSettled(page);
      if (await page.evaluate(() => document.getElementById('data-panel').classList.contains('collapsed'))) {
        await page.click('[data-collapse-target="data-panel"]');
      }
      await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 15000 });
      const firstName = await page.evaluate((id) => window.__godsEyeView.dataManager.layers.get(id).module.name, FIRST);
      await switchOn(page, FIRST);
      const before = await noticeState(page);
      await switchOn(page, SECOND);
      await page.waitForFunction(() => !document.querySelector('#data-panel .layers-notice')?.hidden, { timeout: 15000 }).catch(() => {});
      await page.$eval('#data-panel .layers-notice', (n) => n.scrollIntoView({ block: 'nearest' })).catch(() => {});
      const after = await noticeState(page);
      const firstOn = await page.evaluate((id) => window.__godsEyeView.dataManager.isEnabled(id), FIRST);
      const ok = !before.shown && !firstOn && after.shown && after.text?.startsWith(`${firstName} is off now`) && after.inView && after.uncovered;
      if (!ok) failed++;
      console.log(JSON.stringify({ check: `drape-notice-${vp.name}`, before, after, firstOn, firstName, ok }));
    } catch (e) {
      failed++;
      console.log(JSON.stringify({ check: `drape-notice-${vp.name}`, error: String(e?.message || e).slice(0, 200), ok: false }));
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
