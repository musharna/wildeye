#!/usr/bin/env node
/**
 * qa-card-reveals-spot.mjs — on a phone the card about a tapped spot leaves the spot in view, and the prompt speaks to a
 * touch screen (critic 2026-12-05: the What lives here card covered the tapped spot; the prompt said "Click" and "Esc").
 * Run: heavy-run node scripts/qa-card-reveals-spot.mjs [--url https://musharna.github.io/wildeye/]
 * 1. phone 390, three fresh pages: sea surface temperature on, a tap at 69% height, inside where the card lands (517-639 px); once the camera rests, the spot the card
 *    names is on screen and not under the card (the globe panned).
 * 2. phone 390: arming What lives here says to tap and that × cancels.
 * 3. desktop 1280 (positive control): a click the card does not cover leaves the camera where it was.
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const HASH = 'v=2&lat=30.0000&lon=-45.0000&alt=6000000&heading=360&pitch=-90&roll=0&map=esri-imagery';
const PHONE = { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
const report = (row) => { if (!row.ok) failed++; console.log(JSON.stringify(row)); };

async function open(viewport) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  const url = new URL(SITE);
  url.hash = HASH;
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  // swiftshader stretches a puppeteer tap past Cesium's 1.5 s long-press threshold (qa-click-value.mjs; LESSONS 2026-12-06)
  await page.evaluate(() => { window.__godsEyeView.viewer.screenSpaceEventHandler.constructor.touchHoldDelayMilliseconds = 60000; });
  return { ctx, page };
}
const sstOn = async (page) => {
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('oisst', true, { origin: 'user' }));
  await page.waitForFunction(() => window.__godsEyeView.drapeStack().some((e) => e.id === 'oisst' && e.onGlobe), { timeout: 120000 });
};
// The spot the card's status line names ("12.72° N, 45.00° W"), where it is on screen now, and whether the card covers it.
const spotState = (page) => page.evaluate(() => {
  const card = document.getElementById('bio-card');
  const m = card?.querySelector('.bio-card-status')?.textContent.match(/^(\d+\.\d+)°\s([NS]), (\d+\.\d+)°\s([EW])$/)  /* formatLatLon puts a no-break space after the degree sign */;
  if (!m || card.hidden) return null;
  const lat = (m[2] === 'S' ? -1 : 1) * Number(m[1]);
  const lon = (m[4] === 'W' ? -1 : 1) * Number(m[3]);
  const v = window.__godsEyeView.viewer;
  const world = v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: (lon * Math.PI) / 180, latitude: (lat * Math.PI) / 180, height: 0 });
  const at = v.scene.cartesianToCanvasCoordinates(world);
  if (!at) return { lat, lon, onScreen: false };
  const box = v.scene.canvas.getBoundingClientRect();
  const x = box.left + at.x, y = box.top + at.y;
  const hit = document.elementFromPoint(x, y);
  return { lat, lon, x: Math.round(x), y: Math.round(y), onScreen: x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight, underCard: Boolean(hit && card.contains(hit)) };
});
// The camera has come to rest: the same position over 40 frames. A reveal waits for the card to hold still (whenAtRest, at most
// 30 frames) and then flies 0.6 s, so a still run shorter than that cap could end before the pan began (review #219).
const settled = (page) => page.evaluate(() => new Promise((res) => {
  const cam = window.__godsEyeView.viewer.camera;
  let last = null, still = 0, n = 0;
  const tick = () => {
    const c = cam.positionCartographic, now = `${c.longitude.toFixed(9)},${c.latitude.toFixed(9)}`;
    still = now === last ? still + 1 : 0; last = now;
    if (still >= 40 || ++n > 600) res(still >= 40); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));
const cameraAt = (page) => page.evaluate(() => { const c = window.__godsEyeView.viewer.camera.positionCartographic; return { lon: c.longitude, lat: c.latitude }; });

// Check 1 on a fresh phone page. Run REPS times: the card is placed over its first frames, and a reveal that read the box too
// early missed the spot in 2 of 4 live runs (2026-12-07), so one pass cannot show the race is gone.
const REPS = 3;
async function phoneTap(page, rep) {
    await sstOn(page);
    const target = await page.evaluate(() => { const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.69) }; });
    await page.touchscreen.tap(target.x, target.y);
    await page.waitForFunction(() => /Map values here/.test(document.getElementById('bio-card')?.textContent || ''), { timeout: 60000 });
    // the card has shown; the reveal, if any, starts once the card holds still (settled() outlasts that wait)
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    const rest = await settled(page);
    const s = await spotState(page);
    const card = await page.$eval('#bio-card', (c) => { const r = c.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; });
    // precondition: the tap was where the card now sits, so this is the covered case and not a tap above the card
    report({ check: 'phone-tap-spot-not-under-card', rep, tapped: target, card, spot: s, rest, ok: Boolean(rest && s && s.onScreen && !s.underCard && target.y >= card.top && target.y <= card.bottom) });
}

try {
  for (let rep = 1; rep < REPS; rep++) {
    const { ctx, page } = await open(PHONE);
    await phoneTap(page, rep);
    await ctx.close();
  }
  {
    const { ctx, page } = await open(PHONE);
    await phoneTap(page, REPS);

    await page.evaluate(() => document.querySelector('#bio-card .bio-card-close')?.click());
    await page.evaluate(() => document.getElementById('species-what-lives-here').click());
    await page.waitForFunction(() => /What lives here/.test(document.getElementById('bio-card')?.textContent || ''), { timeout: 15000 });
    const prompt = await page.$eval('#bio-card .bio-card-status', (e) => e.textContent);
    report({ check: 'phone-prompt-says-tap', prompt, ok: prompt === 'Tap a spot on the globe. × cancels.' });
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ width: 1280, height: 800 });
    await sstOn(page);
    const target = await page.evaluate(() => { const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; });
    const before = await cameraAt(page);
    await page.mouse.click(target.x, target.y);
    await page.waitForFunction(() => /Map values here/.test(document.getElementById('bio-card')?.textContent || ''), { timeout: 60000 });
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    const rest = await settled(page);
    const after = await cameraAt(page);
    const s = await spotState(page);
    const moved = Math.hypot(after.lon - before.lon, after.lat - before.lat);
    report({ check: 'desktop-uncovered-click-does-not-pan', moved, spot: s, rest, ok: rest && moved < 1e-9 && Boolean(s && s.onScreen && !s.underCard) });
    await ctx.close();
  }
} catch (e) {
  report({ check: 'run', error: String(e?.message || e).slice(0, 300), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
