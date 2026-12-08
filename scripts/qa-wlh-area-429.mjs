#!/usr/bin/env node
/**
 * qa-wlh-area-429.mjs — What lives here still lists the groups when GBIF answers its area search 429 (live 2026-12-08: the area search drew
 * 429 after a burst while the 7 group searches answered, and the card said only "GBIF search failed (HTTP 429)").
 * Run: heavy-run node scripts/qa-wlh-area-429.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * Desktop 1280x800 and phone 390x844, a real tap on Central Park (40.7812, -73.9665), 10 km. Request interception answers the area search
 * (the one with the dataset facet) 429 as GBIF does: Retry-After 3, which GBIF's CORS headers do not expose to the page. The 7 group
 * searches go to GBIF untouched. Checks:
 *  - the area search is tried 3 times (a browser cannot read the Retry-After, src/bio/gbif.js RATE_LIMIT_DEFAULT_WAIT_MS);
 *  - the card lists at least 4 groups with species rows, its filter line has no record total, and a notice says the total and top datasets
 *    did not load, with a Retry inside the card and the window.
 * Positive control in the same check: the group searches all answered 200, and once the area search is let through, Retry lists the area's
 * record total with no notice.
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const SHOTS = arg('--shots', null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const HASH = 'v=2&lat=40.7812&lon=-73.9665&alt=30000&heading=360&pitch=-90&roll=0&map=esri-imagery';
// GBIF's 429, as curl saw it 2026-12-08: its CORS headers expose no Retry-After
const GBIF_429 = {
  status: 429,
  headers: {
    'access-control-allow-origin': '*',
    'access-control-expose-headers': 'Access-Control-Allow-Origin, Access-Control-Allow-Methods, Access-Control-Allow-Headers',
    'retry-after': '3',
    'content-type': 'application/json',
  },
  body: '{"qa":"forced 429"}',
};
const searchKind = (href) => {
  let u;
  try { u = new URL(href); } catch { return null; }
  if (u.hostname !== 'api.gbif.org' || u.pathname !== '/v1/occurrence/search' || !(u.searchParams.has('geometry') || u.searchParams.has('geoDistance'))) return null;
  const facet = u.searchParams.getAll('facet').join();
  return facet === 'datasetKey' ? 'area' : facet === 'speciesKey' ? 'group' : null;
};

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed += 1; console.log(JSON.stringify(row)); };

const readCard = (page) => page.evaluate(() => {
  const root = document.getElementById('bio-card');
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height }; };
  const retry = root.querySelector('.bio-card-notice .bio-card-retry');
  return {
    status: root.querySelector('.bio-card-body > .bio-card-status')?.textContent ?? null,
    filter: root.querySelector('.bio-card-filter')?.firstChild?.textContent ?? null,
    notice: root.querySelector('.bio-card-notice')?.firstChild?.textContent ?? null,
    retry: retry ? { text: retry.textContent, box: box(retry), hit: (() => { const b = retry.getBoundingClientRect(); const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e === retry; })() } : null,
    card: box(root), window: { width: innerWidth, height: innerHeight },
    headings: [...root.querySelectorAll('.bio-card-body > .bio-card-group')].filter((h) => h.nextElementSibling?.classList.contains('bio-card-row')).map((h) => h.textContent),
    rows: root.querySelectorAll('.bio-card-row').length,
  };
});

try {
  for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }]]) {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    try {
      await page.setViewport(viewport);
      const url = new URL(SITE);
      url.hash = HASH;
      await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
      await bootSettled(page);
      // swiftshader stretches a puppeteer tap past Cesium's 1.5 s long-press threshold (qa-card-reveals-spot.mjs; LESSONS 2026-12-06)
      await page.evaluate(() => { window.__godsEyeView.viewer.screenSpaceEventHandler.constructor.touchHoldDelayMilliseconds = 60000; });
      let forceArea = true;
      const sent = { area: 0, group: 0 };
      const groupStatuses = {};
      await page.setRequestInterception(true);
      page.on('request', (r) => {
        if (r.isInterceptResolutionHandled()) return;
        const kind = searchKind(r.url());
        if (kind) sent[kind] += 1;
        if (kind === 'area' && forceArea) r.respond(GBIF_429);
        else r.continue();
      });
      page.on('response', (r) => { if (searchKind(r.url()) === 'group') groupStatuses[r.status()] = (groupStatuses[r.status()] ?? 0) + 1; });
      await page.evaluate(() => {
        if (!window.__godsEyeView.dataManager.setLayerParams('species', { radiusKm: 10, years: 'recent' }, { origin: 'user' })) throw new Error('species params rejected');
        const panel = document.getElementById('species-panel');
        if (panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
      });
      await page.waitForFunction(() => !document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
      await page.evaluate(() => document.getElementById('species-what-lives-here').click());
      await page.waitForFunction(() => document.getElementById('species-what-lives-here').getAttribute('aria-pressed') === 'true', { timeout: 15000 });
      const target = await page.evaluate(() => { const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      if (viewport.hasTouch) await page.touchscreen.tap(target.x, target.y);
      else await page.mouse.click(target.x, target.y);
      // the search settles as a list (rows) or a failure (the status line with its Retry)
      await page.waitForFunction(() => document.querySelectorAll('#bio-card .bio-card-row').length > 0 || /failed/.test(document.querySelector('#bio-card .bio-card-body > .bio-card-status')?.textContent || ''), { timeout: 120000 });
      // the card is placed over a few frames: read it once its box holds still for 10 frames
      await page.waitForFunction(() => {
        const r = document.getElementById('bio-card').getBoundingClientRect();
        const key = `${Math.round(r.top)},${Math.round(r.bottom)}`;
        window.__qaCardRest = window.__qaCardRest?.key === key ? { key, n: window.__qaCardRest.n + 1 } : { key, n: 0 };
        return window.__qaCardRest.n >= 10;
      }, { polling: 'raf', timeout: 30000 });
      const busy = await readCard(page);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/wlh-area-429-${name}.png` });
      const areaTries = sent.area;
      const rb = busy.retry?.box;
      const checks = {
        areaRetriedOk: areaTries === 3,
        groupsOk: busy.headings.length >= 4 && busy.rows > 0,
        filterOk: busy.filter === 'CC0 and CC BY records · 2017–2026 · within 10 km',
        noticeOk: /^GBIF was busy: the record total and top datasets did not load \(HTTP 429\)\.$/.test(busy.notice || ''),
        retryOk: busy.retry?.text === 'Retry' && busy.retry.hit && rb.top >= busy.card.top && rb.bottom <= busy.card.bottom && rb.top >= 0 && rb.bottom <= busy.window.height,
      };
      // positive control: the groups were real GBIF answers, and with the area search let through, Retry lists the total and no notice
      forceArea = false;
      let control = { groupsAnswered: groupStatuses[200] ?? 0, retried: false, filter: null, notice: null };
      if (busy.retry) {
        await page.click('.bio-card-notice .bio-card-retry');
        await page.waitForFunction(() => / · [\d,]+ records$/.test(document.querySelector('#bio-card .bio-card-filter')?.firstChild?.textContent || '') && document.querySelectorAll('#bio-card .bio-card-row').length > 0, { timeout: 120000 }).catch(() => {});
        const after = await readCard(page);
        control = { ...control, retried: true, filter: after.filter, notice: after.notice, headings: after.headings.length };
      }
      const controlOk = control.groupsAnswered === 7 && control.retried && /^CC0 and CC BY records · 2017–2026 · within 10 km · [\d,]+ records$/.test(control.filter || '') && control.notice === null;
      report({ check: `${name}: an area search answered 429 leaves the groups listed, with a notice and a Retry`, ...checks, controlOk, areaTries, sent, groupStatuses, busy, control, ok: Object.values(checks).every(Boolean) && controlOk });
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
