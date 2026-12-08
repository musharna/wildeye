#!/usr/bin/env node
/**
 * qa-loading-fade-click.mjs — a panel button seen through the fading loading screen works on the first click.
 * Run: heavy-run node scripts/qa-loading-fade-click.mjs [--url https://musharna.github.io/wildeye/]
 * One JSON line per case (desktop and phone, a fresh visit and a share link); exits 1 when any fails.
 *
 * Critic 2026-12-07 (S2 item 4): one "+ Layers" click at 1.6 s did nothing, and it took 5-6 clicks to open the panel. That
 * click went under the splash while it was still opaque: the button's name is set about 1 s in, but the splash starts to
 * fade only once the share restore has settled and 1 s has passed (src/main.js), 2-25 s in on swiftshader, and puppeteer's
 * `visible` does not test what covers an element. A click is fair once the splash starts to fade, the first moment the
 * button shows through it. Per case: a fresh browser context (a stored open panel would turn the click into a close), CSS
 * animations at 1/50 speed so the 0.8 s fade outlasts swiftshader's long frames (a phone tap once waited 8 s); wait for
 * the splash's opacity to drop below 1, then click the button's center once. The click must be handled while the splash
 * is still partly opaque (else the case did not test the fade), must land on the button, and the panel must open and
 * still be open once boot settles. Control, in the same page: once boot has settled and the panel is closed, one click
 * opens it (so a failing early click is told from a page whose button never works).
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const SHARE = '#v=2&lat=-5&lon=-60&alt=12000000&heading=360&pitch=-90&roll=0&map=esri-imagery';
const FADE_RATE = 0.02; // CSS animation speed while the click is made: the fade lasts 40 s
const BUTTON = '[data-collapse-target="data-panel"]';
const TARGET = 'collapse:data-panel'; // what the click listener records for that button
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
];
const isOpen = () => !document.getElementById('data-panel').classList.contains('collapsed');

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
try {
  for (const vp of VIEWPORTS) for (const [boot, hash] of [['fresh', ''], ['share', SHARE]]) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport(vp);
    const out = { check: `${vp.name}-${boot}` };
    try {
      await page.evaluateOnNewDocument(() => {
        window.__qaClicks = [];
        document.addEventListener('click', (e) => {
          const splash = document.getElementById('loading-screen');
          // a collapse button is named by the panel it toggles: Layers and Species share the class and have no id
          const button = e.target.closest?.('[data-collapse-target]');
          const target = button ? `collapse:${button.dataset.collapseTarget}` : e.target.id || String(e.target.className);
          window.__qaClicks.push({ target, splashOpacity: Number(getComputedStyle(splash).opacity) });
        }, true);
      });
      const cdp = await page.createCDPSession();
      await cdp.send('Animation.enable');
      await cdp.send('Animation.setPlaybackRate', { playbackRate: FADE_RATE });
      await page.goto(SITE + hash, { waitUntil: 'domcontentloaded', timeout: 180000 });
      // the first state in which the button shows through the splash: the fade has started and the splash is no longer opaque
      await page.waitForFunction(() => {
        const splash = document.getElementById('loading-screen');
        return splash?.classList.contains('hidden') && Number(getComputedStyle(splash).opacity) < 1;
      }, { polling: 'raf', timeout: 180000 });
      const start = await page.evaluate((sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return {
          x: r.x + r.width / 2,
          y: r.y + r.height / 2,
          label: document.querySelector(sel).getAttribute('aria-label'),
          open: !document.getElementById('data-panel').classList.contains('collapsed'),
        };
      }, BUTTON);
      if (vp.hasTouch) await page.touchscreen.tap(start.x, start.y);
      else await page.mouse.click(start.x, start.y);
      const opened = await page.waitForFunction(isOpen, { timeout: 30000 }).then(() => true, () => false);
      const [click] = await page.evaluate(() => window.__qaClicks);
      await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
      await bootSettled(page);
      const settledOpen = await page.evaluate(isOpen);
      const clicks = await page.evaluate(() => window.__qaClicks.length);
      // control: once boot has settled, with the panel closed (whatever the early click did), one click opens it
      // (a control that throws is recorded, so the early click's own failure still names the reason)
      let closed = false;
      let reopened = false;
      let controlError;
      try {
        if (settledOpen) await page.click(BUTTON);
        closed = await page.waitForFunction(() => document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 10000 }).then(() => true, () => false);
        await page.click(BUTTON);
        reopened = await page.waitForFunction(isOpen, { timeout: 10000 }).then(() => true, () => false);
      } catch (error) {
        controlError = error.message.slice(0, 200);
      }
      Object.assign(out, {
        labelAtFade: start.label,
        openBefore: start.open,
        click,
        clicksDuringBoot: clicks,
        opened,
        settledOpen,
        control: { closed, reopened, ...(controlError && { error: controlError }) },
      });
      const midFade = click && click.splashOpacity > 0 && click.splashOpacity < 1;
      out.ok = !start.open && clicks === 1 && midFade && click.target === TARGET && opened && settledOpen && closed && reopened;
      // the first failing condition, in the order the case runs; every condition in ok above has its line
      if (!out.ok) {
        out.why = [
          [start.open, 'panel open before the click (stored state?)'],
          [clicks !== 1, `${clicks} clicks during boot, not the one made`],
          [!midFade, `click not handled mid-fade (splash opacity ${click?.splashOpacity})`],
          [click?.target !== TARGET, `click landed on ${click?.target}`],
          [!opened, 'panel did not open from the click'],
          [!settledOpen, 'panel re-collapsed before boot settled'],
          [!closed || !reopened, 'control failed after boot'],
        ].find(([failing]) => failing)[1];
      }
    } catch (error) {
      out.ok = false;
      out.why = error.message.slice(0, 300);
    }
    if (!out.ok) failed++;
    console.log(JSON.stringify(out));
    await ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
