#!/usr/bin/env node
/**
 * qa-species-phone.mjs — real-browser check: on a portrait phone, mapping a species folds the SPECIES panel off the globe; on a desktop it stays.
 *   node scripts/qa-species-phone.mjs [--url https://musharna.github.io/wildeye/]
 * The open panel covered the top half of a 390x844 globe, red maple's eastern US records included (critic 2026-12-05, src/bio/phoneFold.js).
 * Folded, the header pill carries the record-count legend (5 classes, on screen, clear of its + button) while mapped: the legend inside
 * went with the panel and the map read as a beige blob (critic 2026-12-05). Open on the desktop, the chosen species shows its scientific
 * name and the header legend is hidden.
 * Folded (the phone's own fold; the desktop's folded by its button), the pill names the species and its legend labels and the name hold 4.5:1
 * over the navy band they are drawn on (critic 2026-12-07: dark labels on the band, and no name for the orange dots). Measured as
 * qa-species.mjs contrast does: the text made transparent, the page captured, the text colour composited over each pixel under its line
 * boxes, the lowest ratio kept. Positive control in the same measurement: each label at 0.3 alpha over the same pixels is under 4.5:1.
 * Drives the real search (iNaturalist suggest, GBIF match). One JSON line per check; exits 1 when any fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const results = [];
const report = (check, ok, detail = {}) => { const row = { check, ...detail, ok }; results.push(row); console.log(JSON.stringify(row)); };
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
const PILL_TEXT = '#species-header-legend .species-legend-label, #species-header-name';

/** The folded pill: its name, and the worst contrast of every label and the name over the pixels under them (and of the 0.3-alpha control). */
async function measurePill(page) {
  const items = await page.evaluate((selector) => {
    const pill = document.querySelector('#species-panel .species-panel-inner').getBoundingClientRect();
    const btn = document.querySelector('#species-panel .panel-collapse-btn').getBoundingClientRect();
    const nameEl = document.getElementById('species-header-name');
    const nb = nameEl?.getBoundingClientRect();
    const name = { present: Boolean(nameEl), text: nameEl?.textContent ?? null, shown: Boolean(nb && nb.width > 0 && nb.height > 0),
      inPill: Boolean(nb) && nb.top >= pill.top && nb.bottom <= pill.bottom && nb.left >= pill.left, clearOfButton: Boolean(nb) && nb.right <= btn.left,
      title: document.querySelector('#species-panel .panel-title')?.getBoundingClientRect().width > 0 ? 'shown' : 'hidden' };
    const texts = [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length && e.textContent.trim()).map((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      const color = (getComputedStyle(e).color.match(/[\d.]+/g) || []).map(Number);
      return { text: e.textContent, color, rects: [...range.getClientRects()].map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })) };
    });
    return { name, texts };
  }, PILL_TEXT);
  await page.evaluate((selector) => { const st = document.createElement('style'); st.id = 'qa-pill-hide-text'; st.textContent = `${selector.split(', ').map((x) => `${x}, ${x} *`).join(', ')} { color: transparent !important; -webkit-text-fill-color: transparent !important; transition: none !important; }`; document.head.appendChild(st); }, PILL_TEXT);
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
  const png = await page.screenshot({ encoding: 'base64' });
  await page.evaluate(() => document.getElementById('qa-pill-hide-text')?.remove());
  const measured = await page.evaluate(async (png, texts) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width; canvas.height = img.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const { data } = ctx.getImageData(0, 0, img.width, img.height);
    const scale = img.width / innerWidth;
    const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    const worst = (rgb, alpha, rects) => {
      let min = null;
      let pixels = 0;
      for (const r of rects) for (let y = Math.ceil(r.top * scale); y < Math.floor(r.bottom * scale); y += 1) for (let x = Math.ceil(r.left * scale); x < Math.floor(r.right * scale); x += 1) {
        const i = (y * img.width + x) * 4;
        const bg = [data[i], data[i + 1], data[i + 2]];
        const fg = rgb.map((c, k) => alpha * c + (1 - alpha) * bg[k]);
        const [a, b] = [lum(...fg), lum(...bg)];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        pixels += 1;
        if (min === null || ratio < min) min = ratio;
      }
      return { ratio: min === null ? null : +min.toFixed(2), pixels };
    };
    return texts.map((t) => ({ text: t.text, color: t.color.slice(0, 3), ...worst(t.color.slice(0, 3), t.color[3] ?? 1, t.rects), control: worst(t.color.slice(0, 3), 0.3, t.rects).ratio }));
  }, png, items.texts);
  const contrastOk = measured.length >= 5 && measured.every((m) => m.pixels > 0 && m.ratio >= 4.5) && measured.every((m) => m.control !== null && m.control < 4.5);
  return { name: items.name, contrast: measured, contrastOk };
}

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
    // the folded pill: the desktop is folded by its own button here
    if (!phone) {
      await page.click('#species-panel .panel-collapse-btn');
      await page.waitForFunction(() => document.getElementById('species-panel').classList.contains('collapsed') && document.getElementById('species-header-legend')?.getBoundingClientRect().width > 0, { timeout: 10000 });
    }
    // measured once the pill's box and the band behind its text hold still for 10 frames: folding animates the panel, and a first branch run on
    // the merged build read 1.2:1 at 1400x900, its text rects taken over the page behind a pill still moving (the screenshot showed it whole)
    await page.waitForFunction(() => {
      const r = document.querySelector('#species-panel .panel-header').getBoundingClientRect();
      const t = document.getElementById('species-header-legend').getBoundingClientRect();
      const key = [r.left, r.top, r.width, r.height, t.left, t.width].map(Math.round).join();
      window.__qaPillRest = window.__qaPillRest?.key === key ? { key, n: window.__qaPillRest.n + 1 } : { key, n: 0 };
      return window.__qaPillRest.n >= 10;
    }, { polling: 'raf', timeout: 10000 });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/pill-${w}x${h}.png`, clip: { x: 0, y: 0, width: w, height: Math.min(h, 360) } });
    const pill = await measurePill(page);
    const nameOk = pill.name.shown && /maple/i.test(pill.name.text || '') && pill.name.inPill && pill.name.clearOfButton;
    report(`${w}x${h}: the folded pill names the species and its labels hold 4.5:1 on the band`, nameOk && pill.contrastOk, { ...pill, nameOk });
    await page.close();
  }
} finally {
  await browser.close();
}
process.exit(results.length === 4 && results.every((r) => r.ok) ? 0 : 1);
