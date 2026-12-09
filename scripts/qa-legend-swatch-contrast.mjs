#!/usr/bin/env node
/**
 * qa-legend-swatch-contrast.mjs — real-browser check: every legend swatch in the Layers panel shows against the panel, at 1.5:1 or more by
 * its fill or by its edge (critic 2026-12-08: Esri land cover's "Snow or ice" dot was invisible on the panel, its 0.12 ring 1.2:1).
 * Run: heavy-run node scripts/qa-legend-swatch-contrast.mjs [--url https://musharna.github.io/wildeye/] [--layers esri-lulc,fires,hotspots]
 *      [--shots <dir>]
 * Opens the Layers panel and turns on layers whose legends hold light classes: land cover (Snow or ice), active fires (the < 10 MW yellow)
 * and hotspots (a dashed light gray). Per drawn swatch: the panel behind it is the swatch's ancestors' backgrounds composited from the page
 * down; the fill is its computed background color (or the first color of a gradient), the edge its box-shadow ring or border, each
 * composited over that panel. A swatch passes when the better of the two is at least 1.5:1. Positive control in the same check: the layer
 * draws a swatch for every color entry its legend declares and at least one fill clears 1.5:1 by itself, so the measure sees a visible
 * swatch as visible. Also per layer: every swatch has the same edge (critic 2026-12-08: an edge only on fills under a contrast cutoff
 * read as random on the hotspots legend, and Clouds at 1.58:1 got none) and is at least MIN_SIZE px across (critic 2026-12-08: the fires
 * swatches at 6 px made 50–250 MW red and 250+ MW maroon hard to tell apart). Also prints, unjudged, every layer's legend colors readable without turning it on, as a survey. --shots <dir> saves each
 * measured row's legend.
 * One JSON line per layer; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const LAYERS = arg('--layers', 'esri-lulc,fires,hotspots').split(',');
const MIN = 1.5;
const MIN_SIZE = 8;
const SHOTS = arg('--shots', null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };

// Runs in the page: color math on computed styles. Kept as a string-free function so puppeteer serializes it with page.evaluate.
function measure(id, MIN) {
  const parse = (s) => {
    const m = /rgba?\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\s*\)/.exec(s || '');
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])] : null;
  };
  const over = ([r, g, b, a], under) => [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
  const lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const ratio = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
  const panelBehind = (el) => {
    const chain = [];
    for (let e = el.parentElement; e; e = e.parentElement) chain.unshift(e);
    let under = [255, 255, 255];
    for (const e of chain) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c[3] > 0) under = over(c, under); }
    return under;
  };
  const legend = window.__godsEyeView.dataManager._rowControlsFor(id)?.legend || [];
  const items = [...document.querySelectorAll(`.data-toggle-row[data-layer-id="${id}"] .data-toggle-legend-item`)];
  return legend.map((entry, i) => {
    const sw = items[i]?.querySelector('.data-toggle-legend-swatch');
    if (entry.color === 'transparent') return null;
    if (!sw) return { label: entry.label, color: entry.color, drawn: false, ok: false };
    const cs = getComputedStyle(sw);
    const box = sw.getBoundingClientRect();
    const panel = panelBehind(sw);
    const fillColor = parse(cs.backgroundColor)?.[3] > 0 ? parse(cs.backgroundColor) : parse(/rgba?\([^)]*\)/.exec(cs.backgroundImage)?.[0]);
    const fill = fillColor ? ratio(over(fillColor, panel), panel) : 1;
    const shadow = cs.boxShadow !== 'none' ? parse(cs.boxShadow) : null;
    const border = parseFloat(cs.borderTopWidth) > 0 ? parse(cs.borderTopColor) : null;
    const edge = Math.max(shadow ? ratio(over(shadow, panel), panel) : 1, border ? ratio(over(border, panel), panel) : 1);
    const r2 = (x) => Math.round(x * 100) / 100;
    return { label: String(entry.label).slice(0, 30), color: entry.color, drawn: box.width > 0 && box.height > 0, panel: panel.map(Math.round), fill: r2(fill), edge: r2(edge), ring: cs.boxShadow, size: r2(Math.min(box.width, box.height)), ok: box.width > 0 && Math.max(fill, edge) >= MIN };
  }).filter(Boolean);
}

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900, deviceScaleFactor: 2 });
  await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
  await bootSettled(page);
  // survey, unjudged: the legends a layer gives before it is on (most need their data first, so this is a floor, not a census)
  const survey = await page.evaluate(() => {
    const dm = window.__godsEyeView.dataManager;
    const out = {};
    for (const id of dm.layers.keys()) {
      const colors = (dm._rowControlsFor(id)?.legend || []).map((e) => e.color).filter((c) => c && c !== 'transparent');
      if (colors.length) out[id] = colors;
    }
    return out;
  });
  console.log(JSON.stringify({ survey: true, layers: Object.keys(survey).length, colors: survey }));
  await page.click('[data-collapse-target="data-panel"]');
  await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 15000 });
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
    try {
      await page.evaluate((id) => window.__godsEyeView.dataManager.setEnabled(id, true, { origin: 'user' }), id);
      await page.waitForFunction((id) => {
        const legend = window.__godsEyeView.dataManager._rowControlsFor(id)?.legend || [];
        const row = document.querySelector(`.data-toggle-row[data-layer-id="${id}"]`);
        return legend.some((e) => e.color !== 'transparent') && row?.querySelectorAll('.data-toggle-legend-item').length === legend.length;
      }, { timeout: 120000, polling: 250 }, id);
      const swatches = await page.evaluate(measure, id, MIN);
      if (SHOTS) await (await page.$(`.data-toggle-row[data-layer-id="${id}"]`)).screenshot({ path: `${SHOTS}/legend-${id}.png` });
      const fails = swatches.filter((s) => !s.ok);
      const control = swatches.length > 0 && swatches.every((s) => s.drawn) && swatches.some((s) => s.fill >= MIN);
      const rings = [...new Set(swatches.map((s) => s.ring))];
      const small = swatches.filter((s) => s.size < MIN_SIZE).map((s) => [s.label, s.size]);
      report(`${id}: every legend swatch shows on the panel (fill or edge >= ${MIN}:1), all with one edge, each >= ${MIN_SIZE} px`,
        control && fails.length === 0 && rings.length === 1 && small.length === 0, {
          n: swatches.length, control, fails, rings, small, lightest: [...swatches].sort((a, b) => a.fill - b.fill).slice(0, 3),
        });
      await page.evaluate((id) => window.__godsEyeView.dataManager.setEnabled(id, false, { origin: 'user' }), id);
    } catch (e) {
      report(`${id}: run`, false, { error: String(e?.message || e).slice(0, 300) });
    }
  }
} catch (e) {
  report('run', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, checks: results.length, failed }));
process.exit(results.length === LAYERS.length && !failed ? 0 : 1);
