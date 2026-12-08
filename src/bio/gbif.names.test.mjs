// src/bio/gbif.names.test.mjs — how a common name reaches the screen: one Title Case rule (critic 5 and its follow-up), and a bare one-word Backbone name replaced
// by the English name most checklists use (critic 5, 2026-12-08). Imports only what main already exported, so on the old code each
// assertion fails on its own reason rather than the file failing to load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBioClient, parseInatSuggest, shownName } from './gbif.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const httpError = (status) => ({ ok: false, status, json: async () => ({}) });
const names = (counts) => ({ results: Object.entries(counts).flatMap(([vernacularName, n]) => Array(n).fill({ vernacularName, language: 'eng' })) });

// Excerpts of the live vernacularNames responses, 2026-12-08 (English names and their counts).
const SLIDER_NAMES = names({ 'Pond Slider': 7, 'Common Slider': 5, 'Red-eared Slider': 3, 'red-eared slider': 2, Slider: 2, slider: 2, 'slider turtle, red-eared terrapin, red-eared slider': 2 });
const RACCOON_NAMES = names({ Raccoon: 12, 'Northern Raccoon': 7, 'common raccoon': 5, raccoon: 3, 'American Raccoon': 2 });

function clientWith(backbone, lists) {
  const urls = [];
  const client = createBioClient({ fetchImpl: async (url) => {
    urls.push(url);
    const [, key, tail] = url.match(/\/v1\/species\/(\d+)(\/vernacularNames)?/);
    if (tail) return lists[key] ? ok(lists[key]) : httpError(503);
    return ok({ key: Number(key), canonicalName: `Taxon ${key}`, vernacularName: backbone[key], rank: 'SPECIES' });
  } });
  return { client, urls, lookups: (key) => urls.filter((u) => u.includes(`/${key}/vernacularNames`)).length };
}

async function withErrors(run) {
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    await run(errors);
  } finally {
    console.error = original;
  }
}

// Backbone vernacularName, as GBIF answered /v1/species/{key} with Accept-Language en-US on 2026-12-08.
const BACKBONE = {
  2443002: 'slider', // Trachemys scripta
  5218786: 'raccoon', // Procyon lotor
  5219681: 'eastern gray squirrel', // Sciurus carolinensis
  5231190: 'House Sparrow', // Passer domesticus
  3190653: 'Tree-of-Heaven', // Ailanthus altissima
  2548311: 'Turkeytail', // Trametes versicolor
  9: 'slider',
};

test('speciesName: a bare one-word Backbone name becomes the English name most checklists use; a whole name costs no second lookup', async () => {
  await withErrors(async (errors) => {
    const { client, lookups } = clientWith(BACKBONE, { 2443002: SLIDER_NAMES, 5218786: RACCOON_NAMES, 2548311: names({ Turkeytail: 6, 'turkey-tail': 3 }) });
    // "slider" means nothing to a visitor: its checklists call it "Pond Slider" most
    assert.equal((await client.speciesName(2443002)).commonName, 'Pond Slider');
    // a real one-word name survives the same lookup, in its most used spelling
    assert.equal((await client.speciesName(5218786)).commonName, 'Raccoon');
    assert.equal((await client.speciesName(2548311)).commonName, 'Turkeytail');
    assert.deepEqual([lookups(2443002), lookups(5218786), lookups(2548311)], [1, 1, 1]);
    // positive controls: a name of several words, or hyphenated, is kept with one request
    assert.equal((await client.speciesName(5231190)).commonName, 'House Sparrow');
    assert.equal((await client.speciesName(3190653)).commonName, 'Tree-of-Heaven');
    assert.deepEqual([lookups(5231190), lookups(3190653), lookups(5219681)], [0, 0, 0]);
    assert.equal(errors.length, 0, 'nothing failed, nothing logged');
  });
});

test('speciesName: a bare word whose lookup fails keeps the Backbone name, capitalized, and logs it with the key', async () => {
  await withErrors(async (errors) => {
    const { client } = clientWith(BACKBONE, {});
    assert.equal((await client.speciesName(9)).commonName, 'Slider');
    assert.equal(errors.length, 1);
    assert.match(String(errors[0][0]), /vernacular names lookup failed/);
    assert.equal(errors[0][1].key, 9);
  });
  // a bare word with no English name anywhere is no failure: it stays, and nothing is logged
  await withErrors(async (errors) => {
    const { client } = clientWith(BACKBONE, { 9: names({}) });
    assert.equal((await client.speciesName(9)).commonName, 'Slider');
    assert.equal(errors.length, 0);
  });
});

test('one Title Case rule for every common name shown: each word capitalized, small words and letters after a hyphen as given', async () => {
  // critic 5 (2026-12-08): "Common porecrust" beside "False Parasol" in one card, the first-letter rule's output
  assert.equal(shownName('common porecrust'), 'Common Porecrust');
  assert.equal(shownName('Common porecrust'), 'Common Porecrust');
  // "of", "the", "and", "in", "on" and "a" stay lowercase unless first
  assert.equal(shownName('chicken of the woods'), 'Chicken of the Woods');
  assert.equal(shownName('salt and pepper in a pod on top'), 'Salt and Pepper in a Pod on Top');
  assert.equal(shownName('the blusher'), 'The Blusher');
  assert.equal(shownName('a mite'), 'A Mite');
  // letters after a hyphen are kept as given
  assert.equal(shownName('red-tailed hawk'), 'Red-tailed Hawk');
  // positive controls: a name already in Title Case, a source capital after a hyphen or in a small word, a qualifier in brackets and a
  // missing name are all unchanged; no letter the source capitalized is lowered
  for (const kept of ['House Sparrow', 'Red-tailed Hawk', 'Tree-of-Heaven', "Cooper's Hawk", 'Bird Of Paradise', 'Canada Goose (canadensis Group)', 'False Parasol']) {
    assert.equal(shownName(kept), kept);
  }
  assert.equal(shownName(null), null);
  assert.equal(shownName(undefined), null);
  // through the client: GBIF's Backbone writes "eastern gray squirrel" beside "House Sparrow" (Central Park, 10 km, live 2026-12-08)
  const { client } = clientWith(BACKBONE, {});
  assert.equal((await client.speciesName(5219681)).commonName, 'Eastern Gray Squirrel');
  assert.equal((await client.speciesName(5231190)).commonName, 'House Sparrow');
  const noName = clientWith({ 11: undefined }, {});
  assert.equal((await noName.client.speciesName(11)).commonName, null);
  // iNaturalist's suggestions too: lowercase names as it answered q=lichen and q=rat (live 2026-12-08), beside title-case ones
  assert.deepEqual(parseInatSuggest({ results: [
    { id: 1, name: 'Flavoparmelia caperata', rank: 'species', preferred_common_name: 'common greenshield lichen' },
    { id: 2, name: 'Goodyera', rank: 'genus', preferred_common_name: 'rattlesnake plantains' },
    { id: 3, name: 'Candelaria concolor', rank: 'species', preferred_common_name: 'Candleflame Lichen' },
    { id: 4, name: 'Lichenomphalia', rank: 'subgenus' },
  ] }).map((s) => s.commonName), ['Common Greenshield Lichen', 'Rattlesnake Plantains', 'Candleflame Lichen', null]);
});
