#!/usr/bin/env node
/**
 * qa-species-phone.mjs — real-browser check: on a portrait phone, mapping a species folds the SPECIES panel off the globe; on a desktop it stays.
 *   node scripts/qa-species-phone.mjs [--url https://musharna.github.io/wildeye/]
 * The open panel covered the top half of a 390x844 globe, red maple's eastern US records included (critic 2026-12-05, src/bio/phoneFold.js).
 * Folded, the header pill carries the record-count legend (5 classes, on screen, clear of its + button) while mapped: the legend inside
 * went with the panel and the map read as a beige blob (critic 2026-12-05). Open on the desktop, the chosen species shows its scientific
 * name and the header legend is hidden.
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
        latin: (() => { const e = document.getElementById('species-chosen-latin'); return e && e.getBoundingClientRect().width > 0 ? e.textContent : null; })(),
        // the Latin name on the common name's line takes the width left before the switch; the switch keeps its own width (review #220)
        row: (() => {
          const box = (id) => { const x = document.getElementById(id).getBoundingClientRect(); return { left: x.left, right: x.right, top: x.top, bottom: x.bottom, width: x.width }; };
          const sw = document.getElementById('species-toggle');
          const name = box('species-chosen-name'), latin = box('species-chosen-latin'), toggle = box('species-toggle');
          // its own width: a clone outside any flex row, transitions off (.scene-btn animates every property)
          const twin = sw.cloneNode(true); twin.removeAttribute('id');
          Object.assign(twin.style, { position: 'absolute', visibility: 'hidden', flex: 'none', transition: 'none', left: '0', top: '0' });
          document.getElementById('species-panel').appendChild(twin); const natural = twin.getBoundingClientRect().width; twin.remove();
          const le = document.getElementById('species-chosen-latin');
          return { name, latin, toggle, natural, toggleText: sw.textContent, toggleClipped: sw.scrollWidth > sw.clientWidth + 1, latinClipped: le.scrollWidth > le.clientWidth + 1, toggleCss: getComputedStyle(sw).flex + ' / ' + getComputedStyle(sw).minWidth };
        })(),
        headLegend: (() => {
          const e = document.getElementById('species-header-legend');
          if (!e) return { shown: false, missing: true };
          const b = e.getBoundingClientRect();
          const btn = panel.querySelector('.panel-collapse-btn').getBoundingClientRect();
          const items = [...e.querySelectorAll('.species-legend-class')].filter((li) => li.getBoundingClientRect().width > 0);
          return { shown: b.width > 0 && b.height > 0, classes: items.length, onScreen: b.left >= 0 && b.right <= innerWidth,
            inPill: b.top >= r.top && b.bottom <= r.bottom, clearOfButton: b.right <= btn.left, label: e.querySelector('ol')?.getAttribute('aria-label') ?? null };
        })(),
        // the tapped suggestion is removed when the choice lands, so focus must be put somewhere, not left on the page body (review #201)
        focus: a === document.body ? 'body' : a?.matches?.('#species-panel .panel-collapse-btn') ? 'panel-pill' : (a?.id || a?.className || a?.tagName || null) };
    });
    // one line: name, then Latin, then the switch at its own width, the Latin name running up to the switch's gap (8 px)
    const rowOk = (r) => Boolean(r) && r.latin.top < r.name.bottom && r.toggle.top < r.name.bottom && r.latin.left >= r.name.right
      && r.toggle.width <= r.natural + 1 && !r.toggleClipped && r.toggle.left - r.latin.right <= 9;
    // folded, the panel is its header pill: it ends in the top fifth, clear of the globe, with focus on the pill's open button
    const legendOk = m.headLegend.shown && m.headLegend.classes === 5 && m.headLegend.onScreen && m.headLegend.inPill && m.headLegend.clearOfButton && m.headLegend.label === 'Records per circle';
    const ok = phone
      ? m.collapsed && m.panelBottom < m.vh * 0.2 && m.focus === 'panel-pill' && legendOk
      : !m.collapsed && !m.headLegend.shown && m.latin === 'Acer rubrum' && rowOk(m.row);
    report(`${w}x${h}: ${phone ? 'species mapped folds the panel, its legend in the pill' : 'species mapped leaves the panel open, scientific name shown'}`, ok, m);
    await page.close();
  }
} finally {
  await browser.close();
}
process.exit(results.length === 2 && results.every((r) => r.ok) ? 0 : 1);
