#!/usr/bin/env node
/**
 * qa-legend-captions.mjs — real-browser check: a Layers row's caption has no color swatch (critic 2026-12-07: every caption,
 * a legend entry of color "transparent", showed a faint empty circle beside its text).
 * Run: node scripts/qa-legend-captions.mjs [--url https://musharna.github.io/wildeye/]
 * Opens the Layers panel and turns on layers whose legends hold a caption and color classes. Which entry is a caption comes from
 * each layer's own legend data (dataManager row controls), not from the drawn row. Per layer: every caption entry is drawn with no
 * painted swatch; every color entry keeps a visible swatch painted its color (positive control), and the layer has at least one of
 * each. One JSON line per layer; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
// a land-cover raster (classes from the tiles' palette), a modeled-richness grid and a forest-loss raster: three makers of captions
const LAYERS = ['esri-lulc', 'mammals', 'hansen-loss'];

const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  await page.click('[data-collapse-target="data-panel"]');
  await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 15000 });
  // the rows are drawn only inside an open group: open every group, one at a time (a click re-renders the list)
  await page.waitForFunction(() => document.querySelectorAll('#data-panel .layer-group-head').length > 0, { timeout: 30000 });
  await page.evaluate(() => {
    for (let i = 0; i < 40; i++) {
      const head = document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]');
      if (!head) return;
      head.click();
    }
  });
  await page.waitForFunction(() => !document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]'), { timeout: 15000 });
  for (const id of LAYERS) {
    await page.evaluate((id) => window.__godsEyeView.dataManager.setEnabled(id, true, { origin: 'user' }), id);
    // the row draws its legend once the layer has loaded: wait for as many items as the layer declares
    await page.waitForFunction((id) => {
      const dm = window.__godsEyeView.dataManager;
      const legend = dm._rowControlsFor(id)?.legend || [];
      const row = document.querySelector(`.data-toggle-row[data-layer-id="${id}"]`);
      return legend.length > 0 && row?.querySelectorAll('.data-toggle-legend-item').length === legend.length;
    }, { timeout: 120000, polling: 250 }, id);
    const m = await page.evaluate((id) => {
      const legend = window.__godsEyeView.dataManager._rowControlsFor(id).legend;
      const items = [...document.querySelectorAll(`.data-toggle-row[data-layer-id="${id}"] .data-toggle-legend-item`)];
      const probe = document.createElement('span');
      document.body.appendChild(probe);
      const rgb = (c) => { probe.style.color = ''; probe.style.color = c; return getComputedStyle(probe).color; };
      const rows = legend.map((entry, i) => {
        const sw = items[i]?.querySelector('.data-toggle-legend-swatch');
        const cs = sw && getComputedStyle(sw);
        const box = sw?.getBoundingClientRect();
        // a swatch shows when it has a box and paints something: a fill or the hairline ring
        const painted = Boolean(sw && box.width > 0 && box.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'
          && (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' || cs.boxShadow !== 'none' || parseFloat(cs.borderTopWidth) > 0));
        return { caption: entry.color === 'transparent', text: items[i]?.textContent.slice(0, 40), painted,
          fillMatches: Boolean(sw) && cs.backgroundColor === rgb(entry.color) };
      });
      probe.remove();
      return rows;
    }, id);
    const captions = m.filter((r) => r.caption);
    const colors = m.filter((r) => !r.caption);
    const ok = captions.length > 0 && colors.length > 0
      && captions.every((r) => !r.painted) && colors.every((r) => r.painted && r.fillMatches);
    report(`${id}: no swatch beside a caption; each color entry keeps its swatch`, ok, {
      captions: captions.map((r) => ({ text: r.text, painted: r.painted })),
      colors: { n: colors.length, painted: colors.filter((r) => r.painted).length, fillMatches: colors.filter((r) => r.fillMatches).length },
    });
    await page.evaluate((id) => window.__godsEyeView.dataManager.setEnabled(id, false, { origin: 'user' }), id);
  }
} catch (e) {
  report('run', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, checks: results.length, failed }));
process.exit(results.length === LAYERS.length && !failed ? 0 : 1);
