// Visible text uses US spelling (critic 2026-12-05 found "vigour", "colour", "licence" on screen). Scans the page and the
// data credits, the two surfaces every visitor reads; product names keep their own spelling.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// no leading \b: a prefix glued on ("recoloured", "kilometres") hides the word from one (review #199); the trailing \b keeps "greyhound" out
const BRITISH = /(colours?|coloured|vigour|licences?|modelled|analysed|neighbours?|behaviours?|centres?|metres?|grey)\b/gi;
const PRODUCT_NAMES = /Ocean Colour|GlobColour|Joint Research Centre/gi; // names (and ids like cmems-globcolour) keep their own spelling

export function britishIn(text) {
  const visible = text.replace(/<!--[\s\S]*?-->/g, '').replace(PRODUCT_NAMES, '');
  return [...visible.matchAll(BRITISH)].map((m) => m[0]);
}

test('the scanner finds British spellings and skips product names (positive control)', () => {
  assert.deepEqual(britishIn('a colour key, licence CC BY, Vegetation vigour'), ['colour', 'licence', 'vigour']);
  // plurals too: \blicence\b never matched inside "licences" (review #199)
  assert.deepEqual(britishIn('open licences, regional centres, colours'), ['licences', 'centres', 'colours']);
  assert.deepEqual(britishIn("GFW's recoloured tiles, 10 kilometres, a greyhound, a colorful legend"), ['coloured', 'metres']);
  assert.deepEqual(britishIn('Global Ocean Colour (Copernicus-GlobColour), color key <!-- a colour comment -->'), []);
});

test('the page and the data credits use US spelling', () => {
  for (const file of ['index.html', 'src/data/dataCredits.js']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    // credits: only the string literals a visitor reads, not the comments around them
    const visible = file.endsWith('.js') ? (text.match(/'(?:[^'\\\n]|\\.)*'/g) ?? []).join('\n') : text;
    assert.deepEqual(britishIn(visible), [], `${file} shows British spellings`);
  }
});
