#!/usr/bin/env node
/**
 * qa-about.mjs — real-browser check of the first screen's explanation (first-visitor review 2026-12-04: the page said
 * only "wildeye"). At desktop and phone sizes the About button is on screen, clear of the Layers/Species stack and the
 * globe actions, and takes a real click; the card opens centered and fully on screen; a backdrop click closes it.
 * Critic 2026-12-07: the card's links were the browser's default blue, and it sent the reader to "What lives here" as if that
 * were a top-level button, though it lives only inside the Species panel. So also: each link is the site's ink (--accent), not a
 * browser default, underlined and at contrast >= 4.5 on the card; the sentence naming What lives here names the Species panel it
 * sits in, and the page agrees: a button of that name is inside #species-panel and none is outside it (positive control).
 * Run: node scripts/qa-about.mjs [--url https://musharna.github.io/wildeye/]
 * One JSON line per check; exits 1 when any check fails.
 */
import puppeteer from 'puppeteer';
import { bootSettled } from './bootSettled.mjs';

const argv = process.argv.slice(2);
const arg = (name, fallback) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SITE = arg('--url', 'https://musharna.github.io/wildeye/');
const SIZES = [
  ['1440x900', { width: 1440, height: 900 }],
  ['1280x800', { width: 1280, height: 800 }],
  ['390x844', { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }],
  ['667x375', { width: 667, height: 375, isMobile: true, hasTouch: true }],
];

const results = [];
const report = (check, ok, detail = {}) => {
  const row = { check, ...detail, ok };
  results.push(row);
  console.log(JSON.stringify(row));
};

const browser = await puppeteer.launch({
  headless: 'new',
  protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--disable-dev-shm-usage'],
});
const pageErrors = [];
try {
  for (const [name, viewport] of SIZES) {
    const page = await browser.newPage();
    page.on('pageerror', (e) => pageErrors.push(`${name}: ${String(e?.message || e).slice(0, 200)}`));
    await page.setViewport(viewport);
    await page.goto(SITE, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction(() => window.__godsEyeView?.dataManager, { timeout: 180000 });
    await bootSettled(page);

    const first = await page.evaluate(() => {
      const box = (el) => {
        if (!el || getComputedStyle(el).display === 'none') return null;
        const r = el.getBoundingClientRect();
        return r.width && r.height ? { l: r.left, r: r.right, t: r.top, b: r.bottom } : null;
      };
      const overlaps = (a, b) => Boolean(a && b) && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
      const button = document.getElementById('about-open');
      const about = box(button);
      const text = box(document.querySelector('#title-bar .tagline-text'));
      const blockers = ['#left-panel-stack > *', '#top-center-actions button']
        .flatMap((sel) => [...document.querySelectorAll(sel)])
        .map((el) => ({ id: el.id || el.className, box: box(el) }))
        .filter((e) => e.box);
      const hitBlockers = blockers.filter((e) => overlaps(e.box, about) || overlaps(e.box, text)).map((e) => e.id);
      const c = about && { x: (about.l + about.r) / 2, y: (about.t + about.b) / 2 };
      const hit = c && document.elementFromPoint(c.x, c.y);
      return {
        about,
        tagline: text,
        onScreen: Boolean(about) && about.l >= 0 && about.t >= 0 && about.r <= innerWidth && about.b <= innerHeight,
        hitBlockers,
        takesClick: hit === button || button.contains(hit),
        blockersSeen: blockers.length,
      };
    });
    // positive control: the stack and actions were found, so "no overlap" was measured, not missed
    report(`${name}: About on screen, clear of the panels and actions, takes a click`, first.onScreen && first.takesClick && first.hitBlockers.length === 0 && first.blockersSeen >= 2, first);

    await page.click('#about-open');
    await page.waitForFunction(() => document.getElementById('about-dialog').open, { timeout: 10000 });
    const card = await page.evaluate(() => {
      const r = document.getElementById('about-dialog').getBoundingClientRect();
      return { l: r.left, r: r.right, t: r.top, b: r.bottom, vw: innerWidth, vh: innerHeight };
    });
    const offCentre = Math.abs((card.l + card.r) / 2 - card.vw / 2);
    const fits = card.l >= 0 && card.t >= 0 && card.r <= card.vw && card.b <= card.vh;
    report(`${name}: card opens centered and on screen`, fits && offCentre <= 2, { ...card, offCentre });

    const words = await page.evaluate(() => {
      const dialog = document.getElementById('about-dialog');
      const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number);
      const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
      const contrast = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((a, b) => b - a); return (hi + 0.05) / (lo + 0.05); };
      // the site's ink, resolved by the browser, and the colors a browser gives a link of its own
      const probe = document.createElement('span');
      probe.style.color = 'var(--accent)';
      dialog.appendChild(probe);
      const accent = getComputedStyle(probe).color;
      probe.remove();
      const bg = rgb(getComputedStyle(dialog).backgroundColor);
      const links = [...dialog.querySelectorAll('a')].map((a) => {
        const cs = getComputedStyle(a);
        return { text: a.textContent, color: cs.color, underlined: cs.textDecorationLine.includes('underline'),
          contrast: +contrast(rgb(cs.color), bg).toFixed(2) };
      });
      const sentence = (dialog.textContent.replace(/\s+/g, ' ').split(/(?<=\.)\s/).find((t) => t.includes('What lives here')) || '').trim();
      const named = (root) => [...root.querySelectorAll('button')].filter((b) => b.textContent.trim() === 'What lives here');
      const species = document.getElementById('species-panel');
      const outside = named(document).filter((b) => !species.contains(b));
      return { accent, links, sentence, inSpecies: named(species).length, outside: outside.length };
    });
    const defaults = ['rgb(0, 0, 238)', 'rgb(85, 26, 139)', 'rgb(0, 0, 255)'];
    const linksOk = words.links.length >= 3 && words.links.every((l) => l.color === words.accent && !defaults.includes(l.color) && l.underlined && l.contrast >= 4.5);
    report(`${name}: links in the site's ink, underlined, readable`, linksOk, { accent: words.accent, links: words.links });
    const placed = /Species panel/.test(words.sentence) && words.inSpecies === 1 && words.outside === 0;
    report(`${name}: What lives here is placed in the Species panel, where it is`, placed, { sentence: words.sentence, inSpecies: words.inSpecies, outside: words.outside });

    // a backdrop point: the corner farthest from the card
    const x = card.l > card.vw - card.r ? 4 : card.vw - 4;
    const y = card.t > card.vh - card.b ? 4 : card.vh - 4;
    const outside = x < card.l || x > card.r || y < card.t || y > card.b;
    await page.mouse.click(x, y);
    const closed = await page
      .waitForFunction(() => !document.getElementById('about-dialog').open, { timeout: 5000 })
      .then(() => true, () => false);
    report(`${name}: a backdrop click closes the card`, outside && closed, { x, y, outside, closed });
    await page.close();
  }
} catch (e) {
  report('run', false, { error: String(e?.message || e).slice(0, 300) });
} finally {
  await browser.close();
}
report('no-page-errors', pageErrors.length === 0, { pageErrors: pageErrors.slice(0, 5) });
const failed = results.filter((r) => !r.ok).length;
console.log(JSON.stringify({ summary: true, checks: results.length, failed }));
process.exit(failed ? 1 : 0);
