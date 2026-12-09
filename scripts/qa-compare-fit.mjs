#!/usr/bin/env node
/**
 * qa-compare-fit.mjs — the open Compare panel fits the screen, phone to desktop (critic 2026-12-05: on a 390 px phone it
 * ran off both edges, the left picker read "y)" and ✕ was off-screen).
 * Run: heavy-run node scripts/qa-compare-fit.mjs [--url https://musharna.github.io/wildeye/]
 * One JSON line per viewport; exits 1 when any fails. Per viewport: land cover on, tap Compare; every part of the panel
 * lies inside the viewport, each picker is wide enough to read, each date is shown, ✕ is the element under its own
 * center, and tapping it ends compare (the panel works, not only fits). Each picker and date is the element under its own
 * center: at 1440 px with the Layers panel open, that panel hid the left picker and its date (critic 2026-12-05). Both
 * sides here are yearly land cover, so both dates read as a year (MODIS said "2024-01-01" beside Esri's "2025").
 * Critic 2026-12-07: Esri land cover opened against GEDI forest biomass dated 2019-04-18, turning a layer on unannounced;
 * the pickers were a flat list cut to "Land cover 10 m (E" on a phone; the divider ran through every gap in the chrome.
 * So also: the pill opens Esri land cover against MODIS land cover and the panel says it turned the right side on; each
 * picker groups its options under the Layers panel's group labels, in that order; each chosen name showed at least
 * 0.75 of its width; and the divider's box crosses no painted box of the fixed chrome (found on the page, not the app's
 * list).
 * Critic 5: that floor let "Land cover 10 m (Esri/Impact Observatory, y" pass on a 390 px phone (0.87 of the name, measured on the live site), and a cut
 * name does not read as a name. So each chosen name must now show whole (`whole`), and every drape's name must fit whole in
 * at most MAX_LINES lines at the width the picker has (`allNames`: a name chosen later is drawn in the same box).
 * --shots <dir> saves the open panel at phone-390.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const SITE = argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'https://musharna.github.io/wildeye/';
const LAYER = 'esri-lulc';
const PARTNER = 'gibs-landcover';
const MIN_PICKER = 90; // px: a few words of the layer's name
const MAX_LINES = 2; // a wrapped name: two lines read as a name, a third crowds the globe
const SHOTS = argv.includes('--shots') ? argv[argv.indexOf('--shots') + 1] : null;
if (SHOTS) (await import('node:fs')).mkdirSync(SHOTS, { recursive: true });
// the Layers panel's groups, read from its source: the pickers' optgroups are checked against these labels
const { LAYER_GROUPS } = await import('../src/data/layerGroups.js');
const VIEWPORTS = [
  { name: 'phone-390', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'phone-360', width: 360, height: 740, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
  { name: 'tablet-768', width: 768, height: 1024, isMobile: true, hasTouch: true },
  { name: 'desktop-1440', width: 1440, height: 900 },
  // 760 px: a 900 px screen less the browser's chrome, where the open panel comes down past the bar's top
  { name: 'desktop-1440x760-layers-open', width: 1440, height: 760, layersOpen: true, pastBar: true },
  // the open Layers panel spans a phone's width: the divider must start below it
  { name: 'phone-390-layers-open', width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2, layersOpen: true },
];
// The divider's box against the page's chrome, whatever it is: every visible box that paints (a background or a border)
// and is fixed or inside something fixed. A transparent fixed wrapper (the left stack runs the screen's height) is not
// chrome; the panels inside it are. Returns the names of those the divider overlaps. Evaluated in the page.
const dividerCrossings = () => {
  const d = document.getElementById('compare-divider');
  const db = d.getBoundingClientRect();
  const inFixed = (e) => { for (let a = e; a && a !== document.body; a = a.parentElement) if (getComputedStyle(a).position === 'fixed') return true; return false; };
  const opaque = (c) => !/^(transparent|rgba\(.*,\s*0\))$/.test(c);
  return [...document.body.querySelectorAll('*')].filter((e) => {
    if (e === d || e.contains(d)) return false;
    const cs = getComputedStyle(e);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return false;
    const paints = opaque(cs.backgroundColor) || cs.backgroundImage !== 'none' || (parseFloat(cs.borderTopWidth) > 0 && opaque(cs.borderTopColor));
    if (!paints || !inFixed(e)) return false;
    // what shows of it: a group scrolled out of the open Layers list is clipped by the list
    const b = e.getBoundingClientRect();
    let [l, t, r, btm] = [b.left, b.top, b.right, b.bottom];
    for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) {
      if (getComputedStyle(a).overflow === 'visible') continue;
      const c = a.getBoundingClientRect();
      [l, t, r, btm] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(r, c.right), Math.min(btm, c.bottom)];
    }
    return r > l && btm > t && l < db.right && r > db.left && t < db.bottom && btm > db.top;
  }).map((e) => e.id || String(e.className) || e.tagName).slice(0, 12);
};

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
let failed = 0;
try {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : null;
  for (const vp of VIEWPORTS.filter((v) => !only || v.name === only)) {
    const page = await browser.newPage();
    await page.setViewport(vp);
    try {
      await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
      await bootSettled(page);
      if (vp.layersOpen && await page.evaluate(() => document.getElementById('data-panel').classList.contains('collapsed'))) {
        await page.click('[data-collapse-target="data-panel"]');
        await page.waitForFunction(() => !document.getElementById('data-panel').classList.contains('collapsed'), { timeout: 15000 });
      }
      // the critic's panel reached the bottom of the screen with its groups open; at boot they are shut and it is short
      // one at a time, found again after each click: opening a group re-renders the list, detaching the heads found before it
      if (vp.layersOpen) await page.waitForFunction(() => document.querySelectorAll('#data-panel .layer-group-head').length > 0, { timeout: 30000 });
      if (vp.layersOpen) await page.evaluate(() => {
        for (let i = 0; i < 40; i++) {
          const head = document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]');
          if (!head) return;
          head.click();
        }
      });
      if (vp.layersOpen) await page.waitForFunction(() => !document.querySelector('#data-panel .layer-group-head[aria-expanded="false"]'), { timeout: 15000 });
      await page.evaluate((id) => window.__godsEyeView.dataManager.setEnabled(id, true, { origin: 'user' }), LAYER);
      await page.waitForFunction(() => document.getElementById('compare-toggle')?.getAttribute('aria-disabled') === 'false', { timeout: 120000 });
      await page.evaluate(() => document.getElementById('compare-toggle').click());
      await page.waitForFunction(() => window.__godsEyeView.compare?.getState() && getComputedStyle(document.getElementById('compare-panel')).display !== 'none', { timeout: 120000 });
      // the dates fill in once each side has drawn
      await page.waitForFunction(() => [...document.querySelectorAll('#compare-panel [class$="-date"]')].every((d) => d.textContent && d.textContent !== 'no date'), { timeout: 60000 }).catch(() => {});
      // the case under test needs the open panel down past the bar's top; the panel's layout settles after the groups open
      if (vp.pastBar) await page.waitForFunction(() => document.getElementById('data-panel').getBoundingClientRect().bottom > document.getElementById('compare-panel').getBoundingClientRect().top, { timeout: 30000 }).catch(() => {});
      // the divider is placed a frame after the layout moves: wait for it to clear the chrome (it never does on the old site)
      await page.waitForFunction(`(${dividerCrossings})().length === 0`, { timeout: 10000 }).catch(() => {});
      const crossings = await page.evaluate(`(${dividerCrossings})()`);
      if (SHOTS && vp.name === 'phone-390') await page.screenshot({ path: `${SHOTS}/compare_${vp.name}.png` });
      const m = await page.evaluate((groups, MAX_LINES) => {
        // one basis for both edges: the layout viewport, less any scrollbar (review #208)
        const vw = document.documentElement.clientWidth;
        const vh = document.documentElement.clientHeight;
        const rect = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width) }; };
        const panel = document.getElementById('compare-panel');
        const parts = [panel, ...panel.querySelectorAll('select, button, [class$="-date"], .cmp-note')];
        const out = parts.filter((e) => { const b = e.getBoundingClientRect(); return b.left < 0 || b.right > vw || b.top < 0 || b.bottom > vh; }).map((e) => e.className || e.id);
        const close = panel.querySelector('.cmp-close');
        const c = close.getBoundingClientRect();
        const hit = document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2);
        return {
          vw, panel: rect(panel), out,
          pickers: [...panel.querySelectorAll('select')].map((s) => rect(s).w),
          dates: [...panel.querySelectorAll('[class$="-date"]')].map((d) => ({ text: d.textContent, w: rect(d).w })),
          closeHit: hit === close || close.contains(hit),
          covered: [...panel.querySelectorAll('select, [class$="-date"]')].filter((e) => {
            // both ends and the middle: the open Layers panel hid only the left picker's first 45 px at 1440
            const b = e.getBoundingClientRect();
            return [b.left + 4, b.left + b.width / 2, b.right - 4].some((x) => {
              const h = document.elementFromPoint(x, b.top + b.height / 2);
              return !(h === e || e.contains(h));
            });
          }).map((e) => e.className || e.tagName),
          openGroups: document.querySelectorAll('#data-panel .layer-group-head[aria-expanded="true"]').length,
          stackLayout: document.getElementById('left-panel-stack')?.className ?? null,
          layersPanel: (() => { const d = document.getElementById('data-panel'); return d.classList.contains('collapsed') ? null : rect(d); })(),
          pair: window.__godsEyeView.compare.getState(),
          note: (() => { const n = panel.querySelector('.cmp-note'); return n && getComputedStyle(n).display !== 'none' ? n.textContent : null; })(),
          // each optgroup's label is the Layers-panel group holding every one of its options, in the panel's order
          optgroups: [...panel.querySelectorAll('select')].map((sel) => {
            const ogs = [...sel.querySelectorAll('optgroup')];
            const at = (label) => groups.findIndex((g) => g.label === label);
            const wrong = ogs.filter((og) => { const g = groups[at(og.label)]; return !g || [...og.querySelectorAll('option')].some((o) => !g.layers.includes(o.value)); }).map((og) => og.label);
            const ordered = ogs.every((og, i) => i === 0 || at(ogs[i - 1].label) < at(og.label));
            return { n: ogs.length, options: sel.options.length, grouped: sel.querySelectorAll('optgroup option').length, wrong, ordered };
          }),
          // how much of each chosen name the closed picker shows. A bare select (the old panel): its text box less padding and
          // the arrow, over the text, so whole means it all fits on its one line. A face drawing the name over an invisible
          // select: the text it draws must be the chosen option's, with nothing clipped or hidden.
          shown: [...panel.querySelectorAll('select')].map((sel) => {
            const cs = getComputedStyle(sel);
            const ctx = document.createElement('canvas').getContext('2d');
            ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            const name = sel.options[sel.selectedIndex]?.textContent ?? '';
            const side = [...sel.classList].find((c) => /^cmp-(left|right)$/.test(c)); // one picker's own class, whatever else it carries
            if (!side) throw new Error(`compare picker without a cmp-left/right class: "${sel.className}"`);
            const face = sel.parentElement.querySelector(`.${side}-face`);
            if (!face || Number(cs.opacity) > 0) {
              const room = sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18;
              const frac = Math.round(Math.min(1, room / ctx.measureText(name).width) * 100) / 100;
              return { name, frac, whole: frac >= 1, by: 'select' };
            }
            const drawn = face.querySelector(`.${side}-name`);
            const fb = face.getBoundingClientRect(), nb = drawn.getBoundingClientRect();
            const lines = Math.round(nb.height / parseFloat(getComputedStyle(drawn).lineHeight));
            const inside = nb.left >= fb.left - 0.5 && nb.right <= fb.right + 0.5 && nb.top >= fb.top - 0.5 && nb.bottom <= fb.bottom + 0.5;
            const whole = drawn.textContent === name && inside && drawn.scrollWidth <= drawn.clientWidth + 1 && getComputedStyle(face).visibility !== 'hidden';
            return { name, drawn: drawn.textContent, lines, whole, by: 'face' };
          }),
          // every drape's name in the box each picker draws in: whole (no cut), in at most maxLines lines. Both sides: beside each
          // other each sits in its own grid track, so one side's box says nothing of the other's (review #239)
          allNames: [...panel.querySelectorAll('select')].map((sel) => ((maxLines) => {
            const side = [...sel.classList].find((c) => /^cmp-(left|right)$/.test(c)); // one picker's own class, whatever else it carries
            if (!side) throw new Error(`compare picker without a cmp-left/right class: "${sel.className}"`);
            const face = sel.parentElement.querySelector(`.${side}-face`);
            const names = [...sel.options].map((o) => o.textContent);
            if (!face || Number(getComputedStyle(sel).opacity) > 0) {
              const cs = getComputedStyle(sel);
              const ctx = document.createElement('canvas').getContext('2d');
              ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
              const room = sel.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18;
              return { side, n: names.length, by: 'select', bad: names.filter((t) => ctx.measureText(t).width > room) };
            }
            // a hidden copy of the face at its width, in the same cell (same font), given each name in turn
            const copy = face.cloneNode(true);
            copy.style.cssText += `;position:absolute;visibility:hidden;box-sizing:border-box;width:${face.getBoundingClientRect().width}px`;
            face.parentElement.appendChild(copy);
            const drawn = copy.querySelector(`.${side}-name`);
            const lh = parseFloat(getComputedStyle(drawn).lineHeight);
            const bad = [];
            for (const t of names) {
              drawn.textContent = t;
              const lines = Math.round(drawn.getBoundingClientRect().height / lh);
              if (lines > maxLines || drawn.scrollWidth > drawn.clientWidth + 1) bad.push(`${t} (${lines} lines)`);
            }
            copy.remove();
            return { side, n: names.length, by: 'face', bad };
          })(MAX_LINES)),
          divider: (() => { const b = document.getElementById('compare-divider').getBoundingClientRect(); const h = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return { t: Math.round(b.top), b: Math.round(b.bottom), grabbable: h?.id === 'compare-divider' }; })(),
        };
      }, LAYER_GROUPS, MAX_LINES);
      m.crossings = crossings;
      // a real tap (or click) at ✕: off-screen, puppeteer refuses it, which is the failure this check is for
      const tapError = await (vp.hasTouch ? page.tap('#compare-panel .cmp-close') : page.click('#compare-panel .cmp-close')).then(() => null, (e) => String(e?.message || e).slice(0, 120));
      const ended = !tapError && (await page.waitForFunction(() => !window.__godsEyeView.compare.getState(), { timeout: 10000 }).then(() => true, () => false));
      const ok = m.out.length === 0 && m.pickers.every((w) => w >= MIN_PICKER) && m.dates.every((d) => /^\d{4}$/.test(d.text) && d.w > 0)
        && m.covered.length === 0 && m.closeHit && ended
        && m.pair?.left === LAYER && m.pair?.right === PARTNER && /turned the right side on/.test(m.note ?? '')
        && m.optgroups.every((g) => g.n > 1 && g.grouped === g.options && g.wrong.length === 0 && g.ordered)
        && m.shown.every((x) => x.whole) && m.allNames.length === 2 && m.allNames.every((a) => a.bad.length === 0)
        // the line stops short of the chrome, and is still there to grab
        && m.crossings.length === 0 && m.divider.b - m.divider.t >= 100 && m.divider.grabbable
        // the case under test (desktop): the open panel comes down past the Compare bar's top
        && (!vp.pastBar || (m.layersPanel !== null && m.layersPanel.b > m.panel.t))
        // the phone's open panel spans the divider's x: the line starts below it
        && (!vp.layersOpen || vp.pastBar || (m.layersPanel !== null && m.layersPanel.l < m.vw / 2 && m.layersPanel.r > m.vw / 2 && m.divider.t >= m.layersPanel.b));
      if (!ok) failed++;
      console.log(JSON.stringify({ check: `compare-panel-fits-${vp.name}`, ...m, tapError, ended, ok }));
    } catch (e) {
      failed++;
      console.log(JSON.stringify({ check: `compare-panel-fits-${vp.name}`, error: String(e?.message || e).slice(0, 200), ok: false }));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
