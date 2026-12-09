#!/usr/bin/env node
/**
 * qa-wlh-names.mjs — names and the records-by-group line read the same everywhere they show (critic 5, 2026-12-08: "eastern gray squirrel"
 * beside "House Sparrow", a bare "slider" for Trachemys scripta, and "other 2.6K" with no Other heading in the list).
 * Run: heavy-run node scripts/qa-wlh-names.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * Desktop 1280x800, real GBIF and iNaturalist. A real click on Central Park (40.7812, -73.9665), What lives here at 10 km:
 *  - every species row's name is in Title Case (gbif.js shownName: each space-separated word starts with a capital, except "of", "the",
 *    "and", "in", "on" and "a" after the first; critic 5 follow-up, 2026-12-08: "Common porecrust" beside "False Parasol"), and
 *    Trachemys scripta's row says "Pond Slider", not "slider";
 *  - the "Records by group" line names only listed groups, and the rest as "in no listed group", never "other N";
 *  - a click on that row maps it: the species panel and its folded pill say "Pond Slider";
 *  - iNaturalist's lowercase "bur oak" is suggested as "Bur Oak", and every suggested common name is in Title Case.
 * Positive control in the same check: at least 10 rows, "House Sparrow" kept with its own capitals, and Sciurus carolinensis's row, which GBIF
 * writes "eastern gray squirrel", shown as "Eastern Gray Squirrel". The rule's checker is itself checked first, on "Chicken of the Woods" and
 * "Red-tailed Hawk" (accepted) and "Common porecrust" (rejected).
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
const GROUP_SHORTS = ['birds', 'mammals', 'reptiles & amphibians', 'fish', 'insects', 'plants', 'fungi & lichens'];
// The Title Case rule as a reader checks it: no word starts with a lowercase letter, except these small words after the first.
const SMALL_WORDS = new Set(['of', 'the', 'and', 'in', 'on', 'a']);
const titleCased = (name) => typeof name === 'string' && name !== '' && name.split(' ').every((word, i) => (i > 0 && SMALL_WORDS.has(word)) || !/^\p{Ll}/u.test(word));
// a positive control for the checker itself: it accepts what the rule writes and rejects the first-letter rule's output
if (!(titleCased('Chicken of the Woods') && titleCased('Red-tailed Hawk') && !titleCased('Common porecrust') && !titleCased('of Mice'))) throw new Error('titleCased is wrong');

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
let failed = 0;
const report = (row) => { if (!row.ok) failed += 1; console.log(JSON.stringify(row)); };

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  const url = new URL(SITE);
  url.hash = HASH;
  await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await page.evaluate(() => {
    if (!window.__godsEyeView.dataManager.setLayerParams('species', { radiusKm: 10, years: 'recent' }, { origin: 'user' })) throw new Error('species params rejected');
    const panel = document.getElementById('species-panel');
    if (panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
  });
  await page.waitForFunction(() => !document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
  await page.click('#species-what-lives-here');
  await page.waitForFunction(() => document.getElementById('species-what-lives-here').getAttribute('aria-pressed') === 'true', { timeout: 15000 });
  const target = await page.evaluate(() => { const r = window.__godsEyeView.viewer.scene.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.click(target.x, target.y);
  // the list settles once every row has its name (a row still looking up has none) or a failure shows
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('#bio-card .bio-card-row')];
    return (rows.length > 0 && rows.every((r) => r.querySelector('.bio-card-row-primary')?.textContent)) || /failed/.test(document.querySelector('#bio-card .bio-card-body > .bio-card-status')?.textContent || '');
  }, { timeout: 120000 });
  const card = await page.evaluate(() => ({
    overview: document.querySelector('#bio-card .bio-card-overview')?.textContent ?? null,
    status: document.querySelector('#bio-card .bio-card-body > .bio-card-status')?.textContent ?? null,
    rows: [...document.querySelectorAll('#bio-card .bio-card-row')].map((r) => ({ name: r.querySelector('.bio-card-row-primary').textContent, latin: r.querySelector('.bio-card-row-secondary').textContent, note: r.querySelector('.bio-card-row-note')?.textContent ?? null })),
  }));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/wlh-names-card.png` });
  const byLatin = (latin) => card.rows.find((r) => r.latin === latin)?.name ?? null;
  const parts = (card.overview || '').replace(/^Records by group: /, '').split(' · ');
  const notGroups = parts.filter((p) => !GROUP_SHORTS.includes(p.replace(/ [\d.]+[KM]?$/, '')));
  const cardChecks = {
    // a row with no common name shows its scientific name as its name and has no second line (detailsCard.js): that name is not cased
    titleCaseOk: card.rows.length > 0 && card.rows.filter((r) => r.latin !== '').every((r) => titleCased(r.name)),
    sliderOk: byLatin('Trachemys scripta') === 'Pond Slider',
    overviewOk: /^Records by group: /.test(card.overview || '') && !parts.some((p) => /^other\b/.test(p)) && notGroups.length === 1 && /^[\d.]+[KM]? in no listed group$/.test(notGroups[0]),
  };
  // GBIF writes "eastern gray squirrel": each word of it capitalized. Positive control: the list is there and an official bird name keeps its capitals
  cardChecks.squirrelOk = byLatin('Sciurus carolinensis') === 'Eastern Gray Squirrel';
  // and a row named only by its scientific name keeps it as written ("Ganoderma resinaceum", not "Ganoderma Resinaceum")
  const cardControl = { rows: card.rows.filter((r) => r.latin !== '').length >= 10, sparrow: byLatin('Passer domesticus') === 'House Sparrow', noFailedNames: card.rows.every((r) => !r.note),
    latinKept: card.rows.filter((r) => r.latin === '').every((r) => !/ \p{Lu}/u.test(r.name)) };
  report({ check: 'Central Park 10 km: one Title Case rule, a specific name for a one-word one, and no "other" group', notTitleCase: card.rows.filter((r) => r.latin !== '' && !titleCased(r.name)).map((r) => r.name), scientificOnly: card.rows.filter((r) => r.latin === '').map((r) => r.name), ...cardChecks, cardControl, overview: card.overview, notGroups, status: card.status, rows: card.rows, ok: Object.values(cardChecks).every(Boolean) && Object.values(cardControl).every(Boolean) });

  // the row maps its species: the panel and its folded pill say the name the row said
  let picked = { panel: null, pill: null, error: null };
  try {
    const clicked = await page.evaluate(() => {
      const row = [...document.querySelectorAll('#bio-card .bio-card-row')].find((r) => r.querySelector('.bio-card-row-secondary').textContent === 'Trachemys scripta');
      if (!row) return false;
      row.click();
      return true;
    });
    if (!clicked) throw new Error('no Trachemys scripta row to click');
    await page.waitForFunction(() => document.getElementById('species-chosen-name').textContent !== '' && window.__godsEyeView.dataManager.getLayerParams('species')?.taxonKey === 2443002, { timeout: 30000 });
    picked.panel = await page.$eval('#species-chosen-name', (e) => e.textContent);
    await page.evaluate(() => {
      const panel = document.getElementById('species-panel');
      if (!panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
    });
    // the folded pill shows the name once the panel has folded and the map is on (speciesPanel.js render)
    await page.waitForFunction(() => document.getElementById('species-panel').classList.contains('collapsed') && document.getElementById('species-header-name').getClientRects().length > 0, { timeout: 30000 });
    picked.pill = await page.$eval('#species-header-name', (e) => ({ text: e.textContent, shown: e.getClientRects().length > 0 }));
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/wlh-names-pill.png` });
  } catch (error) {
    picked.error = String(error?.message || error).slice(0, 200);
  }
  report({ check: 'the row maps its species under the same name in the panel and the folded pill', ...picked, ok: picked.panel === 'Pond Slider' && picked.pill?.text === 'Pond Slider' && picked.pill.shown });

  // iNaturalist's suggestions follow the same rule: it answers q="bur oak" with "bur oak" (live 2026-12-08), beside Title Case names
  let suggest = { items: null, error: null };
  try {
    await page.evaluate(() => {
      const panel = document.getElementById('species-panel');
      if (panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
    });
    await page.waitForFunction(() => !document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
    await page.click('#species-search');
    await page.type('#species-search', 'bur oak');
    await page.waitForFunction(() => [...document.querySelectorAll('.species-suggestion')].some((b) => b.textContent.includes('Quercus macrocarpa')), { timeout: 30000 });
    suggest.items = await page.$$eval('.species-suggestion', (bs) => bs.map((b) => b.textContent));
  } catch (error) {
    suggest.error = String(error?.message || error).slice(0, 200);
  }
  const oak = suggest.items?.find((t) => t.includes('Quercus macrocarpa')) ?? null;
  // positive control: a title-case iNaturalist name is unchanged
  const burnet = suggest.items?.find((t) => t.includes('Quercus × burnetensis')) ?? null;
  // every suggestion with a common name ("Name · Latin (rank)") is in Title Case
  const commons = (suggest.items || []).filter((t) => t.includes(' · ')).map((t) => t.split(' · ')[0]);
  report({ check: 'iNaturalist suggestions: "bur oak" shows as "Bur Oak", every common name in Title Case', oak, burnet, notTitleCase: commons.filter((n) => !titleCased(n)), items: suggest.items, error: suggest.error,
    ok: oak?.startsWith('Bur Oak · ') === true && burnet?.startsWith('Burnet Oak · ') === true && commons.length >= 2 && commons.every(titleCased) });
} catch (e) {
  report({ check: 'run', error: String(e?.stack || e).slice(0, 400), ok: false });
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
