#!/usr/bin/env node
/**
 * qa-wlh-phone-spot.mjs — on a phone, the What lives here list leaves the tapped spot and most of its circle on the globe (critic 4
 * 2026-12-08, S2 item 2: a tap at the centre of a 390x844 phone, the card over y 242-680, the circle mostly under it).
 * Run: heavy-run node scripts/qa-wlh-phone-spot.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * 1. phones 390x844 and 375x667, Central Park at 40 km, radius 10 km, real GBIF; a tap at the centre and one at 62% height, each on a
 *    fresh page. Once the list shows and the camera rests: the tapped spot (picked from the tap pixel before the tap, the projection
 *    qa-card-reveals-spot uses) is on the globe and outside the card's box, and at least 60% of the 10 km disc (sampled on the ground) is
 *    on screen with the globe canvas on top there. Positive control in the same check: the list has species rows, every row and the
 *    gbif.org credit can be reached inside the card (scrolled into view, whole within its box), and Top datasets is listed with at least
 *    one whole line at rest.
 * 2. Same taps, at rest (critic 5, 2026-12-08): the Top datasets rows hold one line and the species list takes the rest, with at least
 *    MIN_WHOLE_ROWS species rows whole in its view (2 at both sizes since the critic 5 follow-up).
 * 3. The Top datasets heading, over the one dataset line a phone shows at rest, is one line and does not say "the first", which pointed into
 *    a list that was not there (critic 5 follow-up, 2026-12-08). It reads "Top datasets in this area" or "Top datasets · <holder> holds N%
 *    of records": "98% of records from one" left "one" dangling (critic 2026-12-08). The card's parts' heights are reported with each row.
 * 4. Same taps, at rest (critic 2026-12-08): at 375x667 two whole species rows filled the list's view and nothing said more followed. While
 *    more of the list is below its view, its cue shows at the list's cut, centred on the rule under the list, inside the
 *    card, over no text of a heading, a whole row or the Top datasets heading (critic 2026-12-08, later: on the list's last line it hid a
 *    cut row's count at 390x844 and clipped a whole row's corner at 375x667; a row the view cuts may still meet its edge), and reads apart from the Top datasets cue (critic 2026-12-08, later: two identical "more ↓" ~125 px apart, the list's on the
 *    "Birds" heading far from where the list is cut). The two cues sit apart: at least CUE_GAP px between the list's cue and the Top
 *    datasets cue under it, down and across (critic 10, 2026-12-08: ~2 px apart at the card's right, they read as one stacked pair; critic
 *    11: 8 px apart down, arrows still in one column). The list's cue is centred on the rule. Positive control in
 *    the same check: scrolled to its end the cue goes, and back at the top it shows again.
 * 5. Same taps, at rest (critic 11, 2026-12-09): no whole text line of the list sits in its bottom fade (`undimmed`); at 375x667 a fixed
 *    18 px fade dimmed the second whole row's scientific name, which read as one and a half rows.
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
const RADIUS_KM = 10;
const HASH = 'v=2&lat=40.7812&lon=-73.9665&alt=40000&heading=360&pitch=-90&roll=0&map=esri-imagery';
const PHONES = [['390x844', { width: 390, height: 844 }], ['375x667', { width: 375, height: 667 }]];
// 62%, not 69%: at 375x667 the old app's armed "Tap a spot" card spans 433-508 px, so a 69% tap (460) landed on it and searched nothing
const TAPS = [['centre', 0.5], ['lower', 0.62]];
const MIN_DISC = 0.6;
// Space between the species list's cue (on the rule) and the Top datasets "more ↓" (on the heading's line) under it: 3 px on the 12-08 card.
const CUE_GAP = 8;
// Species rows whole at rest, before any scrolling (critic 5, 2026-12-08): 1 on the old card at 390x844, where five dataset lines took half
// the list's height. At 375x667 the 280 px card showed one and a half (its follow-up, 2026-12-08): the phone card's spacing is tighter
// there now (style.css, "two whole species rows"), and two whole rows under the group heading fit beside the fixed lines.
const MIN_WHOLE_ROWS = { '390x844': 2, '375x667': 2 };

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed += 1; console.log(JSON.stringify(row)); };

// GBIF answers a burst with HTTP 429 (src/bio/gbif.js), and four pages each searching at once drew it on the first three runs (2026-12-08).
// The first answer to each GBIF request is real and kept; a later page gets it again, keyed without the search's circle (`geometry` or
// `geoDistance`), so every tap lists the same real Central Park answer. What is measured here is the layout, not the list.
const gbifCache = new Map();
let gbifRetryAt = 0; // when the last HTTP 429's Retry-After has passed (ms)
const gbifKey = (href) => { const u = new URL(href); u.searchParams.delete('geometry'); u.searchParams.delete('geoDistance'); return u.href; };
async function open(viewport) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const hit = r.url().startsWith('https://api.gbif.org/') && r.method() === 'GET' ? gbifCache.get(gbifKey(r.url())) : null;
    if (hit) r.respond({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: hit.type, body: hit.body });
    else r.continue();
  });
  page.on('response', async (r) => {
    if (r.url().startsWith('https://api.gbif.org/') && r.status() === 429) gbifRetryAt = Math.max(gbifRetryAt, Date.now() + 1000 * (Number(r.headers()['retry-after']) || 8));
    if (!r.url().startsWith('https://api.gbif.org/') || r.status() !== 200 || r.request().method() !== 'GET' || gbifCache.has(gbifKey(r.url()))) return;
    try { gbifCache.set(gbifKey(r.url()), { type: r.headers()['content-type'] || 'application/json', body: await r.buffer() }); } catch { /* a body already gone (redirect, closed page) is fetched again next time */ }
  });
  await page.setViewport({ ...viewport, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const url = new URL(SITE);
  url.hash = HASH;
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  // swiftshader stretches a puppeteer tap past Cesium's 1.5 s long-press threshold (qa-click-value.mjs; LESSONS 2026-12-06)
  await page.evaluate(() => { window.__godsEyeView.viewer.screenSpaceEventHandler.constructor.touchHoldDelayMilliseconds = 60000; });
  return { ctx, page };
}

// The camera has come to rest: the same position over 40 frames (qa-card-reveals-spot.mjs: a reveal waits up to 30 frames for the card).
const settled = (page) => page.evaluate(() => new Promise((res) => {
  const cam = window.__godsEyeView.viewer.camera;
  let last = null, still = 0, n = 0;
  const tick = () => {
    const c = cam.positionCartographic, now = `${c.longitude.toFixed(9)},${c.latitude.toFixed(9)},${c.height.toFixed(3)}`;
    still = now === last ? still + 1 : 0; last = now;
    if (still >= 40 || ++n > 900) res(still >= 40); else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}));

// Where the spot and its disc are now: the spot's window position, and the share of disc samples (rings on the ground, equal area) that are
// on screen with the globe canvas on top (not the card, a panel or the credits).
const spotAndDisc = (page, spot, radiusKm) => page.evaluate(({ spot, radiusKm }) => {
  const v = window.__godsEyeView.viewer;
  const box = v.scene.canvas.getBoundingClientRect();
  const R = 6371.0088;
  const project = (lat, lon) => {
    const world = v.scene.globe.ellipsoid.cartographicToCartesian({ longitude: (lon * Math.PI) / 180, latitude: (lat * Math.PI) / 180, height: 0 });
    const at = v.scene.cartesianToCanvasCoordinates(world);
    return at ? { x: box.left + at.x, y: box.top + at.y } : null;
  };
  const dest = (d, bearing) => {
    const p1 = (spot.lat * Math.PI) / 180, l1 = (spot.lon * Math.PI) / 180, a = d / R, b = (bearing * Math.PI) / 180;
    const p2 = Math.asin(Math.sin(p1) * Math.cos(a) + Math.cos(p1) * Math.sin(a) * Math.cos(b));
    const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(a) * Math.cos(p1), Math.cos(a) - Math.sin(p1) * Math.sin(p2));
    return { lat: (p2 * 180) / Math.PI, lon: (l2 * 180) / Math.PI };
  };
  const onGlobe = (p) => p && p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight && document.elementFromPoint(p.x, p.y) === v.scene.canvas;
  let seen = 0, n = 0;
  for (let ring = 0; ring < 8; ring++) {
    const d = radiusKm * Math.sqrt((ring + 0.5) / 8);
    for (let k = 0; k < 24; k++) { n += 1; if (onGlobe(project(...Object.values(dest(d, k * 15))))) seen += 1; }
  }
  const at = project(spot.lat, spot.lon);
  const card = document.getElementById('bio-card').getBoundingClientRect();
  const inCard = Boolean(at) && at.x >= card.left && at.x <= card.right && at.y >= card.top && at.y <= card.bottom;
  return { spot: at && { x: Math.round(at.x), y: Math.round(at.y) }, spotOnGlobe: onGlobe(at), inCard, disc: Math.round((seen / n) * 100) / 100, card: { top: Math.round(card.top), bottom: Math.round(card.bottom), left: Math.round(card.left), right: Math.round(card.right) }, height: Math.round(v.camera.positionCartographic.height) };
}, { spot, radiusKm });

// The species list's "more ↓" cue (.bio-card-body-more) at rest: shown, where, and what text it covers. Text is measured by its line boxes
// (a Range over each text node), so the empty right side of a heading or row is not counted as covered.
const listCue = (page) => page.evaluate(() => {
  const root = document.getElementById('bio-card');
  const body = root.querySelector('.bio-card-body');
  const cue = root.querySelector('.bio-card-body-more');
  const more = body.scrollHeight - body.clientHeight - body.scrollTop > 2;
  if (!cue) return { more, cue: null, shown: false };
  const cs = getComputedStyle(cue);
  const box = cue.getBoundingClientRect();
  const card = root.getBoundingClientRect();
  const bodyBox = body.getBoundingClientRect();
  const heading = body.querySelector('.bio-card-group');
  const texts = [];
  const viewBottom = bodyBox.top + body.clientTop + body.clientHeight;
  // a row the view already cuts may sit under the cue (it marks that cut); a whole row or a heading may not
  const cutRow = (n) => { const row = n.parentElement?.closest('.bio-card-row'); if (!row) return false; const r = row.getBoundingClientRect(); return r.top < bodyBox.top - 0.5 || r.bottom > viewBottom + 0.5; };
  for (const scope of [body, root.querySelector('.bio-card-foot .dataset-list-heading')].filter(Boolean)) {
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (cutRow(n)) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0 && (scope !== body || (r.bottom > bodyBox.top && r.top < bodyBox.bottom))) texts.push({ text: n.textContent.slice(0, 24), r });
    }
  }
  // the whole rows' boxes too: a cue on a row's rounded corner clipped it (375x667)
  for (const row of body.querySelectorAll('.bio-card-row')) {
    const r = row.getBoundingClientRect();
    if (!cutRow(row.firstChild ?? row) && r.bottom > bodyBox.top && r.top < viewBottom) texts.push({ text: `row box ${row.textContent.slice(0, 16)}`, r });
  }
  const hits = (r) => r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
  const hb = heading?.getBoundingClientRect();
  const bodyBottom = bodyBox.top + body.clientTop + body.clientHeight;
  const foot = root.querySelector('.bio-card-foot');
  const ruleY = foot ? foot.getBoundingClientRect().top + parseFloat(getComputedStyle(foot).borderTopWidth) / 2 : NaN;
  return {
    more, cue: cue.textContent, shown: cs.visibility === 'visible' && cs.display !== 'none' && box.height > 0,
    box: { top: Math.round(box.top), bottom: Math.round(box.bottom), left: Math.round(box.left), right: Math.round(box.right) },
    inCard: box.left >= card.left && box.right <= card.right && box.top >= card.top && box.bottom <= card.bottom,
    // at the cut: centred on the foot's top rule, the line under the list, and on the list's width (at its right end until 2026-12-09), inside the list's own column (a
    // cue in a column of its own narrowed the card's grid, 2026-12-08 run)
    rule: Math.round(ruleY * 10) / 10,
    atCut: Math.abs((box.top + box.bottom) / 2 - ruleY) <= 1.5 && ruleY > bodyBottom && Boolean(hb) && Math.abs((box.left + box.right) / 2 - (hb.left + hb.right) / 2) <= 1 && box.left >= bodyBox.left,
    datasetsCue: root.querySelector('.dataset-list-more')?.textContent ?? null,
    // the Top datasets cue, shown while its rows have more below: the vertical space from the list's cue down to it
    cueGap: (() => { const d = root.querySelector('.dataset-list-more'); if (!d || getComputedStyle(d).visibility !== 'visible') return null; return Math.round((d.getBoundingClientRect().top - box.bottom) * 10) / 10; })(),
    // and the space from its right end across to that cue's left: apart sideways too, so the two arrows are not one column
    cueSideGap: (() => { const d = root.querySelector('.dataset-list-more'); if (!d || getComputedStyle(d).visibility !== 'visible') return null; return Math.round((d.getBoundingClientRect().left - box.right) * 10) / 10; })(),
    covers: texts.filter((t) => hits(t.r)).map((t) => t.text),
  };
});
const cueShownIs = (page, shown) => page.waitForFunction((shown) => {
  const cue = document.querySelector('#bio-card .bio-card-body-more');
  return Boolean(cue) && (getComputedStyle(cue).visibility === 'visible') === shown;
}, { timeout: 5000 }, shown).then(() => true, () => false);

const dimmedLines = (page) => page.evaluate(() => {
  const card = document.getElementById('bio-card');
  return (() => {
  // Critic 11 (2026-12-09): a whole text line of the species list inside the list's bottom fade reads as dimmed (the second whole row's
  // scientific name at 375x667 under a fixed 18 px fade). Every line wholly in the view ends above where the fade begins.
  const scroller = card.querySelector('.bio-card-body');
  if (!scroller) return [];
  const r = scroller.getBoundingClientRect();
  const top = r.top + scroller.clientTop;
  const clipBottom = top + scroller.clientHeight;
  const fade = parseFloat(getComputedStyle(scroller).getPropertyValue('--bio-card-body-fade')) || 0;
  const out = [];
  const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    for (const line of range.getClientRects()) {
      if (line.height > 0 && line.top >= top - 0.5 && line.bottom <= clipBottom + 0.5 && line.bottom > clipBottom - fade + 0.5) out.push({ text: n.textContent.trim().slice(0, 24), bottom: +line.bottom.toFixed(1), fadeTop: +(clipBottom - fade).toFixed(1) });
    }
  }
  return out;
  })();
});

// Every species row, and the gbif.org credit, can be brought into view inside the card's box (the card scrolls; nothing is cut off for good).
const reachable = (page) => page.evaluate(() => {
  const root = document.getElementById('bio-card');
  const inside = (e) => { e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(), c = root.getBoundingClientRect(); return r.height > 0 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5; };
  const rows = [...root.querySelectorAll('.bio-card-body .bio-card-row')];
  const credit = root.querySelector('.bio-card-foot > a');
  const datasets = root.querySelector('.bio-card-foot .dataset-list');
  // at rest, before any scrolling: the Top datasets rows show at least one whole line (their line plus their 3 px insets), as qa-species
  // card-foot-rest asks; a 38vh card left them 10 px at 375x667, and Central Park's 3-line overview left them 6 px (2026-12-08)
  const view = datasets?.querySelector('.dataset-list-rows');
  const cs = view && getComputedStyle(view);
  const datasetsLine = Boolean(view) && view.clientHeight >= parseFloat(cs.lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) - 0.5;
  // at rest too: the species rows whole inside the list's view, and the Top datasets rows held to one line (critic 5, 2026-12-08: the phone
  // card shared its list height equally with five dataset lines and showed one whole species row at Central Park)
  const body = root.querySelector('.bio-card-body');
  const bodyBox = body.getBoundingClientRect();
  const bodyBottom = bodyBox.top + body.clientTop + body.clientHeight;
  const wholeAtRest = rows.filter((e) => { const r = e.getBoundingClientRect(); return r.top >= bodyBox.top - 0.5 && r.bottom <= bodyBottom + 0.5; }).length;
  const oneLine = Boolean(view) && view.clientHeight <= parseFloat(getComputedStyle(view.querySelector('.dataset-row')).lineHeight) + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 1 + 0.5; // the line, its insets and style.css's 1 px to spare
  const overview = root.querySelector('.bio-card-overview');
  // the card's parts at rest, top to bottom (px), so a failed row count says what took the height
  const h = (sel) => { const e = root.querySelector(sel); return e && e.getClientRects().length ? Math.round(e.getBoundingClientRect().height * 10) / 10 : 0; };
  const parts = { card: Math.round(root.getBoundingClientRect().height * 10) / 10,head: h('.bio-card-head'), filter: h('.bio-card-filter'), overview: h('.bio-card-overview'), body: h('.bio-card-body'),
    datasetsHeading: h('.bio-card-foot .dataset-list-heading'), datasetsRows: h('.bio-card-foot .dataset-list-rows'), credit: h('.bio-card-foot > a'), foot: h('.bio-card-foot'),
    heading: root.querySelector('.bio-card-foot .dataset-list-heading')?.textContent ?? null };
  const headingEl = root.querySelector('.bio-card-foot .dataset-list-heading');
  // its lines: the distinct tops of its text's line boxes
  const headingLines = headingEl ? (() => { const range = document.createRange(); range.selectNodeContents(headingEl); return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size; })() : 0;
  const out = { parts, headingLines, rows: rows.length, wholeAtRest, bodyView: body.clientHeight, oneLine, overviewShown: Boolean(overview) && getComputedStyle(overview).display !== 'none' && overview.textContent !== '', datasetsView: view?.clientHeight ?? null, datasetsLine, rowsReached: rows.filter(inside).length, credit: Boolean(credit) && inside(credit), datasets: Boolean(datasets) && getComputedStyle(datasets).display !== 'none' };
  root.querySelector('.bio-card-body').scrollTop = 0;
  return out;
});

try {
  for (const [phone, viewport] of PHONES) {
    for (const [where, frac] of TAPS) {
      const { ctx, page } = await open(viewport);
      try {
        await page.evaluate((radiusKm) => {
          if (!window.__godsEyeView.dataManager.setLayerParams('species', { radiusKm, years: 'recent' }, { origin: 'user' })) throw new Error('species params rejected');
          const panel = document.getElementById('species-panel');
          if (panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
        }, RADIUS_KM);
        await page.waitForFunction(() => !document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
        await page.evaluate(() => document.getElementById('species-what-lives-here').click());
        await page.waitForFunction(() => document.getElementById('species-what-lives-here').getAttribute('aria-pressed') === 'true', { timeout: 15000 });
        // a phone folds the panel off the globe when armed (phoneFold.js): wait for that before choosing the tap and its ground spot
        await page.waitForFunction(() => document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
        await settled(page);
        const tap = await page.evaluate((frac) => {
          const v = window.__godsEyeView.viewer;
          const r = v.scene.canvas.getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height * frac);
          const g = v.camera.pickEllipsoid({ x: x - r.left, y: y - r.top }, v.scene.globe.ellipsoid);
          const c = v.scene.globe.ellipsoid.cartesianToCartographic(g);
          return { x, y, onCanvas: document.elementFromPoint(x, y) === v.scene.canvas, lat: (c.latitude * 180) / Math.PI, lon: (c.longitude * 180) / Math.PI };
        }, frac);
        // precondition: the tap reaches the globe (not the armed card or other chrome), or nothing is searched
        if (!tap.onCanvas) throw new Error(`${phone} ${where}: the tap at ${tap.x},${tap.y} is not on the globe canvas`);
        await page.touchscreen.tap(tap.x, tap.y);
        const listed = () => page.waitForFunction(() => document.querySelectorAll('#bio-card .bio-card-row').length > 0 || /failed|No CC0/.test(document.querySelector('#bio-card .bio-card-status')?.textContent || ''), { timeout: 90000 });
        await listed();
        // GBIF throttled the search past the app's own retries: once its Retry-After has passed, the card's Retry asks again (up to 5 times)
        for (let attempt = 0; attempt < 5 && await page.$('#bio-card .bio-card-retry'); attempt++) {
          await page.waitForFunction((t) => Date.now() > t, { timeout: 120000, polling: 500 }, gbifRetryAt);
          await page.$eval('#bio-card .bio-card-retry', (b) => b.click());
          await page.waitForFunction(() => !document.querySelector('#bio-card .bio-card-retry'), { timeout: 10000 });
          await listed();
        }
        // the list's reveal starts once the card holds still (whenAtRest); settled() outlasts that wait and the flight
        await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
        const rest = await settled(page);
        const s = await spotAndDisc(page, { lat: tap.lat, lon: tap.lon }, RADIUS_KM);
        if (SHOTS) await page.screenshot({ path: `${SHOTS}/wlh-phone-${phone}-${where}.png` });
        const cue = await listCue(page);
        const dimmed = await dimmedLines(page);
        // positive control: the cue follows the list, gone at its end and back at its top (wait for the scroll's state, no fixed sleep)
        await page.$eval('#bio-card .bio-card-body', (b) => { b.scrollTop = b.scrollHeight; });
        const goneAtEnd = await cueShownIs(page, false);
        await page.$eval('#bio-card .bio-card-body', (b) => { b.scrollTop = 0; });
        const backAtTop = await cueShownIs(page, true);
        const reach = await reachable(page);
        const checks = {
          spotOk: Boolean(s.spot) && s.spotOnGlobe && !s.inCard,
          discOk: s.disc >= MIN_DISC,
          // positive control: the list is there and all of it can be reached inside the card
          contentOk: reach.rows >= 3 && reach.rowsReached === reach.rows && reach.credit && reach.datasets && reach.datasetsLine,
          // critic 5: the species list has the room, and the Top datasets rows hold one line under their "more ↓" cue
          speciesFirst: reach.oneLine && reach.wholeAtRest >= MIN_WHOLE_ROWS[phone],
          headingOk: /^Top datasets( in this area| · .+ holds \d+% of records)$/.test(reach.parts.heading || '') && !/the first/.test(reach.parts.heading) && reach.headingLines === 1,
          // critic 2026-12-08: a list with more below says so at rest, at its cut, over no text, in its own words; gone at the end, back at the top
          // critic 11: no whole line of the list sits in its bottom fade
          undimmed: dimmed.length === 0,
          listCueOk: cue.more && cue.shown && cue.inCard && cue.atCut && cue.covers.length === 0 && cue.cue !== cue.datasetsCue && goneAtEnd && backAtTop,
          // precondition for cuesApart, its own key so a failure names it (review 249): the Top datasets cue shows, as it does while the
          // Central Park datasets scroll; if GBIF ever lists few enough to fit, this fails and cuesApart is unmeasured, not wrong
          datasetsCueShown: cue.cueGap !== null,
          // critics 10-11: the two cues sit CUE_GAP px apart, down and across
          cuesApart: cue.cueGap !== null && cue.cueGap >= CUE_GAP && cue.cueSideGap >= CUE_GAP,
        };
        report({ check: `${phone} ${where}: the tapped spot and its circle show beside the list`, rest, tapped: { x: tap.x, y: tap.y }, ...s, reach, cue: { ...cue, goneAtEnd, backAtTop }, dimmed, ...checks, ok: rest && Object.values(checks).every(Boolean) });
      } finally {
        await ctx.close();
      }
    }
  }
} catch (e) {
  report({ check: 'run', error: String(e?.stack || e).slice(0, 400), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
