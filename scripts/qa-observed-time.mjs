#!/usr/bin/env node
/**
 * qa-observed-time.mjs — real-browser checks that the shared observed-time scrubber spans exactly the
 * data the enabled layers hold, and reaches archived birds frames well before the last two nights.
 * Run: node scripts/qa-observed-time.mjs [--url https://musharna.github.io/wildeye/] [--back-days 12] [--shots <dir>]
 * Prints one JSON line per check; exits 1 when any check fails.
 *
 * Why this exists, twice over:
 *  - The deploy used to force-push the whole site, so KEEP_NIGHTS pruned the archive to 2 of its 31
 *    nights and the scrubber had data across only its last two days. Nothing failed — the slider still
 *    moved, the label still updated, the layer fell back to live. Catching that needs an assertion that
 *    the page FETCHED a frame from the requested night, not that the UI moved (`deep-history`).
 *  - The bar's span was then a 30-day constant applied to `now`, invented in the store and never
 *    checked against a layer. The birds archive is a fixed backfill, so once it stopped advancing the
 *    slider addressed hours with no frame behind them — 12 of its 30 days by 2026-09-22. Catching that
 *    needs the span compared against the manifest (`domain-matches-data`).
 *
 * The slider's step now scales with the span, so nothing here may assume a notch is an hour: seeks are
 * computed from the live domain and driven through the real range input.
 */
import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
// inside the archive's 14 nights (pipeline/build_archive.py KEEP_NIGHTS; tied by pipeline/tests/test_archive.py)
const BACK_DAYS = Number(arg('--back-days', 12));
const SHOTS = arg('--shots', null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
// `ok` is written LAST on purpose: a detail payload carrying its own `ok` (a fetch result, say) would
// otherwise overwrite the verdict and the check could never fail. It did, until 2026-09-20.
const report = (check, ok, detail) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'], defaultViewport: { width: 1400, height: 900 } });
const page = await browser.newPage();
// Archive frame fetches, with their status: the only evidence that a scrub actually reached a night.
const frameFetches = [];
page.on('response', (r) => { if (r.url().includes('/data/birds_archive/') && !r.url().includes('manifest.json')) frameFetches.push({ url: r.url(), status: r.status() }); });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e?.message || e).slice(0, 160)));

/** Read the bar's live state: what it spans, what declared it, and what is on screen. */
const barState = () =>
  page.evaluate(() => {
    const store = window.__godsEyeView?.observedTime;
    const root = document.getElementById('observed-time');
    const range = root?.querySelector('.ot-range');
    const box = root?.getBoundingClientRect();
    const d = store?.domain() || null;
    return {
      domain: d ? { start: d.start, end: d.end, stepMs: d.stepMs } : null,
      extents: store ? [...store.extents()].map(([id, e]) => [id, e]) : [],
      max: Number(range?.max || 0),
      value: Number(range?.value || 0),
      label: root?.querySelector('.ot-label')?.textContent || '',
      onScreen: !!box && box.width > 0 && box.height > 0,
      display: root ? getComputedStyle(root).display : null,
    };
  });

/** Drive the real range input to an instant, computed from the live domain (step-agnostic). */
const seekTo = (targetMs) =>
  page.evaluate((ms) => {
    const store = window.__godsEyeView.observedTime;
    const d = store.domain();
    const range = document.getElementById('observed-time').querySelector('.ot-range');
    const notch = Math.round((ms - d.start) / d.stepMs);
    range.value = String(Math.max(0, Math.min(Number(range.max), notch)));
    range.dispatchEvent(new Event('input', { bubbles: true }));
    return { requested: ms, landedOn: store.get(), notch, max: Number(range.max) };
  }, targetMs);

const waitForFrame = async (from, wantDay, ms = 60000) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const hit = frameFetches.slice(from).find((f) => f.url.includes(`/birds_archive/${wantDay}/`));
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return null;
};

try {
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager && window.__godsEyeView?.observedTime, { timeout: 180000 });

  // Birds alone among the observed layers, so the bar's span has exactly one declared source and the
  // comparison against the manifest is exact rather than a union of many layers' spans.
  const isolated = await page.evaluate(async () => {
    const { dataManager } = window.__godsEyeView;
    const observed = [...dataManager.layers].filter(([, e]) => typeof e.module.getObservedExtent === 'function').map(([id]) => id);
    for (const id of observed) if (id !== 'birds' && dataManager.isEnabled(id)) await dataManager.setEnabled(id, false);
    await dataManager.setEnabled('birds', true);
    return { observed, stillOn: observed.filter((id) => dataManager.isEnabled(id)) };
  });
  await page.waitForSelector('#observed-time', { timeout: 120000 });
  await page.waitForFunction(() => !!window.__godsEyeView.observedTime.domain(), { timeout: 120000 }).catch(() => {});

  // 1. The archive the manifest advertises is what the site can actually reach.
  const manifest = await page.evaluate(async (site) => {
    const res = await fetch(new URL('data/birds_archive/manifest.json', site).href);
    if (!res.ok) return { fetched: false, status: res.status };
    const m = await res.json();
    const ids = Object.keys(m.frames || {}).sort();
    return { fetched: true, frames: ids.length, nights: new Set(ids.map((i) => i.slice(0, 10))).size,
             first: ids[0], last: ids[ids.length - 1],
             firstMs: Date.parse(`${ids[0]}:00:00Z`), lastMs: Date.parse(`${ids[ids.length - 1]}:00:00Z`) };
  }, SITE);
  report('manifest-span', manifest.fetched && manifest.nights >= 3, manifest);

  // 2. THE SPAN CHECK: with birds the only observed layer on, the bar spans the archive and nothing
  // more. A 30-day window anchored on `now` fails here the moment the archive stops at an older date,
  // which is exactly the state the site was in on 2026-09-22 (archive ended 2026-09-10).
  const state = await barState();
  const endsAtData = state.domain && manifest.lastMs && state.domain.end === manifest.lastMs;
  const startsAtData = state.domain && manifest.firstMs && state.domain.start === manifest.firstMs;
  report('domain-matches-data', !!(endsAtData && startsAtData && state.onScreen), {
    onlyObservedLayerOn: isolated.stillOn,
    domainStart: state.domain && new Date(state.domain.start).toISOString(),
    domainEnd: state.domain && new Date(state.domain.end).toISOString(),
    archiveFirst: manifest.first, archiveLast: manifest.last,
    hoursOfferedPastTheData: state.domain ? Math.round((state.domain.end - manifest.lastMs) / 3600000) : null,
    extents: state.extents, onScreen: state.onScreen,
  });

  // 3. The slider covers the whole span at its own step, and is actually on screen.
  const notchSpan = state.domain ? state.max * state.domain.stepMs : 0;
  const span = state.domain ? state.domain.end - state.domain.start : 0;
  report('slider-domain', !!(state.onScreen && state.max > 0 && Math.abs(notchSpan - span) <= state.domain.stepMs), {
    max: state.max, stepMs: state.domain?.stepMs ?? null, spanHours: Math.round(span / 3600000),
    notchSpanHours: Math.round(notchSpan / 3600000), display: state.display,
  });

  // 3b. The slider is reachable by a pointer along its whole track, and a real click at its centre
  // scrubs there. Every other check drives the range with dispatchEvent, which reaches it through
  // anything on top: until 2026-09-23 the command dock covered the track from ~15% rightward at every
  // viewport, and all seven checks passed.
  const track = await page.evaluate(async () => {
    // Hit-test what a user could click: after a paint. The bottom stack re-places the compare pill from a
    // ResizeObserver, which runs in the next rendering update; a query landing between a layer toggle and
    // that update saw the pill over the slider (1 in 228 live samples, 0 of 115 after two frames).
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const r = document.querySelector('#observed-time .ot-range');
    const b = r.getBoundingClientRect();
    const hits = [0.1, 0.5, 0.9].map((f) => {
      const hit = document.elementFromPoint(b.left + b.width * f, b.top + b.height / 2);
      return hit === r ? 'range' : (hit?.id || String(hit?.className || hit?.tagName || 'nothing').slice(0, 30));
    });
    return { hits, x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  const beforeClick = await page.evaluate(() => window.__godsEyeView.observedTime.getMs());
  await page.mouse.click(track.x, track.y);
  await new Promise((r) => setTimeout(r, 500));
  const clicked = await page.evaluate(() => {
    const s = window.__godsEyeView.observedTime; const d = s.domain(); const ms = s.getMs();
    return { frac: ms === null || !d ? null : (ms - d.start) / (d.end - d.start) };
  });
  report('slider-clickable', track.hits.every((h) => h === 'range') && clicked.frac !== null && Math.abs(clicked.frac - 0.5) < 0.1, {
    hitsAt10_50_90: track.hits, beforeClick, clickedAtFraction: clicked.frac,
  });

  // 4. Scrub back BACK_DAYS and assert the page fetched a frame dated that far back. A site shipping
  // only the newest nights passes every UI assertion and fails this one.
  // Anchored on the domain's END, not on `now`: the domain is the data now, so an archive that has
  // aged (nothing advances it) still gets checked to its full depth instead of failing the day its
  // newest night falls more than BACK_DAYS behind the clock. A pruned archive still fails — the seek
  // clamps to a start only days from the end and no frame for wantDay is ever requested.
  const targetMs = state.domain.end - BACK_DAYS * 86400000;
  const wantDay = new Date(targetMs).toISOString().slice(0, 10).replace(/-/g, '/');
  const before = frameFetches.length;
  const seek = await seekTo(targetMs);
  const hit = await waitForFrame(before, wantDay);
  const scrubbedLabel = (await barState()).label;
  report('deep-history', !!hit && hit.status === 200, {
    backDays: BACK_DAYS, wantDay, seek, fetched: hit?.url || null, status: hit?.status ?? null,
    label: scrubbedLabel,
  });

  // 5. LIVE returns the layer to live data, so a scrub is not a one-way door.
  await page.evaluate(() => document.getElementById('observed-time').querySelector('.ot-live').click());
  // At Live the label names the newest instant the bar reaches (#218; it was empty), never "Live" (the pressed button says that),
  // in the unit the same layers gave the scrubbed label above: one expected string, so a wrong unit fails (review #223).
  const unit = /^\d{4}$/.test(scrubbedLabel) ? 'year' : /^\d{4}-\d{2}-\d{2}$/.test(scrubbedLabel) ? 'day' : / UTC$/.test(scrubbedLabel) ? 'hour' : null;
  const back = await page.evaluate((u) => {
    const store = window.__godsEyeView.observedTime;
    const iso = new Date(store.domain().end).toISOString();
    const newest = { hour: `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`, day: iso.slice(0, 10), year: iso.slice(0, 4) }[u] ?? null;
    return { live: store.isLive(), label: document.querySelector('#observed-time .ot-label')?.textContent || '', unit: u, newest };
  }, unit);
  report('live-return', back.live && back.newest !== null && back.label === back.newest && !/live/i.test(back.label), back);

  // 6. Enable a layer WHILE the bar is already in the past. Until 2026-09-20 this silently showed live
  // data under a past timestamp: the bridge waited for a visibility-transition carrying
  // lifecycleState 'enabled', which the manager never sends (settled visibility is type 'visibility').
  // Order matters — scrub first, enable second — so the layer cannot have been handed the time on the
  // way in. A check that enables first can pass on the broken code. The scrub needs a second layer's
  // extent to stand on, since with birds off its own extent is withdrawn and the bar has no domain.
  await page.evaluate((e) => window.__godsEyeView.observedTime.setLayerExtent('qa-probe', e),
    { startMs: state.domain.start, endMs: state.domain.end });
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('birds', false));
  const targetMs2 = state.domain.end - (BACK_DAYS - 1) * 86400000;
  const wantDay2 = new Date(targetMs2).toISOString().slice(0, 10).replace(/-/g, '/');
  const seek2 = await seekTo(targetMs2);
  const before2 = frameFetches.length;
  // The page's own record of what it asked for: a miss on 2026-09-23 said only "fetched: null", which
  // cannot tell "birds never asked for the frame" from "asked, no response seen within the window".
  await page.evaluate(() => {
    window.__qaRequested = [];
    const orig = window.fetch.bind(window);
    window.fetch = (u, o) => { window.__qaRequested.push(String(u?.url ?? u)); return orig(u, o); };
  });
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('birds', true));
  const hit2 = await waitForFrame(before2, wantDay2);
  const asked = await page.evaluate((day) => ({
    requested: window.__qaRequested.filter((u) => u.includes(`/birds_archive/${day}/`)),
    frameId: window.__godsEyeView.dataManager.layers.get('birds')?.module?.getReplayInfo?.()?.frameId ?? null,
  }), wantDay2);
  report('enable-while-scrubbed', !!hit2 && hit2.status === 200, {
    wantDay: wantDay2, seek: seek2, fetched: hit2?.url || null, status: hit2?.status ?? null,
    birdsFrame: asked.frameId, requestedByPage: asked.requested.length,
  });
  await page.evaluate(() => window.__godsEyeView.observedTime.setLayerExtent('qa-probe', null));

  report('no-page-errors', pageErrors.length === 0, { errors: pageErrors.slice(0, 3) });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/observed-time.png` });

  // 6. Phone widths. Until 2026-09-24 the bar was one unwrapping row of fixed minimums (9em title, 14em
  // label, 38vw slider), 616 px wide at 390 px, starting off-screen left. Every check above runs at
  // 1400x900, so none could see it. The whole bar must lie on screen, and every control must take a real
  // pointer at its centre (the slider along its length), not just exist. 1400x900 rides along for the
  // one-row assertion.
  // 1440x900 with the Layers panel open: it covered the play button (critic 2026-12-05); the bar now moves right of it.
  // 1024x768 with Layers open: ~600 px beside the panel, where a fixed room check let the bar wrap to three rows (review #200); two is allowed.
  for (const [w, h, openLayers] of [[390, 844], [844, 390], [1400, 900], [1440, 900, true], [1024, 768, true]]) {
    const m = await browser.newPage();
    await m.setViewport({ width: w, height: h, isMobile: w < 1000, hasTouch: w < 1000, deviceScaleFactor: 1 });
    await m.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await m.waitForFunction(() => window.__godsEyeView?.dataManager && window.__godsEyeView.styleManager, { timeout: 180000 });
    await m.evaluate(() => window.__godsEyeView.styleManager.initialRestorePromise.then(() => true, () => false));
    await bootSettled(m);
    await m.evaluate(() => window.__godsEyeView.dataManager.setEnabled('gibs-landcover', true, { origin: 'user' }));
    await m.waitForFunction(() => { const b = document.getElementById('observed-time'); return b && b.getBoundingClientRect().width > 0; }, { timeout: 60000 }).catch(() => {});
    if (openLayers) {
      const startedOpen = await m.evaluate(() => !document.getElementById('data-panel').classList.contains('collapsed'));
      if (!startedOpen) await m.click('#data-panel .panel-collapse-btn'); // some sizes start with it open
      await m.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 10000 });
      // a closed panel is short; an open group takes it down past the bar (the critic's case: Animal movement open)
      await m.click('#data-panel .layer-group-head[aria-expanded="false"]');
      await m.waitForFunction(() => document.querySelector('#data-panel .layer-group-head[aria-expanded="true"]'), { timeout: 10000 });
    }
    await new Promise((r) => setTimeout(r, 2000)); // qa-wait-ok: settle before a measurement, no interaction follows
    const fit = await m.evaluate(async () => {
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const bar = document.getElementById('observed-time');
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const R = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; };
      const hit = (e, f = 0.5) => { const b = e.getBoundingClientRect(); const x = b.left + b.width * f, y = b.top + b.height / 2;
        if (x < 0 || x >= vw || y < 0 || y >= vh) return 'off-screen';
        const t = document.elementFromPoint(x, y); return t === e || e.contains(t) ? 'ok' : (t?.id || String(t?.className || t?.tagName).slice(0, 30)); };
      if (!bar) return { missing: true };
      const q = (s) => bar.querySelector(s);
      const bb = bar.getBoundingClientRect();
      const panel = document.getElementById('data-panel').getBoundingClientRect();
      return {
        // the panel must reach the bar's height for this case to test anything (positive control)
        panelReachesBar: panel.bottom > bb.top && panel.width > 0,
        vw, bar: R(bar), inside: bb.left >= 0 && bb.right <= vw && bb.top >= 0 && bb.bottom <= vh,
        controls: { play: hit(q('.ot-play')), back: hit(q('.ot-back')), fwd: hit(q('.ot-fwd')), live: hit(q('.ot-live')),
          range: [0.1, 0.5, 0.9].map((f) => hit(q('.ot-range'), f)) },
        rangeWidth: Math.round(q('.ot-range').getBoundingClientRect().width),
        label: R(q('.ot-label')),
      };
    });
    const c = fit.controls || {};
    const ok = !fit.missing && fit.inside && [c.play, c.back, c.fwd, c.live, ...(c.range || [])].every((v) => v === 'ok')
      && fit.rangeWidth >= 120 && fit.label.x >= 0 && fit.label.x + fit.label.w <= fit.vw
      // above the phone breakpoint the bar is one row: centring by left:50% once halved its room and
      // wrapped the desktop bar into three rows while every other check here still passed
      && (fit.vw <= 600 || fit.bar.h <= (openLayers ? 90 : 50))
      && (!openLayers || fit.panelReachesBar);
    report(`fits-viewport-${w}x${h}${openLayers ? '-layers-open' : ''}`, ok, fit);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/observed-time-${w}x${h}${openLayers ? '-layers' : ''}.png` });
    await m.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ summary: true, checks: results.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
