#!/usr/bin/env node
/**
 * qa-time-redraws.mjs — a step of the time bar redraws a point layer's dots, not only its rows (critic 2026-12-07: with fires on
 * and the bar stepped back, the legend counts changed while the dots stayed those of Live).
 * Run: heavy-run node scripts/qa-time-redraws.mjs [--url https://musharna.github.io/wildeye/]
 * Active fires on, desktop. Reads what Cesium's point visualizer draws for the layer against the entities the layer holds: the
 * entity each drawn point belongs to must be the one in the collection, and the drawn faded count must equal the entities'.
 * 1. At Live (positive control: the measure reads a layer drawn as built).
 * 2. One real click back on the bar, once the rows say "showing" and the entities' faded count has changed (the step rebuilt).
 * At both, the fire row's header number must count the unfaded entities (cells burning in scope), as the manager formats it;
 * it read "3.9K", every cell in the file, over a legend of zeros (critic 4).
 * 3. The step must put a new frame on screen by itself: with nothing animating the scene renders only on request, and the
 *    globe kept Live's dots under a past label while every state read above was right (critic 5). Nothing here forces a
 *    render; the scene's frame number must advance after the step, with the scene idle (requestRenderMode) before it.
 * One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed++; console.log(JSON.stringify(row)); };

// entities the layer holds vs points its visualizer draws, after a few animation frames so the visualizer has run (the
// clock ticks the visualizers every animation frame; nothing here asks the scene to render)
const state = (page) => page.evaluate(() => new Promise((res) => {
  const v = window.__godsEyeView.viewer;
  let n = 0;
  const tick = () => {
    if (++n < 30) return requestAnimationFrame(tick);
    const ds = [...Array(v.dataSources.length).keys()].map((i) => v.dataSources.get(i)).find((d) => d.entities.values.some((e) => String(e.id).startsWith('fires:')));
    if (!ds) return res(null);
    const now = v.clock.currentTime;
    const ents = ds.entities.values.filter((e) => e.point);
    const faded = (c) => c && c.alpha < 0.5;
    const vis = (ds._visualizers || []).find((x) => x._items && x._items.values.some((it) => it.pointPrimitive));
    const items = vis ? vis._items.values.filter((it) => it.pointPrimitive) : [];
    res({
      entities: ents.length,
      entitiesFaded: ents.filter((e) => faded(e.point.color?.getValue(now))).length,
      drawn: items.length,
      drawnFaded: items.filter((it) => faded(it.pointPrimitive.color)).length,
      stale: items.filter((it) => ds.entities.getById(it.entity.id) !== it.entity).length,
      header: document.querySelector('[data-layer-id="fires"] .data-count')?.textContent ?? null,
      frame: v.scene.frameState.frameNumber,
      idle: v.scene.requestRenderMode === true,
    });
  };
  requestAnimationFrame(tick);
}));
// the manager's _formatCount, with its "—" for 0; the oracle is the entities' own colors, not the layer's class tally
const shown = (n) => (n === 0 ? '—' : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));
const headerCountsBurning = (s) => Boolean(s) && s.header === shown(s.entities - s.entitiesFaded);
const drawnAsBuilt = (s) => Boolean(s) && s.entities > 0 && s.drawn === s.entities && s.stale === 0 && s.drawnFaded === s.entitiesFaded;

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('fires', true, { origin: 'user' }));
  await page.waitForFunction(() => document.getElementById('observed-time')?.style.display === 'flex'
    && window.__godsEyeView.viewer.dataSources.length > 0, { timeout: 120000 });
  await page.waitForFunction(() => /fires:/.test([...Array(window.__godsEyeView.viewer.dataSources.length).keys()]
    .map((i) => window.__godsEyeView.viewer.dataSources.get(i).entities.values[0]?.id ?? '').join(' ')), { timeout: 120000 });
  const live = await state(page);
  report({ check: 'live-drawn-as-built', ...live, ok: drawnAsBuilt(live) });
  report({ check: 'live-header-counts-burning', header: live?.header, expected: live && shown(live.entities - live.entitiesFaded), ok: headerCountsBurning(live) });

  await page.click('#observed-time .ot-back');
  await page.waitForFunction(() => /showing|newest is|none before/.test(document.querySelector('[data-layer-id="fires"] .data-toggle-meta')?.textContent || ''), { timeout: 30000 });
  let past = await state(page);
  // precondition: the step changed which cells are faded, so the layer rebuilt (a bin with the same cells proves nothing)
  for (let k = 0; k < 6 && past && past.entitiesFaded === live.entitiesFaded; k++) {
    await page.click('#observed-time .ot-back');
    past = await state(page);
  }
  const label = await page.$eval('#observed-time .ot-label', (e) => e.textContent);
  report({ check: 'step-back-redraws-dots', label, live: { entitiesFaded: live?.entitiesFaded, drawnFaded: live?.drawnFaded }, ...past,
    ok: drawnAsBuilt(past) && past.entitiesFaded !== live.entitiesFaded });
  report({ check: 'step-back-renders-a-frame', idleBefore: live?.idle, frameBefore: live?.frame, frameAfter: past?.frame,
    ok: Boolean(live && past) && live.idle === true && past.frame > live.frame });
  report({ check: 'past-header-counts-burning', header: past?.header, expected: past && shown(past.entities - past.entitiesFaded), ok: headerCountsBurning(past) });
} catch (e) {
  report({ check: 'run', error: String(e?.message || e).slice(0, 300), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
