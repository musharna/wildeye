#!/usr/bin/env node
/**
 * qa-species-phone.mjs — real-browser check: on a portrait phone, mapping a species folds the SPECIES panel off the globe; on a desktop it stays.
 *   node scripts/qa-species-phone.mjs [--url https://musharna.github.io/wildeye/]
 * The open panel covered the top half of a 390x844 globe, red maple's eastern US records included (critic 2026-12-05, src/bio/phoneFold.js).
 * Drives the real search (iNaturalist suggest, GBIF match). One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };

const browser = await puppeteer.launch({ headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'] });
try {
  // the desktop is the positive control: the same pick there leaves the panel open
  for (const [w, h, phone] of [[390, 844, true], [1400, 900, false]]) {
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, isMobile: phone, hasTouch: phone, deviceScaleFactor: 1 });
    await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await bootSettled(page);
    await page.evaluate(() => {
      const panel = document.getElementById('species-panel');
      if (panel.classList.contains('collapsed')) panel.querySelector('[data-collapse-target="species-panel"]').click();
    });
    await page.waitForFunction(() => !document.getElementById('species-panel').classList.contains('collapsed'), { timeout: 10000 });
    await page.click('#species-search');
    await page.type('#species-search', 'red maple', { delay: 30 });
    // the list of the whole query, not of a partial one a stalled keystroke rendered (src/qaSuggestionWaits.test.mjs)
    await page.waitForFunction((q) => {
      const list = document.getElementById('species-suggestions');
      return !list.hidden && list.dataset.query === q && Boolean(list.querySelector('button'));
    }, { timeout: 30000 }, 'red maple');
    await page.click('#species-suggestions button');
    await page.waitForFunction(() => window.__godsEyeView.dataManager.isEnabled('species')
      && /maple/i.test(document.getElementById('species-chosen-name')?.textContent || ''), { timeout: 45000 });
    await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
    const m = await page.evaluate(() => {
      const panel = document.getElementById('species-panel');
      const r = panel.getBoundingClientRect();
      const a = document.activeElement;
      return { collapsed: panel.classList.contains('collapsed'), panelBottom: Math.round(r.bottom), vh: innerHeight,
        chosen: document.getElementById('species-chosen-name').textContent,
        // the tapped suggestion is removed when the choice lands, so focus must be put somewhere, not left on the page body (review #201)
        focus: a === document.body ? 'body' : a?.matches?.('#species-panel .panel-collapse-btn') ? 'panel-pill' : (a?.id || a?.className || a?.tagName || null) };
    });
    // folded, the panel is its header pill: it ends in the top fifth, clear of the globe, with focus on the pill's open button
    const ok = phone ? m.collapsed && m.panelBottom < m.vh * 0.2 && m.focus === 'panel-pill' : !m.collapsed;
    report(`${w}x${h}: ${phone ? 'species mapped folds the panel' : 'species mapped leaves the panel open'}`, ok, m);
    await page.close();
  }
} finally {
  await browser.close();
}
process.exit(results.length === 2 && results.every((r) => r.ok) ? 0 : 1);
