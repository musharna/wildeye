#!/usr/bin/env node
/**
 * qa-what-lives-here-groups.mjs — What lives here at Central Park, 10 km, names the other life there, not only birds (critic 2026-12-07: a
 * list of 10 birds under "98% of records from the first", read as "only birds live in NYC"; and "Canada Goose (canadensis Group)").
 * Run: heavy-run node scripts/qa-what-lives-here-groups.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * 1. desktop 1280x800 and phone 390x844, a real tap on Central Park (40.7812, -73.9665) with the 10 km radius, real GBIF:
 *    - the card lists at least 4 groups of life under their own headings with a record count each, plants, insects and mammals among them,
 *      each heading with at least one species row under it;
 *    - an overview line names the groups and their counts, whole inside the card and the window (on the phone only the first rows show);
 *    - the search is one round: each of the 8 GBIF occurrence searches of the tap is first sent before any answers (a retry after HTTP 429
 *      comes later);
 *    - no row's name carries a bracketed qualifier or is a list of names.
 *    Positive control in the same check: the filter line counts the area's records and the dataset credit is there, as on the old card.
 * 2. the panel names a species picked by key (a share link's path, which looks the name up on GBIF) by its common English name: Canada
 *    goose, monarch and red maple ("Red Maple": its checklists' most used spelling, "red maple", in Title Case, gbif.js shownName), whose GBIF Backbone names are "Canada Goose (canadensis Group)", "Milkweed [butterfly]" and "Red maple,
 *    Swamp maple, Water maple, Soft maple"; positive control:
 *    House Sparrow, whose Backbone name is already plain, reads the same.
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
const CENTRAL_PARK = { lat: 40.7812, lon: -73.9665 };
const HASH = `v=2&lat=${CENTRAL_PARK.lat}&lon=${CENTRAL_PARK.lon}&alt=30000&heading=360&pitch=-90&roll=0&map=esri-imagery`;
const NON_BIRD = ['Plants', 'Insects', 'Mammals'];

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed += 1; console.log(JSON.stringify(row)); };

async function open(viewport) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport(viewport);
  const url = new URL(SITE);
  url.hash = HASH;
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  // swiftshader stretches a puppeteer tap past Cesium's 1.5 s long-press threshold (qa-card-reveals-spot.mjs; LESSONS 2026-12-06)
  await page.evaluate(() => { window.__godsEyeView.viewer.screenSpaceEventHandler.constructor.touchHoldDelayMilliseconds = 60000; });
  return { ctx, page };
}

try {
  for (const [name, viewport] of [['desktop', { width: 1280, height: 800 }], ['phone', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }]]) {
    const { ctx, page } = await open(viewport);
    try {
      const searches = []; // GBIF occurrence searches of the tap: { url, sentAt }, and when the first answered
      const statuses = {}; // HTTP status (and Retry-After) of every answer to them, counted
      let firstAnswer = null;
      let tapAt = null;
      page.on('request', (r) => { if (tapAt !== null && r.url().startsWith('https://api.gbif.org/v1/occurrence/search')) searches.push({ url: r.url(), sentAt: Date.now() }); });
      page.on('response', (r) => {
        if (tapAt === null || !r.url().startsWith('https://api.gbif.org/v1/occurrence/search')) return;
        if (firstAnswer === null) firstAnswer = Date.now();
        const key = `${r.status()}${r.headers()['retry-after'] ? ` retry-after ${r.headers()['retry-after']}` : ''}`;
        statuses[key] = (statuses[key] ?? 0) + 1;
      });
      await page.evaluate(() => {
        if (!window.__godsEyeView.dataManager.setLayerParams('species', { radiusKm: 10, years: 'recent' }, { origin: 'user' })) throw new Error('species params rejected');
        const panel = document.getElementById('species-panel');
        if (panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
      });
      await page.waitForFunction(() => !document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
      await page.evaluate(() => document.getElementById('species-what-lives-here').click());
      await page.waitForFunction(() => document.getElementById('species-what-lives-here').getAttribute('aria-pressed') === 'true', { timeout: 15000 });
      // the hash put Central Park at the canvas centre; a phone folds the panel off the globe when armed (phoneFold.js)
      const target = await page.evaluate(() => { const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
      tapAt = Date.now();
      if (viewport.hasTouch) await page.touchscreen.tap(target.x, target.y);
      else await page.mouse.click(target.x, target.y);
      await page.waitForFunction(() => document.querySelectorAll('#bio-card .bio-card-row').length > 0 || /failed|No CC0/.test(document.querySelector('#bio-card .bio-card-status')?.textContent || ''), { timeout: 90000 });
      // the card is placed over a few frames (revealSpot, whenAtRest): read it once its box holds still for 10 frames
      await page.waitForFunction(() => {
        const r = document.getElementById('bio-card').getBoundingClientRect();
        const key = `${Math.round(r.top)},${Math.round(r.bottom)}`;
        window.__qaCardRest = window.__qaCardRest?.key === key ? { key, n: window.__qaCardRest.n + 1 } : { key, n: 0 };
        return window.__qaCardRest.n >= 10;
      }, { polling: 'raf', timeout: 30000 });
      const card = await page.evaluate(() => {
        const root = document.getElementById('bio-card');
        const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
        const body = root.querySelector('.bio-card-body');
        const groups = [];
        let current = null;
        for (const child of body.children) {
          if (child.classList.contains('bio-card-group')) { current = { heading: child.textContent, rows: [] }; groups.push(current); } else if (child.classList.contains('bio-card-row')) {
            const row = { name: child.querySelector('.bio-card-row-primary')?.textContent ?? '', latin: child.querySelector('.bio-card-row-secondary')?.textContent ?? '' };
            if (current) current.rows.push(row); else groups.push({ heading: null, rows: [row] });
          }
        }
        const overview = root.querySelector('.bio-card-overview');
        return {
          status: root.querySelector('.bio-card-status')?.textContent ?? null,
          filter: root.querySelector('.bio-card-filter')?.textContent ?? null,
          overview: overview?.textContent ?? null, overviewBox: box(overview), cardBox: box(root), window: { width: innerWidth, height: innerHeight },
          groups, credit: root.querySelector('.bio-card-foot > a')?.textContent ?? null, datasetsHeading: root.querySelector('.bio-card-foot .dataset-list-heading')?.textContent ?? null,
          rowNames: [...root.querySelectorAll('.bio-card-row-primary')].map((e) => e.textContent),
        };
      });
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/wlh-central-park-${name}.png` });
      const headed = card.groups.filter((g) => g.heading && /· [\d,]+ records$/.test(g.heading) && g.rows.length > 0);
      const headings = headed.map((g) => g.heading.split(' · ')[0]);
      const ob = card.overviewBox;
      const checks = {
        groupsOk: headed.length >= 4 && NON_BIRD.every((label) => headings.includes(label)),
        overviewOk: /^Records by group: /.test(card.overview || '') && (card.overview.match(/ · /g) || []).length >= 3 && Boolean(ob) && ob.height > 0 && ob.top >= card.cardBox.top && ob.bottom <= card.cardBox.bottom && ob.top >= 0 && ob.bottom <= card.window.height,
        // a search GBIF answers HTTP 429 is sent again after its Retry-After (src/bio/gbif.js): each of the 8 is first sent before any answer
        oneRoundOk: new Set(searches.map((s) => s.url)).size === 8 && firstAnswer !== null && [...new Set(searches.map((s) => s.url))].every((url) => searches.find((s) => s.url === url).sentAt <= firstAnswer),
        namesOk: card.rowNames.length > 0 && card.rowNames.every((n) => !/[()[\],;]/.test(n)),
        // positive control: what the old card had is still there
        controlOk: /^CC0 and CC BY records · \d{4}–\d{4} · within 10 km · [\d,]+ records$/.test(card.filter || '') && /^Occurrence data: GBIF\.org/.test(card.credit || ''),
      };
      report({ check: `${name}: what lives here at Central Park names the groups of life there`, ...checks, headings, status: card.status, answers: statuses, overview: card.overview, groups: card.groups, searches: new Set(searches.map((s) => s.url)).size, sent: searches.length, sentBeforeFirstAnswer: searches.filter((s) => firstAnswer !== null && s.sentAt <= firstAnswer).length, datasetsHeading: card.datasetsHeading, filter: card.filter, ok: Object.values(checks).every(Boolean) });
    } finally {
      await ctx.close();
    }
  }

  // 2. a species picked by key alone, as a share link carries it: the panel looks its name up on GBIF
  const { ctx, page } = await open({ width: 1280, height: 800 });
  try {
    const names = {};
    for (const [key, expected] of [[5232437, 'Canada Goose'], [5133088, 'Monarch'], [3189883, 'Red Maple'], [5231190, 'House Sparrow']]) {
      await page.evaluate((key) => { if (!window.__godsEyeView.dataManager.setLayerParams('species', { taxonKey: key, name: null }, { origin: 'user' })) throw new Error('species params rejected'); }, key);
      await page.waitForFunction((key) => {
        const text = document.getElementById('species-chosen-name')?.textContent || '';
        return text !== '' && text !== `GBIF taxon ${key}`;
      }, { timeout: 30000 }, key);
      names[key] = { shown: await page.evaluate(() => document.getElementById('species-chosen-name').textContent), expected };
    }
    report({ check: 'a species picked by key is named by its common English name', names, ok: Object.values(names).every((n) => n.shown === n.expected) });
  } finally {
    await ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
