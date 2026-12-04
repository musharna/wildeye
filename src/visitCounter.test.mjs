import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The `<script data-goatcounter>` tags in an HTML text, as {endpoint, src, async}. */
export function counterTags(html) {
  return [...html.matchAll(/<script\b([^>]*\bdata-goatcounter\b[^>]*)>/g)].map(([, attrs]) => ({
    endpoint: attrs.match(/data-goatcounter="([^"]*)"/)?.[1],
    src: attrs.match(/\bsrc="([^"]*)"/)?.[1],
    async: /\basync\b/.test(attrs),
  }));
}

// The counter's server (GoatCounter on the deploy host) is public only at /count over HTTPS (tailscale funnel :8443);
// any other path answers 404, so an endpoint that drifts from it counts nothing and nothing fails.
test('the page loads the vendored count.js once, async, and counts at the public /count endpoint', () => {
  const tags = counterTags(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  assert.equal(tags.length, 1);
  const [tag] = tags;
  assert.equal(tag.async, true); // never holds up the globe
  assert.match(tag.endpoint, /^https:\/\/[a-z0-9.-]+:8443\/count$/);
  assert.match(tag.src, /^\/vendor\/count\.v\d+\.js$/); // site-relative: Vite adds the Pages base
  const vendored = fs.readFileSync(path.join(ROOT, 'public', tag.src.slice(1)), 'utf8');
  assert.match(vendored, /^\/\/ GoatCounter: https:\/\/www\.goatcounter\.com/);
  assert.match(vendored, /ISC license/);
});

test('counterTags reads a tag, and finds none where there is none', () => {
  const html = '<script type="module" src="/src/main.js"></script>\n'
    + '<script data-goatcounter="https://h.example:8443/count" async src="/count.v5.js"></script>';
  assert.deepEqual(counterTags(html), [{ endpoint: 'https://h.example:8443/count', src: '/count.v5.js', async: true }]);
  assert.deepEqual(counterTags('<script type="module" src="/src/main.js"></script>'), []);
});
