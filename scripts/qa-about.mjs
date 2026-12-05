#!/usr/bin/env node
/**
 * qa-about.mjs — real-browser check of the first screen's explanation (first-visitor review 2026-12-04: the page said
 * only "wildeye"). At desktop and phone sizes the About button is on screen, clear of the Layers/Species stack and the
 * globe actions, and takes a real click; the card opens centered and fully on screen; a backdrop click closes it.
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
