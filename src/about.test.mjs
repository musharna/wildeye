import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { installAbout } from './about.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function stubDoc({ withDialog = true } = {}) {
  const node = () => {
    const handlers = {};
    return { handlers, addEventListener: (type, fn) => { handlers[type] = fn; } };
  };
  const button = node();
  const dialog = Object.assign(node(), {
    opened: 0,
    closed: 0,
    showModal() { this.opened += 1; },
    close() { this.closed += 1; },
    getBoundingClientRect: () => ({ left: 100, right: 500, top: 100, bottom: 400 }),
  });
  const byId = { 'about-open': button, ...(withDialog ? { 'about-dialog': dialog } : {}) };
  return { doc: { getElementById: (id) => byId[id] ?? null }, button, dialog };
}

test('the About button opens the card; a click outside the card closes it, one inside does not', () => {
  const { doc, button, dialog } = stubDoc();
  installAbout({ doc });
  button.handlers.click();
  assert.equal(dialog.opened, 1);
  dialog.handlers.click({ target: dialog, clientX: 300, clientY: 200 }); // the dialog's own padding, inside its box
  dialog.handlers.click({ target: { tagName: 'P' }, clientX: 300, clientY: 200 }); // its text
  dialog.handlers.click({ target: { tagName: 'A' }, clientX: 0, clientY: 0 }); // Enter on a link: a click at 0,0
  assert.equal(dialog.closed, 0);
  dialog.handlers.click({ target: dialog, clientX: 20, clientY: 20 }); // the backdrop
  assert.equal(dialog.closed, 1);
});

test('a page without the card is an error, not a dead button', () => {
  assert.throws(() => installAbout({ doc: stubDoc({ withDialog: false }).doc }), /lacks #about-open or #about-dialog/);
});

const meta = (attr, key) => html.match(new RegExp(`<meta ${attr}="${key}" content="([^"]*)"`))?.[1];

test('the first screen says what the site is, and the About card credits Claude and the fork', () => {
  assert.match(html, /<p class="title-tagline"><span class="tagline-text">Live biodiversity data on a 3D globe<\/span> <button[^>]*id="about-open"/);
  const card = html.match(/<dialog id="about-dialog"[\s\S]*?<\/dialog>/)?.[0] ?? '';
  assert.match(card, /Claude \(Anthropic\), which wrote most of the code/);
  assert.match(card, /God's Eye View<\/a> by Bilawal Sidhu/);
  assert.match(card, /What lives here/);
});

test('a shared link has a title, a description and a 1200×630 image that the build ships', () => {
  assert.ok(meta('property', 'og:title'));
  assert.ok(meta('property', 'og:description')?.length > 40);
  assert.equal(meta('name', 'twitter:card'), 'summary_large_image');
  const image = meta('property', 'og:image');
  assert.match(image, /^https:\/\/musharna\.github\.io\/wildeye\/[\w-]+\.png$/); // crawlers need an absolute URL
  const png = fs.readFileSync(path.join(ROOT, 'public', image.split('/').pop()));
  assert.equal(png.toString('latin1', 12, 16), 'IHDR');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.deepEqual([meta('property', 'og:image:width'), meta('property', 'og:image:height')], ['1200', '630']);
});
