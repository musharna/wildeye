#!/usr/bin/env node
/**
 * qa-command-dock.mjs — real-browser checks that the bottom command dock is usable at phone widths.
 * Run: node scripts/qa-command-dock.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * Prints one JSON line per check; exits 1 when any check fails.
 *
 * Why this exists (2026-09-24): at 900 px and below each tray was centred on the dock by a formula that
 * assumed the dock is two tabs plus the voice control. This fork has no voice control, so every tray sat
 * 70 px off centre — at 390 px the presets tray began off the left edge and the location tray ran off
 * the right. The tabs were also fixed at 52-68 px, narrower than "VISUAL PRESETS", so their labels were
 * clipped to "ESETS" and "L". Every existing dock check ran at desktop width or against a dev server.
 * A tray must lie wholly on screen, its first control must take a real tap, and a tab's label must not
 * be cut. The LOCATION tab was removed on 2026-09-26; the presets tab is the dock's only tray.
 *
 * Critic 2026-12-07: the closed dock was a 154x62 white card around the one word "Basemap", which vanished over ice, and on a
 * phone Compare, the credits and this card took the screen's bottom fifth. So the closed tab hugs its label (at most 16 px taller
 * and 32 px wider than the label's own box) and its fill stands out from white (contrast >= 3); on a portrait phone the bottom
 * chrome (Compare, the time bar if shown, the credits, the dock) takes at most a sixth of the height (a fifth before); and an open tray keeps clear of
 * the required credit line, now that the credit sits lower (800x1000 covers the 721-900 px band the attribution model reasons about).
 */
import puppeteer from 'puppeteer';
import { mkdirSync } from 'node:fs';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const SHOTS = arg('--shots', null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const results = [];
const report = (check, ok, detail) => { results.push({ check, ok }); console.log(JSON.stringify({ check, ok, ...detail })); };

const TABS = { presets: '#control-panel' };

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'], protocolTimeout: 300000 });
try {
  for (const [w, h] of [[360, 780], [390, 844], [480, 900], [800, 1000], [844, 390], [1400, 900]]) {
    const m = await browser.newPage();
    const touch = w < 1000;
    await m.setViewport({ width: w, height: h, isMobile: touch, hasTouch: touch, deviceScaleFactor: 1 });
    await m.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await m.waitForFunction(() => window.__godsEyeView?.dataManager && window.__godsEyeView.styleManager, { timeout: 180000 });
    await bootSettled(m);

    // Closed dock: whole dock on screen, each tab's label uncut and inside its tab.
    const closed = await m.evaluate(async (TABS) => {
      // two frames so the restacked dock is painted; bounded, since a stalled software renderer once hung this
      await Promise.race([new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))), new Promise((res) => setTimeout(res, 1000))]);
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const R = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), r: Math.round(b.right) }; };
      const dock = document.getElementById('command-dock');
      const tabs = {};
      for (const [k, sel] of Object.entries(TABS)) {
        const tab = dock.querySelector(sel);
        const label = tab.querySelector('.panel-title');
        const t = R(tab), l = R(label);
        // The rendered text's own box, not scrollWidth: a centred label overflows both ways and scrollWidth
        // counts only the right side, so it read "VISUAL PRESETS" clipped to "ESETS" as uncut.
        const range = document.createRange(); range.selectNodeContents(label); const tb = range.getBoundingClientRect();
        const text = { x: Math.round(tb.left), r: Math.round(tb.right) };
        // the tab's paint against white, the brightest a globe gets (ice): its fill, or its page-colored box if it has none
        const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
        const fill = rgb(getComputedStyle(tab).backgroundColor);
        const onWhite = fill.length === 4 && fill[3] === 0 ? 1 : +((1.05) / (lum(fill) + 0.05)).toFixed(2);
        tabs[k] = { tab: t, label: l, textBox: text, text: label.textContent.trim(),
          cut: text.x < l.x - 1 || text.r > l.r + 1 || text.x < t.x - 1 || text.r > t.r + 1,
          slack: { h: t.h - l.h, w: t.w - l.w }, onWhite };
      }
      const d = R(dock);
      // the bottom chrome: from the highest of these to the screen's bottom edge
      const shownTop = (e) => { if (!e) return null; const cs = getComputedStyle(e); const b = e.getBoundingClientRect();
        return cs.display === 'none' || cs.visibility === 'hidden' || !b.height ? null : b.top; };
      const parts = ['#compare-toggle', '#observed-time', '#cesium-credits .cesium-credit-logoContainer', '#cesium-credits .cesium-credit-textContainer', '#command-dock']
        .map((sel) => shownTop(document.querySelector(sel))).filter((t) => t !== null);
      const bottomShare = +((vh - Math.min(...parts)) / vh).toFixed(3);
      return { vw, vh, dock: d, dockInside: d.x >= 0 && d.r <= vw && d.y >= 0 && d.y + d.h <= vh, tabs, bottomShare, bottomParts: parts.length };
    }, TABS);
    const portraitPhone = w < 500 && h > w;
    const closedOk = closed.dockInside && Object.values(closed.tabs).every((t) => !t.cut && t.slack.h <= 16 && t.slack.w <= 32 && t.onWhite >= 3)
      && closed.bottomParts >= 3 && (!portraitPhone || closed.bottomShare <= 1 / 6);
    report(`dock-closed-${w}x${h}`, closedOk, closed);
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/dock-${w}x${h}-closed.png` });

    // Top bar: the title and the globe actions must not overlap, both must lie on screen, and each action must take a real tap at its
    // centre. At 360-414 px the centred actions sat over "wildeye" (2026-09-26), so below 480 px they move to the right corner.
    // Positive control: from 480 px up the actions are centred, so moving them aside everywhere cannot pass.
    const topBar = await m.evaluate(() => {
      const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
      const shown = (e) => { if (!e) return false; const cs = getComputedStyle(e); return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0; };
      const R = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.left), r: Math.round(b.right), y: Math.round(b.top), b: Math.round(b.bottom) }; };
      const blocks = { title: document.querySelector('h1'), actions: document.getElementById('top-center-actions') };
      const out = {};
      for (const [k, e] of Object.entries(blocks)) out[k] = shown(e) ? R(e) : null;
      const names = Object.keys(out).filter((k) => out[k]);
      const overlaps = [];
      for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
        const p = out[names[i]], q = out[names[j]];
        if (p.x < q.r && q.x < p.r && p.y < q.b && q.y < p.b) overlaps.push(`${names[i]}x${names[j]}`);
      }
      const offScreen = names.filter((k) => out[k].x < 0 || out[k].r > vw || out[k].y < 0 || out[k].b > vh);
      const taps = [...blocks.actions.querySelectorAll('button')].map((btn) => { const f = btn.getBoundingClientRect(); const t = document.elementFromPoint(f.left + f.width / 2, f.top + f.height / 2); return t === btn || btn.contains(t) ? 'ok' : (t?.id || String(t?.className || t?.tagName).slice(0, 30)); });
      // Where the group belongs from 480 px up: centred, unless centred its leftmost caption would sit on the title block (its
      // tagline row is level with the captions), then right of it by 8 px. Read off the measured boxes, not the stylesheet.
      const titleBlock = document.getElementById('title-bar').getBoundingClientRect();
      const a = blocks.actions.getBoundingClientRect();
      const captions = [...blocks.actions.querySelectorAll('.action-label')].map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0);
      const overhang = captions.length ? Math.max(0, a.left - Math.min(...captions.map((c) => c.left))) : 0;
      const level = captions.length > 0 && captions.some((c) => c.top < titleBlock.bottom && titleBlock.top < c.bottom);
      const wantCentre = Math.max(vw / 2, level ? titleBlock.right + 8 + overhang + a.width / 2 : 0);
      return { vw, ...out, overlaps, offScreen, taps, centre: +((a.left + a.right) / 2).toFixed(1), wantCentre: +wantCentre.toFixed(1) };
    });
    const topBarOk = Boolean(topBar.title && topBar.actions) && topBar.overlaps.length === 0 && topBar.offScreen.length === 0
      && topBar.taps.length === 3 && topBar.taps.every((t) => t === 'ok')
      && (w < 480 ? topBar.actions.r >= topBar.vw - 24 : Math.abs(topBar.centre - topBar.wantCentre) <= 2);
    report(`top-bar-${w}x${h}`, topBarOk, topBar);

    // Each tray, opened by a real tap/click on its tab: wholly on screen, first control takes a real pointer.
    for (const [k, sel] of Object.entries(TABS)) {
      const at = await m.evaluate((sel) => { const b = document.querySelector(`#command-dock ${sel}`).getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, sel);
      if (touch) await m.touchscreen.tap(at[0], at[1]); else await m.mouse.click(at[0], at[1]);
      await new Promise((r) => setTimeout(r, 1200));
      const tray = await m.evaluate(async (sel) => {
        const vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
        const panel = document.querySelector(`#command-dock ${sel}`);
        const pop = panel.querySelector('.dock-popover-content');
        // Measure the settled tray, not its entrance: under the software renderer the tray can start opening
        // ~2.4 s after the tap, and a fixed sleep caught it mid-transition (scale 0.985, 10 px low) and its buttons
        // mid-`visibility` — a miss the page never shows a person. Settled = visible, opaque, untransformed, idle.
        const settled = () => { const cs = getComputedStyle(pop);
          return cs.visibility === 'visible' && cs.opacity === '1' && (cs.transform === 'none' || cs.transform === 'matrix(1, 0, 0, 1, 0, 0)')
            && pop.getAnimations({ subtree: true }).every((a) => a.playState !== 'running'); };
        const t0 = performance.now();
        while (!settled() && performance.now() - t0 < 8000) await new Promise((res) => setTimeout(res, 100));
        if (!settled()) return { open: !panel.classList.contains('collapsed'), vw, settled: false, inside: false, firstControl: 'tray never settled in 8 s' };
        // two frames so the settled tray is painted; bounded, since a stalled software renderer once hung this
        await Promise.race([new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))), new Promise((res) => setTimeout(res, 1000))]);
        const b = pop.getBoundingClientRect();
        // a tray centres on the dock at every width (the desktop formula once counted a second tab and a voice control: 155 px off)
        const d = document.getElementById('command-dock').getBoundingClientRect();
        const offCentre = Math.round((b.left + b.right) / 2 - (d.left + d.right) / 2);
        // first real control in the tray (not the pin): a style button
        // a control counts only if its whole box is on screen and a pointer at its centre reaches it
        const hitTest = (e) => {
          if (!e) return 'none';
          const f = e.getBoundingClientRect(); const x = f.left + f.width / 2, y = f.top + f.height / 2;
          if (f.left < 0 || f.right > vw || f.top < 0 || f.bottom > vh) return 'off-screen';
          const t = document.elementFromPoint(x, y); return t === e || e.contains(t) ? 'ok' : (t?.id || String(t?.className || t?.tagName).slice(0, 30));
        };
        // the pin floats past the tray's top-right corner, so the tray being on screen does not cover it
        const pin = pop.querySelector('.dock-pin-btn'); const pr = pin?.getBoundingClientRect();
        // The bottom-centre stack (time bar, Compare pill) rose above a PINNED tray only: a tray opened by a click or a hover
        // took the same room and covered the pill but its bottom 11 px (1400 px, live 2026-09-28). Each shown stack item must
        // clear the open tray and take a real pointer at its centre. Positive control: the pill is shown.
        const stack = {};
        for (const id of ['compare-toggle', 'observed-time']) {
          const e = document.getElementById(id);
          const cs = e && getComputedStyle(e);
          if (!e || cs.display === 'none' || cs.visibility === 'hidden' || !e.getBoundingClientRect().height) { stack[id] = null; continue; }
          const s = e.getBoundingClientRect();
          stack[id] = { y: Math.round(s.top), b: Math.round(s.bottom), overTray: s.left < b.right && b.left < s.right && s.top < b.bottom && b.top < s.bottom, hit: hitTest(e) };
        }
        // the required credit line: the open tray must not cover any of it
        const credits = [...document.querySelectorAll('#cesium-credits .cesium-credit-logoContainer, #cesium-credits .cesium-credit-textContainer')]
          .map((e) => e.getBoundingClientRect()).filter((c) => c.width > 0 && c.height > 0);
        const overCredit = credits.some((c) => c.left < b.right && b.left < c.right && c.top < b.bottom && b.top < c.bottom);
        const creditGap = credits.length ? Math.round(Math.min(...credits.map((c) => c.top)) - b.bottom) : null;
        return { open: !panel.classList.contains('collapsed'), pinned: panel.classList.contains('dock-pinned'), vw, offCentre, credits: credits.length, overCredit, creditGap, tray: { x: Math.round(b.left), r: Math.round(b.right), y: Math.round(b.top), b: Math.round(b.bottom), w: Math.round(b.width) },
          inside: b.left >= 0 && b.right <= vw && b.top >= 0 && b.bottom <= vh,
          firstControl: hitTest(pop.querySelector('.map-stack-chip')),
          pin: hitTest(pin), pinBox: pr && { x: Math.round(pr.left), r: Math.round(pr.right), y: Math.round(pr.top) }, stack };
      }, sel);
      const stackClear = Boolean(tray.stack?.['compare-toggle']) && Object.values(tray.stack ?? {}).every((s) => !s || (!s.overTray && s.hit === 'ok'));
      report(`dock-tray-${k}-${w}x${h}`, tray.open && tray.inside && Math.abs(tray.offCentre) <= 2 && tray.firstControl === 'ok' && tray.pin === 'ok' && stackClear
        && tray.credits >= 1 && !tray.overCredit, tray);
      if (SHOTS) await m.screenshot({ path: `${SHOTS}/dock-${w}x${h}-${k}.png` });
      // close it again through the same tab so the next tray opens alone
      if (tray.open) {
        if (touch) await m.touchscreen.tap(at[0], at[1]); else await m.mouse.click(at[0], at[1]);
        await m.waitForFunction((sel) => document.querySelector(`#command-dock ${sel}`).classList.contains('collapsed'), { timeout: 5000 }, sel).catch(() => {});
        await new Promise((r) => setTimeout(r, 600));
      }
    }
    await m.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(JSON.stringify({ summary: true, checks: results.length, failed: failed.length }));
process.exit(failed.length ? 1 : 0);
