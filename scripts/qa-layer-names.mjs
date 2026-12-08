#!/usr/bin/env node
/**
 * qa-layer-names.mjs — the layers name a species the way the species panel does: its common name in Title Case (textCase.js titleCaseName;
 * 2026-12-08, the Wildlife sightings popup said "Blue whale" while the species panel said "Red Maple"), and a scientific name as written.
 * Run: heavy-run node scripts/qa-layer-names.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * Desktop 1280x800, the live data files. Checks:
 *  - Wildlife sightings: a sighting whose file name has a lowercase word ("Blue whale") is selected and its details card opens; the card's
 *    name is that name in Title Case, and the scientific name beside it in the same card is the file's, lowercase epithet kept;
 *  - Acoustic detections (OTN) and Whale detections (NOAA PACM): every species chip and swatched legend entry is in Title Case (the files
 *    write "american eel", "right whale"); positive control in the same check: at least 3 species and the caption ("dot = ...") as written.
 * The rule's checker is itself checked first: "Chicken of the Woods" and "Red-tailed Hawk" pass, "Blue whale" and "american eel" fail.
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
// The Title Case rule as a reader checks it: no word starts with a lowercase letter, except these small words after the first.
// Written apart from titleCaseName (src/data/textCase.js) on purpose: a check that called the rule under test would pass whatever the rule
// wrote. Keep its small words in step with SMALL_WORDS there (qa-wlh-names.mjs has the same predicate); the self-check below fails loudly
// on a checker that drifts from the cases it pins.
const SMALL_WORDS = new Set(['of', 'the', 'and', 'in', 'on', 'a']);
const titleCased = (name) => typeof name === 'string' && name !== '' && name.split(' ').every((word, i) => (i > 0 && SMALL_WORDS.has(word)) || !/^\p{Ll}/u.test(word));
if (!(titleCased('Chicken of the Woods') && titleCased('Red-tailed Hawk') && !titleCased('Blue whale') && !titleCased('american eel'))) throw new Error('titleCased is wrong');
// a binomial as written: a capital genus, then a lowercase epithet
const binomial = /^\p{Lu}\p{Ll}+ \p{Ll}/u;

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed += 1; console.log(JSON.stringify(row)); };

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);

  // 1. a Wildlife sightings popup
  let popup = { error: null };
  try {
    await page.evaluate(() => window.__godsEyeView.dataManager.setEnabled('occurrences', true, { origin: 'user' }));
    const dsHas = () => {
      const v = window.__godsEyeView.viewer;
      for (let i = 0; i < v.dataSources.length; i += 1) if (v.dataSources.get(i).name === 'occurrences' && v.dataSources.get(i).entities.values.length > 0) return true;
      return false;
    };
    await page.waitForFunction(dsHas, { timeout: 120000 });
    popup.file = await page.evaluate(() => {
      const v = window.__godsEyeView.viewer;
      let ds = null;
      for (let i = 0; i < v.dataSources.length; i += 1) if (v.dataSources.get(i).name === 'occurrences') ds = v.dataSources.get(i);
      const time = v.clock.currentTime;
      const props = (e) => ({ name: e.properties.name?.getValue(time), sci: e.properties.sci?.getValue(time) });
      // a GBIF sighting named in sentence case by its file ("Blue whale"), with a binomial for its scientific name
      const entity = ds.entities.values.find((e) => { const p = props(e); return p.name !== p.sci && / \p{Ll}/u.test(p.name) && /^\p{Lu}\p{Ll}+ \p{Ll}+$/u.test(p.sci || ''); });
      if (!entity) return null;
      v.selectedEntity = entity;
      return { id: entity.id, ...props(entity) };
    });
    if (!popup.file) throw new Error('no sighting with a sentence-case name in the file');
    await page.waitForFunction(() => { const el = document.getElementById('bio-card'); return el && !el.hidden && el.querySelector('.bio-card-body b'); }, { timeout: 30000 });
    popup.card = await page.evaluate(() => {
      const body = document.querySelector('#bio-card .bio-card-body');
      return { bold: body.querySelector('b').textContent, italic: body.querySelector('i')?.textContent ?? null };
    });
    if (SHOTS) {
      const box = await page.evaluate(() => { const r = document.getElementById('bio-card').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: Math.min(r.height, 260) }; });
      await page.screenshot({ path: `${SHOTS}/layer-names-popup.png`, clip: box });
    }
  } catch (error) {
    popup.error = String(error?.message || error).slice(0, 300);
  }
  // the card's bold line is the layer's icon then the name
  const shownName = popup.card?.bold.replace(/^[^\p{L}]*/u, '') ?? null;
  const popupChecks = {
    titleCase: titleCased(shownName),
    sameName: shownName !== null && shownName.toLowerCase() === popup.file?.name.toLowerCase(),
    // positive control: the scientific name in the same card is the file's, its lowercase epithet kept
    sciKept: popup.card?.italic === popup.file?.sci && binomial.test(popup.card?.italic ?? ''),
  };
  report({ check: 'Wildlife sightings popup: the common name in Title Case, the scientific name as written', ...popupChecks, file: popup.file, shown: shownName, card: popup.card, error: popup.error, ok: Object.values(popupChecks).every(Boolean) });

  // 2. legends and chips of two layers whose files write their species in lowercase
  await page.evaluate(() => { if (document.getElementById('data-panel').classList.contains('collapsed')) document.querySelector('[data-collapse-target="data-panel"]').click(); });
  await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed') && document.querySelectorAll('#data-panel .layer-group-head').length > 0, { timeout: 30000 });
  // one group at a time, found again after each click: opening a group re-renders the list (qa-compare-fit)
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      const head = document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]');
      if (!head) return;
      head.click();
    }
  });
  for (const [id, title] of [['otn', 'Acoustic detections (OTN)'], ['cetaceans', 'Whale detections (NOAA PACM)']]) {
    let got = { error: null };
    try {
      await page.evaluate((layerId) => window.__godsEyeView.dataManager.setEnabled(layerId, true, { origin: 'user' }), id);
      await page.waitForFunction((layerId) => document.querySelectorAll(`[data-layer-id="${layerId}"] .data-toggle-legend-swatch`).length > 0, { timeout: 120000 }, id);
      got = await page.evaluate((layerId) => {
        const row = document.querySelector(`[data-layer-id="${layerId}"]`);
        row.scrollIntoView({ block: 'center' });
        const items = [...row.querySelectorAll('.data-toggle-legend-item')].map((e) => ({ text: e.lastElementChild?.textContent ?? e.textContent, swatch: Boolean(e.querySelector('.data-toggle-legend-swatch')) }));
        return { chips: [...row.querySelectorAll('.data-toggle-chip')].map((c) => c.textContent), species: items.filter((i) => i.swatch).map((i) => i.text), captions: items.filter((i) => !i.swatch).map((i) => i.text), error: null };
      }, id);
      if (SHOTS) {
        const box = await page.evaluate((layerId) => { const r = document.querySelector(`[data-layer-id="${layerId}"]`).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }, id);
        await page.screenshot({ path: `${SHOTS}/layer-names-${id}.png`, clip: box });
      }
    } catch (error) {
      got.error = String(error?.message || error).slice(0, 300);
    }
    // a legend entry is "<name> <count>"; the count is a number, possibly shortened ("2.6K")
    const names = (got.species || []).map((t) => t.replace(/ [\d.,]+[KM]?$/, ''));
    const checks = { chipsTitleCase: (got.chips || []).length > 0 && got.chips.every(titleCased), legendTitleCase: names.length > 0 && names.every(titleCased) };
    // positive controls: the lists are there, and the caption, which is not a name, is as written
    const control = { species: names.length >= 3, caption: (got.captions || []).some((c) => c.startsWith('dot = ')) };
    report({ check: `${title}: species chips and legend in Title Case`, ...checks, control, notTitleCase: [...(got.chips || []), ...names].filter((n) => !titleCased(n)), chips: got.chips, legend: names, captions: got.captions, error: got.error,
      ok: Object.values(checks).every(Boolean) && Object.values(control).every(Boolean) });
  }
} catch (e) {
  report({ check: 'run', error: String(e?.stack || e).slice(0, 400), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
