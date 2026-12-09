// src/bio/whatLivesHere.test.mjs — arm-then-click: marker clicks stay normal, sky keeps it armed,
// a ground click sends exactly one GBIF search and lists the species; a newer search or a new arming cancels an
// older one, failures are logged and retryable, Escape disarms, and a failed name lookup falls back to the key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { AREA_OUTLINE_ROLE, areaOutlinePrimitive, CENTRE_MARK_FRACTION, centreMark, circleOutline, classifyClick, createWhatLivesHere, groupSections, groupsOverview, HEADING, layerRowText, SPOT_HEADING, spotMark } from './whatLivesHere.js';
import { createBioClient, circlePolygonWkt, LIFE_GROUPS, SEARCH_POLYGON_VERTICES } from './gbif.js';
import { createDetailsCard } from './detailsCard.js';

const YELLOWSTONE = Cesium.Cartesian3.fromDegrees(-110.83, 44.46);
const DENALI = Cesium.Cartesian3.fromDegrees(-151.0074, 63.0692);
const CLICK = { position: { x: 1, y: 1 } };
const MARKER = { id: 'occ:blue-whale:2026-09-01:0', entityCollection: { owner: { name: 'occurrences' } }, description: { getValue: () => '<b>Blue whale</b>' } };
const INAT_RG = '50c9509d-22c7-4a22-a47d-8c48425ef4a7';
const OTHER_DATASET = '6ac3f774-d9fb-4796-b3e9-92bf6c81c084';
const tick = () => new Promise((resolve) => setImmediate(resolve));
// Waits a bounded number of turns for a condition, so a lookup that never starts fails the test instead of hanging it.
async function until(condition, what) {
  for (let i = 0; i < 500; i += 1) {
    if (condition()) return;
    await tick();
  }
  assert.fail(`still waiting for ${what} after 500 turns`);
}

// The browser pieces createDetailsCard touches (as in detailsCard.test.mjs), so the real card can drive the controller.
function fakeCardDoc() {
  const listeners = {};
  const make = (tag) => {
    const parts = {};
    return {
      tag, hidden: false, id: '', className: '', textContent: '', innerHTML: '', href: '', target: '', rel: '', attributes: {}, children: [], listeners: {}, style: {},
      setAttribute(name, value) { this.attributes[name] = String(value); },
      appendChild(child) { this.children.push(child); return child; },
      replaceChildren(...kids) { this.children = kids; this.innerHTML = ''; },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      querySelector(selector) { return (parts[selector] ||= make(selector)); },
      getClientRects() { return this.hidden ? [] : [{}]; },
    };
  };
  return { listeners, createElement: make, addEventListener(type, fn) { listeners[type] = fn; }, press(key) { listeners.keydown?.({ key }); } };
}

// A speciesNear result as the client returns it (gbif.js createBioClient): the species given, all birds, in the birds group, and every other
// life group with no records.
function asNear({ total, species, datasets }) {
  const groups = LIFE_GROUPS.map(({ id, label, short }) => ({ id, label, short, total: id === 'birds' ? species.reduce((sum, s) => sum + s.count, 0) : 0, species: id === 'birds' ? species.map((s) => ({ ...s, group: 'birds' })) : [], error: null }));
  return { total, datasets, groups, species: groups.flatMap((g) => g.species) };
}

// realCard: the real details card, wired to the controller as src/main.js wires them (onDismiss → cancel, onListEnd → listEnded).
function rig({ revealSpot = null, touch = null, groundClaimed = null, picked = undefined, ground = YELLOWSTONE, near = asNear({ total: 5, species: [{ key: 5232437, count: 5 }], datasets: [{ key: INAT_RG, count: 5 }] }), nearError = null, speciesNear = null, speciesName = null, dataset = null, client: clientOverride = null, defaultArea = false, realCard = false, drawArea = null, depthTexture = true, readLayers = null } = {}) {
  const calls = { near: [], names: [], datasets: [], status: [], list: [], card: [], picked: [], armed: [], armedReasons: [], setLayers: [] };
  const params = { years: 'recent', radiusKm: 10 };
  // groundPrimitives stands in for Cesium's collection, for the default outline; `areas` records the injected outline seam.
  const groundPrimitives = { items: [], add(p) { this.items.push(p); return p; }, remove(p) { const i = this.items.indexOf(p); if (i >= 0) this.items.splice(i, 1); return i >= 0; } };
  // Like Cesium's Viewer, selectedEntityChanged fires only when the selected value changes.
  const selection = { handlers: [], value: undefined };
  const viewer = {
    scene: { canvas: { style: {} }, pick: () => picked, pickPositionSupported: false, pickPosition: () => undefined, globe: { ellipsoid: Cesium.Ellipsoid.WGS84 }, groundPrimitives, frameState: { context: { depthTexture } } },
    camera: { pickEllipsoid: () => ground },
    clock: { currentTime: 'now' },
    selectedEntityChanged: { addEventListener: (fn) => selection.handlers.push(fn) },
    get selectedEntity() { return selection.value; },
    set selectedEntity(value) {
      if (value === selection.value) return;
      selection.value = value;
      for (const fn of selection.handlers) fn(value);
    },
  };
  const areas = { drawn: [], cleared: [] };
  const areaSeam = defaultArea ? {} : {
    drawArea: drawArea || ((area) => { const handle = { ...area }; areas.drawn.push(handle); return handle; }),
    clearArea: (handle) => { areas.cleared.push(handle); },
  };
  const client = clientOverride || {
    speciesNear: async (args, options) => {
      calls.near.push(args);
      if (speciesNear) return speciesNear(args, options);
      if (nearError) throw nearError;
      return near;
    },
    speciesName: async (key, options) => {
      calls.names.push(key);
      if (speciesName) return speciesName(key, options);
      return { key, scientificName: 'Branta canadensis', commonName: 'Canada Goose' };
    },
    dataset: async (key, options) => {
      calls.datasets.push(key);
      if (dataset) return dataset(key, options);
      return { key, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x' };
    },
  };
  // calls.card keeps status and list calls in one ordered log (fake card only).
  let controller = null;
  const cardDoc = realCard ? fakeCardDoc() : null;
  const card = realCard
    ? createDetailsCard({ viewer, doc: cardDoc, sanitize: (html) => html, onDismiss: () => controller.cancel(), onListEnd: () => controller.listEnded() })
    : {
      showStatus: (s) => { calls.status.push(s); calls.card.push({ kind: 'status', ...s }); },
      showList: (l) => { calls.list.push(l); calls.card.push({ kind: 'list', ...l }); },
      setLayers: (rows) => { calls.setLayers.push(rows); },
    };
  // Records keydown listeners so a test can press a key.
  const doc = {
    keydown: [],
    addEventListener(type, fn) { if (type === 'keydown') this.keydown.push(fn); },
    press(key) { for (const fn of this.keydown) fn({ key }); },
  };
  controller = createWhatLivesHere({
    viewer,
    client,
    card,
    getParams: () => ({ ...params }),
    onPickSpecies: (p) => calls.picked.push(p),
    onArmedChange: (on, reason) => { calls.armed.push(on); calls.armedReasons.push(reason ?? null); },
    handlerFor: () => ({ setInputAction() {}, destroy() {} }),
    doc,
    ...(readLayers ? { readLayers } : {}),
    ...(groundClaimed ? { groundClaimed } : {}),
    ...(revealSpot ? { revealSpot } : {}),
    ...(touch ? { touch } : {}),
    ...areaSeam,
  });
  return { controller, calls, viewer, doc, params, areas, groundPrimitives, card, cardDoc };
}

// A GBIF search that stays pending until the test settles it. Like fetch, it rejects with the abort reason as soon
// as its signal aborts.
function pendingNear() {
  const searches = [];
  const speciesNear = (args, { signal }) => new Promise((resolve, reject) => {
    searches.push({ args, signal, resolve, reject });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  return { searches, speciesNear };
}

// Records console.error calls, rather than only silencing them, so a test can assert what was logged.
async function captureConsoleError(fn) {
  const logged = [];
  const original = console.error;
  console.error = (...args) => { logged.push(args); };
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return logged;
}

test('classifyClick: marker, sky, ground', () => {
  assert.equal(classifyClick({ picked: { id: 'occ:1' }, position: YELLOWSTONE }), 'entity');
  assert.equal(classifyClick({ picked: { primitive: {} }, position: YELLOWSTONE }), 'ground', 'a pick without an id (terrain, 3D tiles) is ground');
  // M6 (final review): some layers carry their id on the picked primitive, which Cesium's own pickEntity reads (picked.id ?? picked.primitive.id):
  // a submarine cable's { reference } (telegeographySubmarineCables.js resolvePickRecord) and a FIRMS fire's string id (firmsHeatmap.js pickedFire).
  // Both are entity clicks, so the layer's own click wins and no search runs.
  assert.equal(classifyClick({ picked: { primitive: { id: { reference: 'cable:2africa' } } }, position: YELLOWSTONE }), 'entity', 'a cable, id on the primitive');
  assert.equal(classifyClick({ picked: { primitive: { id: 'firms:VIIRS:1' } }, position: YELLOWSTONE }), 'entity', 'a FIRMS fire, id on the primitive');
  assert.equal(classifyClick({ picked: { primitive: { id: undefined }, content: {} }, position: YELLOWSTONE }), 'ground', 'a 3D tile feature: its tileset has no id');
  assert.equal(classifyClick({ picked: undefined, position: null }), 'sky');
  assert.equal(classifyClick({ picked: undefined, position: YELLOWSTONE }), 'ground');
});

test('unarmed clicks do nothing; a marker click sends no query and stays armed', () => {
  const unarmed = rig();
  assert.equal(unarmed.controller.handleClick(CLICK), null, 'a ground click before arming');
  assert.equal(unarmed.calls.near.length, 0);
  const { controller, calls } = rig({ picked: { id: 'occ:blue-whale:2026-09-01:0' } });
  controller.arm();
  assert.equal(controller.handleClick(CLICK), null);
  assert.equal(calls.near.length, 0);
  assert.equal(controller.armed, true);
});

test('a ground click sends exactly one GBIF search at the clicked point and lists the names', async () => {
  const { controller, calls, viewer } = rig();
  controller.arm();
  assert.equal(viewer.scene.canvas.style.cursor, 'crosshair');
  assert.deepEqual(calls.armed, [true]);
  await controller.handleClick(CLICK);
  assert.deepEqual(calls.armedReasons, ['arm', 'pick'], 'a ground click disarms as a pick');
  assert.equal(calls.near.length, 1);
  assert.equal(calls.near[0].radiusKm, 10);
  assert.equal(calls.near[0].years, 'recent');
  assert.ok(Math.abs(calls.near[0].lat - 44.46) < 1e-6 && Math.abs(calls.near[0].lon + 110.83) < 1e-6);
  assert.equal(controller.armed, false);
  assert.equal(viewer.scene.canvas.style.cursor, '');
  assert.equal(calls.list.length, 1);
  const list = calls.list[0];
  assert.equal(list.heading, HEADING);
  assert.match(list.filterLine, /^CC0 and CC BY records · \d{4}–\d{4} · within 10 km · 5 records$/);
  assert.match(list.footerHref, /^https:\/\/www\.gbif\.org\/occurrence\/search\?/);
  assert.equal(list.footer, 'Occurrence data: GBIF.org, CC0 and CC BY records only');
  assert.deepEqual(list.entries, [{ key: 5232437, count: 5, scientificName: 'Branta canadensis', commonName: 'Canada Goose', error: undefined, group: 'birds' }]);
  assert.deepEqual(list.datasets, [{ key: INAT_RG, count: 5, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x', error: undefined }], 'R-7u: the top datasets, looked up');
  list.onRow({ key: 5232437, primary: 'Canada Goose', secondary: 'Branta canadensis' });
  assert.deepEqual(calls.picked, [{ taxonKey: 5232437, name: 'Canada Goose', scientificName: 'Branta canadensis' }]);
  // review #216: no common name, so the primary name is the scientific one and is passed (no second lookup); a failed lookup's is not
  list.onRow({ key: 9, primary: 'Ursus arctos', secondary: '' });
  list.onRow({ key: 10, primary: 'GBIF taxon 10', secondary: '', note: 'name lookup failed: HTTP 503' });
  assert.deepEqual(calls.picked.slice(1), [{ taxonKey: 9, name: 'Ursus arctos', scientificName: 'Ursus arctos' }, { taxonKey: 10, name: 'GBIF taxon 10', scientificName: null }]);
  assert.equal(controller.handleClick(CLICK), null, 'one query per arming');
  assert.equal(calls.near.length, 1);
});

// R-7u: the listed datasets are looked up for their title and DOI beside the names; a failed lookup is listed with its error and logged.
test('dataset lookups run beside the name lookups, in facet order; a failed one is listed with its error', async () => {
  const { controller, calls } = rig({
    near: asNear({ total: 9, species: [{ key: 5232437, count: 9 }], datasets: [{ key: INAT_RG, count: 7 }, { key: OTHER_DATASET, count: 2 }] }),
    dataset: async (key) => {
      if (key === OTHER_DATASET) throw new Error('HTTP 503');
      return { key, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x' };
    },
  });
  controller.arm();
  const logged = await captureConsoleError(() => controller.handleClick(CLICK));
  assert.deepEqual(calls.datasets, [INAT_RG, OTHER_DATASET]);
  assert.equal(calls.list.length, 1);
  assert.deepEqual(calls.list[0].datasets, [
    { key: INAT_RG, count: 7, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x', error: undefined },
    { key: OTHER_DATASET, count: 2, title: null, doi: null, error: 'HTTP 503' },
  ]);
  assert.deepEqual(logged.map(([label, context]) => [label, context.key, context.error?.message]), [['[what-lives-here] dataset lookup failed', OTHER_DATASET, 'HTTP 503']]);
});

// R-7u: dataset lookups take the search's signal, like the name lookups: a cancel, or arming for a new search, aborts them, and the aborted
// search lists nothing; the next search lists normally.
test('a cancel or a new arming aborts pending dataset lookups, and only the search that finishes is listed', async () => {
  const lookups = [];
  const dataset = (key, { signal }) => new Promise((resolve, reject) => {
    lookups.push({ key, signal, resolve });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const { controller, calls } = rig({ dataset });
  controller.arm();
  const cancelled = controller.handleClick(CLICK);
  await until(() => lookups.length >= 1, 'the first dataset lookup');
  controller.cancel();
  assert.equal(lookups[0].signal.aborted, true, 'cancel aborts the dataset lookup');
  assert.equal(await cancelled, null);

  controller.arm();
  const replaced = controller.handleClick(CLICK);
  await until(() => lookups.length >= 2, 'the second dataset lookup');
  controller.arm();
  assert.equal(lookups[1].signal.aborted, true, 'arming for a new search aborts the lookup in flight');
  assert.equal(await replaced, null);

  const finished = controller.handleClick(CLICK);
  await until(() => lookups.length >= 3, 'the third dataset lookup');
  assert.equal(lookups[2].signal.aborted, false);
  lookups[2].resolve({ key: INAT_RG, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x' });
  assert.notEqual(await finished, null);
  assert.equal(calls.list.length, 1, 'only the finished search is listed');
  assert.equal(calls.list[0].datasets[0].title, 'iNaturalist Research-grade Observations');
});

test('sky keeps it armed; zero records and failures are different messages', async () => {
  const sky = rig({ ground: null });
  sky.controller.arm();
  assert.equal(sky.controller.handleClick(CLICK), null);
  assert.equal(sky.controller.armed, true);
  assert.match(sky.calls.status.at(-1).message, /Click on the globe/);

  const empty = rig({ near: asNear({ total: 0, species: [], datasets: [] }) });
  empty.controller.arm();
  await empty.controller.handleClick(CLICK);
  assert.match(empty.calls.status.at(-1).message, /^No CC0\/CC BY records within 10 km for \d{4}–\d{4}\. Try a larger radius or all years\.$/);
  assert.equal(empty.calls.list.length, 0);

  const down = rig({ nearError: new Error('HTTP 503') });
  down.controller.arm();
  const originalError = console.error;
  console.error = () => {};
  try {
    await down.controller.handleClick(CLICK);
  } finally {
    console.error = originalError;
  }
  const failure = down.calls.status.at(-1);
  assert.equal(failure.message, 'GBIF search failed (HTTP 503)');
  assert.equal(typeof failure.retry, 'function');
});

test('re-arming and clicking again supersedes a pending search: only the second list shows, and no failure', async () => {
  const pending = pendingNear();
  const r = rig({ speciesNear: pending.speciesNear });
  let cardCallsBeforeSecond = 0;
  const logged = await captureConsoleError(async () => {
    r.controller.arm();
    const first = r.controller.handleClick(CLICK);
    r.controller.arm();
    r.viewer.camera.pickEllipsoid = () => DENALI;
    cardCallsBeforeSecond = r.calls.card.length;
    const second = r.controller.handleClick(CLICK);
    assert.equal(pending.searches.length, 2, 'two searches were sent');
    const [a, b] = pending.searches;
    b.resolve(asNear({ total: 7, species: [{ key: 5232437, count: 7 }], datasets: [] }));
    await second;
    a.resolve(asNear({ total: 3, species: [{ key: 5232437, count: 3 }], datasets: [] }));
    await first;
    assert.equal(a.signal.aborted, true, 'the first search was aborted');
  });
  const afterSecond = r.calls.card.slice(cardCallsBeforeSecond);
  assert.deepEqual(afterSecond.map((c) => c.kind), ['status', 'list'], 'after the second click: its Searching status and its list, nothing from the first search');
  assert.equal(afterSecond[0].message, 'Searching GBIF within 10 km…');
  assert.match(afterSecond[1].filterLine, / · 7 records$/, 'the list is the second search, not the first');
  assert.ok(Math.abs(r.calls.near[1].lat - 63.0692) < 1e-6, 'the second search is at the second point');
  assert.equal(r.calls.card.some((c) => /GBIF search failed/.test(c.message ?? '')), false, 'no failure status');
  assert.deepEqual(logged, [], 'nothing logged for a superseded search');
});

test('a Retry started while an earlier search is still pending supersedes it', async () => {
  const pending = pendingNear();
  const r = rig({ speciesNear: pending.speciesNear });
  r.controller.arm();
  await captureConsoleError(async () => {
    const failed = r.controller.handleClick(CLICK);
    pending.searches[0].reject(new Error('HTTP 503'));
    await failed;
  });
  const { retry } = r.calls.status.at(-1);
  const older = retry();
  const newer = retry();
  assert.equal(pending.searches.length, 3, 'each Retry sends a search');
  const [, olderSearch, newerSearch] = pending.searches;
  newerSearch.resolve(asNear({ total: 7, species: [{ key: 5232437, count: 7 }], datasets: [] }));
  await newer;
  olderSearch.resolve(asNear({ total: 3, species: [{ key: 5232437, count: 3 }], datasets: [] }));
  await older;
  assert.equal(r.calls.list.length, 1, 'only one list reaches the card');
  assert.match(r.calls.list[0].filterLine, / · 7 records$/, 'and it is the newer search');
  assert.equal(r.calls.card.at(-1).kind, 'list');
  assert.equal(olderSearch.signal.aborted, true, 'the older search was aborted');
});

test('arming again cancels a search still in flight, so the prompt stays on the card', async () => {
  const pending = pendingNear();
  const r = rig({ speciesNear: pending.speciesNear });
  r.controller.arm();
  const first = r.controller.handleClick(CLICK);
  r.controller.arm();
  const [old] = pending.searches;
  old.resolve(asNear({ total: 5, species: [{ key: 5232437, count: 5 }], datasets: [] }));
  await first;
  const last = r.calls.card.at(-1);
  // Fix round 5 (critic r3 N3, r4 N4): the prompt names a cancel that works on touch (the card's ×) as well as Escape.
  assert.deepEqual({ kind: last.kind, message: last.message }, { kind: 'status', message: 'Click a spot on the globe. Esc or × cancels.' }, 'the prompt is still the last card call');
  assert.equal(r.calls.list.length, 0, 'the old search listed nothing');
  assert.equal(old.signal.aborted, true, 'arming aborted the old search');
  assert.equal(r.controller.armed, true);
});

test('a failed search logs exactly one console.error with the point, radius and years', async () => {
  const r = rig({ nearError: new Error('HTTP 503') });
  r.controller.arm();
  const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.equal(logged.length, 1, 'exactly one console.error');
  const [label, context] = logged[0];
  assert.match(label, /GBIF search failed/);
  assert.ok(Math.abs(context.lat - 44.46) < 1e-6 && Math.abs(context.lon + 110.83) < 1e-6, 'logs the point');
  assert.equal(context.radiusKm, 10);
  assert.equal(context.years, 'recent');
  assert.equal(context.error.message, 'HTTP 503');
});

test('Retry on a failed search sends a new search at the same point, with the radius and years in force at retry time', async () => {
  let attempts = 0;
  const r = rig({
    speciesNear: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('HTTP 503');
      return asNear({ total: 2, species: [{ key: 5232437, count: 2 }], datasets: [] });
    },
  });
  r.controller.arm();
  await captureConsoleError(() => r.controller.handleClick(CLICK));
  const { retry } = r.calls.status.at(-1);
  r.params.radiusKm = 50;
  r.params.years = 'all';
  await retry();
  assert.equal(r.calls.near.length, 2, 'Retry sends a second search');
  assert.equal(r.calls.near[1].radiusKm, 50);
  assert.equal(r.calls.near[1].years, 'all');
  assert.equal(r.calls.near[1].lat, r.calls.near[0].lat);
  assert.equal(r.calls.near[1].lon, r.calls.near[0].lon);
  assert.equal(r.calls.card.at(-1).filterLine, 'CC0 and CC BY records · all years · within 50 km · 2 records');
});

// Live 2026-12-08: GBIF answered the area search 429 while the 7 group searches answered, and the card said only "GBIF search failed". Now
// the groups list; the filter line has no total, the card says the total and datasets did not load, and its Retry searches again. Positive
// control in the same test: the Retry's full answer lists the total and no notice; and with every search failed the card fails as before.
test('an area search that failed while groups answered lists the groups with a notice and a Retry; every search failed is a failure', async () => {
  let attempts = 0;
  const r = rig({
    speciesNear: async () => {
      attempts += 1;
      const near = asNear({ total: 2, species: [{ key: 5232437, count: 2 }], datasets: [{ key: INAT_RG, count: 2 }] });
      if (attempts === 1) return { ...near, total: null, datasets: [], areaError: 'HTTP\u00a0429', areaStatus: 429 };
      if (attempts === 2) return { ...near, areaError: null, areaStatus: null };
      if (attempts === 3) return { ...near, total: null, datasets: [], areaError: 'HTTP\u00a0500', areaStatus: 500 };
      throw new Error('HTTP\u00a0429');
    },
  });
  r.controller.arm();
  const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
  const busy = r.calls.card.at(-1);
  // 'recent' = the 10 UTC calendar years ending this one, read off the clock: a fixed '2017–2026' failed the clock +400 days job.
  const thisYear = new Date().getUTCFullYear();
  const recent = `${thisYear - 9}–${thisYear}`;
  assert.equal(busy.kind, 'list');
  assert.equal(busy.filterLine, `CC0 and CC BY records · ${recent} · within 10 km`);
  assert.equal(busy.notice.text, 'GBIF was busy: the record total and top datasets did not load (HTTP\u00a0429).');
  assert.deepEqual(busy.datasets, []);
  assert.equal(busy.overview, 'Records by group: birds 2', 'no "other" without the total');
  assert.deepEqual(busy.sections.map((sct) => sct.heading), ['Birds · 2 records']);
  assert.ok(logged.some((args) => /area search failed/.test(String(args[0])) && args[1].error === 'HTTP\u00a0429'));
  assert.ok(!logged.some((args) => /count more records/.test(String(args[0]))), 'no "other" sum against a missing total');
  await busy.notice.retry();
  assert.equal(r.calls.near.length, 2, 'Retry sends a new search');
  const full = r.calls.card.at(-1);
  assert.deepEqual([full.kind, full.filterLine, full.notice], ['list', `CC0 and CC BY records · ${recent} · within 10 km · 2 records`, null]);
  // review #234: "busy" is GBIF's 429; another failure is said as it is
  r.controller.arm();
  await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.equal(r.calls.card.at(-1).notice.text, 'The record total and top datasets did not load (HTTP\u00a0500).');
  // every search failed: speciesNear throws and the card fails, with its Retry
  r.controller.arm();
  await captureConsoleError(() => r.controller.handleClick(CLICK));
  const failed = r.calls.card.at(-1);
  assert.equal(failed.kind, 'status');
  assert.equal(failed.message, 'GBIF search failed (HTTP\u00a0429)');
  assert.equal(typeof failed.retry, 'function');
});

test('Escape while armed disarms (cursor back, onArmedChange(false)); other keys and Escape when not armed change nothing', () => {
  const r = rig();
  r.controller.arm();
  r.doc.press('Enter');
  assert.equal(r.controller.armed, true, 'only Escape cancels');
  r.doc.press('Escape');
  assert.equal(r.controller.armed, false, 'Escape disarms');
  assert.equal(r.viewer.scene.canvas.style.cursor, '');
  assert.deepEqual(r.calls.armed, [true, false]);
  r.doc.press('Escape');
  assert.deepEqual(r.calls.armed, [true, false], 'Escape when not armed reports nothing');
  // Fix round 3 (critic r2 S1): each change says why, so a panel cleared for the pick can come back on a cancel and stay away after a pick.
  assert.deepEqual(r.calls.armedReasons, ['arm', 'cancel']);
  assert.equal(r.controller.handleClick(CLICK), null, 'a click after Escape sends nothing');
  assert.equal(r.calls.near.length, 0);
});

// M2 (final review): an Escape the species search already handled (it hid the suggestion list) does not also disarm What lives here.
test('an Escape another control handled keeps What lives here armed; an unhandled Escape disarms', () => {
  const r = rig();
  r.controller.arm();
  for (const listener of r.doc.keydown) listener({ key: 'Escape', defaultPrevented: true });
  assert.equal(r.controller.armed, true, 'a handled Escape keeps it armed');
  assert.deepEqual(r.calls.armed, [true]);
  for (const listener of r.doc.keydown) listener({ key: 'Escape', defaultPrevented: false });
  assert.equal(r.controller.armed, false, 'positive control: an unhandled Escape disarms');
});

test('a failed name lookup falls back to the taxon key and logs the key; the other names still resolve', async () => {
  const r = rig({
    near: asNear({ total: 9, species: [{ key: 5232437, count: 5 }, { key: 2480528, count: 4 }], datasets: [] }),
    speciesName: async (key) => {
      if (key === 2480528) throw new Error('HTTP 503');
      return { key, scientificName: 'Branta canadensis', commonName: 'Canada Goose' };
    },
  });
  r.controller.arm();
  const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.equal(r.calls.list.length, 1, 'the list still shows');
  assert.deepEqual(r.calls.list[0].entries, [
    { key: 5232437, count: 5, scientificName: 'Branta canadensis', commonName: 'Canada Goose', error: undefined, group: 'birds' },
    { key: 2480528, count: 4, scientificName: 'GBIF taxon 2480528', commonName: null, error: 'HTTP 503', group: 'birds' },
  ]);
  assert.equal(logged.length, 1, 'one console.error for the failed name');
  assert.match(logged[0][0], /name lookup failed/);
  assert.equal(logged[0][1].key, 2480528);
});

// R-6b: the card was dismissed while it said "Searching GBIF…"; the search must not reopen it.
test('cancel() aborts the search in flight and disarms; the settled search calls the card nothing', async () => {
  const pending = pendingNear();
  const r = rig({ speciesNear: pending.speciesNear });
  r.controller.arm();
  const search = r.controller.handleClick(CLICK);
  assert.equal(r.calls.card.at(-1).message, 'Searching GBIF within 10 km…');
  const cardCallsAtCancel = r.calls.card.length;
  const logged = await captureConsoleError(async () => {
    r.controller.cancel();
    pending.searches[0].resolve(asNear({ total: 5, species: [{ key: 5232437, count: 5 }], datasets: [] }));
    await search;
  });
  assert.equal(pending.searches[0].signal.aborted, true, 'cancel aborted the search');
  assert.deepEqual(r.calls.card.slice(cardCallsAtCancel), [], 'no card call after cancel');
  assert.equal(r.controller.armed, false);
  assert.deepEqual(logged, [], 'a cancelled search logs nothing');
  r.controller.arm();
  r.controller.cancel();
  assert.equal(r.controller.armed, false, 'cancel disarms an armed controller');
  assert.equal(r.viewer.scene.canvas.style.cursor, '');
  assert.deepEqual(r.calls.armed, [true, false, true, false]);
});

// F9: above 85° or across ±180° the polygon cannot be built. The search uses geoDistance as before, and the card says
// gbif.org can't show the circle, linking the same filters with no location, instead of "GBIF search failed".
test('a click where the circle cannot be a polygon lists species via geoDistance and links gbif.org without a location filter', async () => {
  // the area search counts 4 records, the birds' search lists them, every other group has none
  const searchBody = (url) => {
    const u = new URL(url);
    if (u.searchParams.get('facet') === 'datasetKey') return { count: 4, facets: [] };
    if (u.searchParams.getAll('classKey').join() === '212') return { count: 4, facets: [{ field: 'SPECIES_KEY', counts: [{ name: '5232437', count: 4 }] }] };
    return { count: 0, facets: [] };
  };
  const name = { key: 5232437, canonicalName: 'Branta canadensis', vernacularName: 'Canada Goose' };
  for (const [where, ground, radiusKm] of [['north of 85°', Cesium.Cartesian3.fromDegrees(12.5, 86.2), 10], ['across the antimeridian', Cesium.Cartesian3.fromDegrees(179.8, -16.5), 50]]) {
    const urls = [];
    const client = createBioClient({ fetchImpl: async (url) => { urls.push(url); return { ok: true, status: 200, json: async () => (url.includes('/v1/occurrence/search') ? searchBody(url) : name) }; } });
    const r = rig({ ground, client });
    r.params.radiusKm = radiusKm;
    r.controller.arm();
    const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
    assert.deepEqual(logged, [], `${where}: nothing logged`);
    assert.equal(r.calls.card.some((c) => /failed/.test(c.message ?? '')), false, `${where}: no failure status`);
    const searches = urls.filter((u) => u.includes('/v1/occurrence/search'));
    assert.equal(searches.length, 1 + LIFE_GROUPS.length, `${where}: the area search and every group's were sent`);
    for (const search of searches) {
      const sent = new URL(search);
      assert.equal(sent.searchParams.has('geometry'), false, where);
      assert.match(sent.searchParams.get('geoDistance') ?? '', new RegExp(`,${radiusKm}km$`), where);
    }
    assert.deepEqual(r.calls.list.at(-1).sections.map((s) => s.heading), ['Birds · 4 records'], `${where}: the birds' section`);
    const list = r.calls.list.at(-1);
    assert.ok(list, `${where}: the list shows`);
    assert.equal(list.footerNote, "gbif.org can't show this area as a circle", where);
    assert.equal(list.footer, 'Occurrence data: GBIF.org, CC0 and CC BY records, all locations', where);
    const link = new URL(list.footerHref);
    assert.equal(link.origin + link.pathname, 'https://www.gbif.org/occurrence/search', where);
    assert.deepEqual([...link.searchParams.keys()], ['checklistKey', 'license', 'license', 'year'], `${where}: the checklist, licences and years, no location`);
  }
  const ordinary = rig();
  ordinary.controller.arm();
  await ordinary.controller.handleClick(CLICK);
  assert.doesNotMatch(ordinary.calls.list[0].footerNote ?? '', /circle/, 'positive control: an ordinary point has no circle note');
  assert.match(new URL(ordinary.calls.list[0].footerHref).searchParams.get('geometry') ?? '', /^POLYGON/, 'positive control: and the circle link');
});

// F5: the searched circle is outlined on the globe while its card describes it.
test('a search outlines its circle from the start; a second search replaces the outline; dismissing the card and destroy remove it', async () => {
  const pending = pendingNear();
  const r = rig({ speciesNear: pending.speciesNear });
  r.controller.arm();
  assert.equal(r.areas.drawn.length, 0, 'arming draws nothing');
  const first = r.controller.handleClick(CLICK);
  assert.equal(r.areas.drawn.length, 1, 'drawn when the search starts, before GBIF answers');
  const [a] = r.areas.drawn;
  assert.ok(Math.abs(a.lat - 44.46) < 1e-6 && Math.abs(a.lon + 110.83) < 1e-6, 'at the clicked point');
  assert.equal(a.radiusKm, 10);
  pending.searches[0].resolve(asNear({ total: 5, species: [{ key: 5232437, count: 5 }], datasets: [] }));
  await first;
  assert.deepEqual(r.areas.cleared, [], 'the listed search keeps its outline');

  r.params.radiusKm = 50;
  r.controller.arm();
  r.viewer.camera.pickEllipsoid = () => DENALI;
  const second = r.controller.handleClick(CLICK);
  assert.equal(r.areas.drawn.length, 2, 'the second search draws its own outline');
  assert.equal(r.areas.cleared.length, 1, 'and removes the first one');
  assert.equal(r.areas.cleared[0], a, 'the removed outline is the first one');
  const b = r.areas.drawn[1];
  assert.ok(Math.abs(b.lat - 63.0692) < 1e-6 && b.radiusKm === 50, 'the new outline is the second point and radius');

  const logged = await captureConsoleError(async () => {
    r.controller.cancel(); // what the card's onDismiss calls
    await second;
  });
  assert.deepEqual(logged, []);
  assert.equal(r.areas.cleared.length, 2, 'dismissing the card removes the outline');
  assert.equal(r.areas.cleared[1], b);
  r.controller.cancel();
  assert.equal(r.areas.cleared.length, 2, 'a second dismissal has nothing to remove');

  const d = rig();
  d.controller.arm();
  await d.controller.handleClick(CLICK);
  d.controller.destroy();
  assert.equal(d.areas.cleared.length, 1, 'destroy removes the outline');
  assert.equal(d.areas.cleared[0], d.areas.drawn[0]);
});

// R-7e: the outline lives exactly as long as the card shows that search's status or list (real card, wired as src/main.js).
test("a marker's details replacing the list remove the outline, and deselecting then closes the card with nothing drawn back", async () => {
  const r = rig({ realCard: true });
  r.controller.arm();
  await r.controller.handleClick(CLICK);
  assert.equal(r.card.mode, 'list', 'the list shows');
  assert.equal(r.areas.drawn.length, 1);
  assert.deepEqual(r.areas.cleared, [], 'positive control: the listed search keeps its outline');
  r.viewer.selectedEntity = MARKER; // a marker click: Cesium selects it and the card shows its details
  assert.equal(r.card.mode, 'detail');
  assert.deepEqual(r.areas.cleared, [r.areas.drawn[0]], 'the details replaced the list, so the outline is gone');
  r.viewer.selectedEntity = undefined; // a click on empty globe: Cesium deselects and the card closes
  assert.equal(r.card.element.hidden, true, 'the card is closed');
  assert.equal(r.areas.cleared.length, 1, 'removed once');
  assert.equal(r.areas.drawn.length, 1, 'nothing drawn back');
});

test("a marker's details replacing a search still in flight abort it, so it cannot reopen the list", async () => {
  const pending = pendingNear();
  const r = rig({ realCard: true, speciesNear: pending.speciesNear });
  r.controller.arm();
  const search = r.controller.handleClick(CLICK);
  assert.equal(r.card.mode, 'list', 'the Searching status shows');
  const logged = await captureConsoleError(async () => {
    r.viewer.selectedEntity = MARKER;
    pending.searches[0].resolve(asNear({ total: 5, species: [{ key: 5232437, count: 5 }], datasets: [] }));
    await search;
  });
  assert.equal(pending.searches[0].signal.aborted, true, 'the search was aborted');
  assert.equal(r.card.mode, 'detail', 'the details stay');
  assert.deepEqual(r.areas.cleared, [r.areas.drawn[0]]);
  assert.equal(r.calls.names.length, 0, 'no name lookups for the aborted search');
  assert.deepEqual(logged, []);
});

test('Escape and the close button remove the outline once; arming again removes the previous outline; destroy removes the last', async () => {
  const r = rig({ realCard: true });
  r.controller.arm();
  await r.controller.handleClick(CLICK);
  r.cardDoc.press('Escape');
  assert.equal(r.card.element.hidden, true);
  assert.deepEqual(r.areas.cleared, [r.areas.drawn[0]], 'Escape removed the outline, once');

  r.controller.arm();
  await r.controller.handleClick(CLICK);
  r.card.element.querySelector('.bio-card-close').listeners.click();
  assert.deepEqual(r.areas.cleared, r.areas.drawn, 'the close button removed the second outline, once');

  r.controller.arm();
  await r.controller.handleClick(CLICK);
  assert.equal(r.areas.cleared.length, 2, 'positive control: the third outline shows');
  r.controller.arm();
  assert.deepEqual(r.areas.cleared, r.areas.drawn, 'arming again removed it before any click');
  assert.equal(r.controller.armed, true);
  assert.equal(r.card.mode, 'list', 'the prompt shows');

  await r.controller.handleClick(CLICK);
  assert.equal(r.areas.drawn.length, 4);
  r.controller.destroy();
  assert.deepEqual(r.areas.cleared, r.areas.drawn, 'destroy removed the fourth outline');
});

test('arming again removes the previous outline (fake card)', async () => {
  const r = rig();
  r.controller.arm();
  await r.controller.handleClick(CLICK);
  assert.deepEqual(r.areas.cleared, [], 'positive control: the outline shows after the search');
  r.controller.arm();
  assert.deepEqual(r.areas.cleared, [r.areas.drawn[0]]);
});

// run() catches only synchronous failures, such as the DeveloperError a debug build of Cesium's GroundPolylineGeometry throws at
// construction for fewer than two positions (the release build strips that check). Failures inside
// the primitive's update() or its geometry workers happen later, outside that try/catch.
test('a synchronous failure building the outline is logged with its context and does not stop the search', async () => {
  const r = rig({ drawArea: () => { throw new Error('At least two positions are required.'); } });
  r.controller.arm();
  const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.equal(r.calls.near.length, 1, 'the search was sent');
  assert.equal(r.calls.list.length, 1, 'and its list shows');
  assert.equal(logged.length, 1, 'one console.error');
  const [label, context] = logged[0];
  assert.match(label, /could not outline the searched circle/);
  assert.ok(Math.abs(context.lat - 44.46) < 1e-6 && Math.abs(context.lon + 110.83) < 1e-6, 'logs the point');
  assert.equal(context.radiusKm, 10);
  assert.equal(context.error.message, 'At least two positions are required.');
  r.controller.cancel();
  assert.deepEqual(r.areas.cleared, [], 'nothing was drawn, so nothing is removed');
});

test('where ground polylines are unsupported the default outline logs why and draws nothing; the search still lists', async () => {
  const r = rig({ defaultArea: true, depthTexture: false });
  r.controller.arm();
  const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.equal(r.groundPrimitives.items.length, 0, 'nothing drawn');
  assert.equal(logged.length, 1, 'one console.error');
  assert.match(logged[0][0], /ground polylines need WEBGL_depth_texture/);
  assert.ok(Math.abs(logged[0][1].area.lat - 44.46) < 1e-6 && logged[0][1].area.radiusKm === 10, 'logs the area');
  assert.equal(r.calls.list.length, 1, 'the list still shows');
  r.controller.cancel();
  assert.equal(r.groundPrimitives.items.length, 0);
  await withLineWidthLimits(async () => {
    const supported = rig({ defaultArea: true });
    supported.controller.arm();
    await supported.controller.handleClick(CLICK);
    assert.equal(supported.groundPrimitives.items.length, 1, 'positive control: with WEBGL_depth_texture the same rig draws the outline');
  });
});

test('centreMark: two crossing arms through the clicked point, each end on a circle of CENTRE_MARK_FRACTION of the radius', () => {
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const haversineKm = (a, b) => {
    const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  assert.ok(CENTRE_MARK_FRACTION > 0 && CENTRE_MARK_FRACTION < 0.25, 'a small mark inside the circle');
  for (const [lat, lon, radiusKm] of [[44.46, -110.83, 10], [89.9, 0, 50], [-16.5, 179.99, 50], [0, -180, 1]]) {
    const where = `${lat},${lon} ${radiusKm} km`;
    const centre = { lat, lon };
    const arm = radiusKm * CENTRE_MARK_FRACTION;
    const arms = centreMark({ lat, lon, radiusKm });
    assert.equal(arms.length, 2, where);
    for (const [a, b] of arms) {
      assert.ok(Math.abs(haversineKm(centre, a) / arm - 1) < 1e-6 && Math.abs(haversineKm(centre, b) / arm - 1) < 1e-6, `${where}: both ends on the mark circle`);
      assert.ok(Math.abs(haversineKm(a, b) / (2 * arm) - 1) < 1e-6, `${where}: the arm passes through the clicked point`);
    }
    const [[north], [east]] = arms;
    assert.ok(Math.abs(haversineKm(north, east) / (Math.SQRT2 * arm) - 1) < 1e-3, `${where}: the arms cross at right angles`);
  }
});

test('a Retry replaces the failed search outline with its own', async () => {
  let attempts = 0;
  const r = rig({ speciesNear: async () => { attempts += 1; if (attempts === 1) throw new Error('HTTP 503'); return asNear({ total: 2, species: [{ key: 5232437, count: 2 }], datasets: [] }); } });
  r.controller.arm();
  await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.equal(r.areas.drawn.length, 1, 'a failed search keeps the outline of the spot Retry would search');
  assert.deepEqual(r.areas.cleared, []);
  await r.calls.status.at(-1).retry();
  assert.equal(r.areas.drawn.length, 2);
  assert.equal(r.areas.cleared[0], r.areas.drawn[0]);
});

test('circleOutline: SEARCH_POLYGON_VERTICES (32) points on the radius, longitudes within ±180°, also at a pole and across the antimeridian', () => {
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const haversineKm = (lon1, lat1, lon2, lat2) => {
    const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  for (const [lat, lon, radiusKm] of [[44.46, -110.83, 10], [89.9, 0, 50], [-89.99, 120, 1], [-16.5, 179.8, 50], [0, -180, 10]]) {
    const where = `${lat},${lon} ${radiusKm} km`;
    const points = circleOutline({ lat, lon, radiusKm });
    assert.equal(points.length, SEARCH_POLYGON_VERTICES, where);
    for (const p of points) {
      assert.ok(p.lon >= -180 && p.lon <= 180 && p.lat >= -90 && p.lat <= 90, `${where}: ${p.lon},${p.lat} in range`);
      assert.ok(Math.abs(haversineKm(lon, lat, p.lon, p.lat) / radiusKm - 1) < 1e-6, `${where}: ${p.lon},${p.lat} is on the circle`);
    }
  }
  const across = circleOutline({ lat: -16.5, lon: 179.8, radiusKm: 50 });
  assert.ok(across.some((p) => p.lon < 0) && across.some((p) => p.lon > 0), 'a circle across ±180° has points on both sides');
});

// The drawn outline is the searched area: the same number of vertices as the search polygon, at the same bearings. Every polygon vertex has an
// outline vertex within a quarter of the vertex spacing: the polygon's planar offsets slide its vertices along the circle by up to 4.4% of the
// radius (50 km at -84.9°), while another vertex count or bearings half a step apart would miss by 9.8%.
test('the what-lives-here outline has the vertices of the polygon the search and its gbif.org link use', () => {
  assert.equal(SEARCH_POLYGON_VERTICES, 32);
  const rad = Math.PI / 180;
  const km = (lon1, lat1, lon2, lat2) => 2 * 6371.0088 * Math.asin(Math.sqrt(Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2));
  for (const [lat, lon] of [[44.46, -110.83], [-33.92, 18.42], [70, 25], [-84.9, -174.8]]) {
    for (const radiusKm of [1, 10, 50]) {
      const where = `${lat},${lon} ${radiusKm} km`;
      const polygon = circlePolygonWkt({ lat, lon, radiusKm }).match(/^POLYGON\(\((.*)\)\)$/)[1].split(',').slice(0, -1).map((pair) => pair.split(' ').map(Number));
      const outline = circleOutline({ lat, lon, radiusKm });
      assert.equal(outline.length, polygon.length, `${where}: vertex count`);
      const worst = Math.max(...polygon.map(([pLon, pLat]) => Math.min(...outline.map((o) => km(o.lon, o.lat, pLon, pLat)))));
      assert.ok(worst <= (Math.PI * radiusKm) / SEARCH_POLYGON_VERTICES / 2, `${where}: a polygon vertex is ${(worst * 1000).toFixed(1)} m from the nearest outline vertex`);
    }
  }
});

// Node has no WebGL context, so ContextLimits reports a line-width range of 0 and GroundPolylinePrimitive's render state
// refuses width 1. The test sets the range a real context reports (1 to 1 at least) and restores it.
async function withLineWidthLimits(fn) {
  const saved = [Cesium.ContextLimits._minimumAliasedLineWidth, Cesium.ContextLimits._maximumAliasedLineWidth];
  Cesium.ContextLimits._minimumAliasedLineWidth = 1;
  Cesium.ContextLimits._maximumAliasedLineWidth = 1;
  try {
    await fn();
  } finally {
    [Cesium.ContextLimits._minimumAliasedLineWidth, Cesium.ContextLimits._maximumAliasedLineWidth] = saved;
  }
}

test('the default outline is a ground polyline loop that cannot be picked, added to groundPrimitives and removed on dismiss', () => withLineWidthLimits(async () => {
  const primitive = areaOutlinePrimitive({ lat: 44.46, lon: -110.83, radiusKm: 10 });
  assert.ok(primitive instanceof Cesium.GroundPolylinePrimitive);
  assert.equal(primitive.allowPicking, false, 'clicks on or near the outline fall through to the globe and markers');
  assert.equal(primitive.wildeyeRole, AREA_OUTLINE_ROLE);
  // one primitive, so the centre mark shares the outline's lifecycle and its allowPicking: false
  assert.equal(primitive.geometryInstances.length, 3, 'the circle and the two arms of the centre mark');
  assert.deepEqual(primitive.geometryInstances.map((instance) => instance.geometry.loop), [true, false, false]);

  const r = rig({ defaultArea: true });
  r.controller.arm();
  await r.controller.handleClick(CLICK);
  assert.equal(r.groundPrimitives.items.length, 1, 'one outline while the list shows');
  assert.equal(r.groundPrimitives.items[0].wildeyeRole, AREA_OUTLINE_ROLE);
  assert.equal(r.groundPrimitives.items[0].allowPicking, false);
  r.controller.arm();
  await r.controller.handleClick(CLICK);
  assert.equal(r.groundPrimitives.items.length, 1, 'a second search replaces it');
  r.controller.cancel();
  assert.equal(r.groundPrimitives.items.length, 0, 'dismissing the card removes it');
}));

// Stage 3 "What's here" (grill A14): a ground click also reads every enabled GIBS layer at the spot. Each row is
// labelled with the layer's own date (A7), shows while GBIF is still searching, and never holds up the species list.
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const LC_ROW = { id: 'gibs-landcover', name: 'Land cover', icon: '🗺️', status: 'class', text: 'Evergreen Broadleaf Forests', date: '2024-01-01' };

test('the layer rows show while GBIF is still searching and stay when the list arrives', async () => {
  const lc = deferred();
  const pending = pendingNear();
  const { controller, calls } = rig({ speciesNear: pending.speciesNear, readLayers: () => [{ icon: '🗺️', name: 'Land cover', result: lc.promise }] });
  controller.arm();
  const done = controller.handleClick(CLICK);
  await until(() => pending.searches.length === 1, 'the GBIF search');
  assert.deepEqual(calls.status.at(-1).layers, ['🗺️ Land cover: reading…']);
  lc.resolve(LC_ROW);
  await until(() => calls.setLayers.length === 1, 'the readout row');
  assert.deepEqual(calls.setLayers[0], ['🗺️ Land cover: Evergreen Broadleaf Forests · data of 2024-01-01']);
  pending.searches[0].resolve(asNear({ total: 5, species: [{ key: 5232437, count: 5 }], datasets: [] }));
  await done;
  assert.deepEqual(calls.list.at(-1).layers, ['🗺️ Land cover: Evergreen Broadleaf Forests · data of 2024-01-01']);
});

test('a failed readout marks its row, the species list still shows', async () => {
  const { controller, calls } = await captureConsoleErrorResult(() => {
    const r = rig({ readLayers: () => [
      { icon: '♨️', name: 'Surface temp', result: Promise.reject(new Error('GIBS tile HTTP 500')) },
      { icon: '🗺️', name: 'Land cover', result: Promise.resolve({ ...LC_ROW, status: 'nodata', text: null }) },
    ] });
    return r;
  });
  controller.arm();
  await controller.handleClick(CLICK);
  await until(() => calls.setLayers.length === 2, 'both readout rows');
  assert.equal(calls.list.length, 1, 'the species list shows');
  assert.deepEqual(calls.setLayers.at(-1), ['♨️ Surface temp: ⚠ GIBS tile HTTP 500', '🗺️ Land cover: no data here on 2024-01-01']);
});

test('a newer click drops the older click\'s late rows', async () => {
  const first = deferred();
  let n = 0;
  const { controller, calls } = rig({ readLayers: () => (n++ === 0 ? [{ icon: '🗺️', name: 'Land cover', result: first.promise }] : [{ icon: '🗺️', name: 'Land cover', result: Promise.resolve(LC_ROW) }]) });
  controller.arm();
  const a = controller.handleClick(CLICK);
  controller.arm();
  await controller.handleClick(CLICK);
  await a;
  await until(() => calls.setLayers.length === 1, 'the second click\'s row');
  first.resolve({ ...LC_ROW, text: 'Barren' });
  for (let i = 0; i < 20; i += 1) await tick();
  assert.deepEqual(calls.setLayers, [['🗺️ Land cover: Evergreen Broadleaf Forests · data of 2024-01-01']]);
});

test('each readout status reads as a sentence with its own date', async () => {
  const rows = [
    { ...LC_ROW, status: 'gap', text: null, date: null, observed: '2000-06-01T00' },
    { ...LC_ROW, status: 'viewonly', text: null, date: null, name: 'Night lights', icon: '🌃' },
    { ...LC_ROW, status: 'outside', text: null },
    { ...LC_ROW, status: 'value', text: '25.6 °C', name: 'Surface temp', icon: '♨️', date: '2026-08-21' },
  ];
  const { controller, calls } = rig({ readLayers: () => rows.map((r) => ({ icon: r.icon, name: r.name, result: Promise.resolve(r) })) });
  controller.arm();
  await controller.handleClick(CLICK);
  await until(() => calls.setLayers.length === 4, 'all four rows');
  assert.deepEqual(calls.setLayers.at(-1), [
    '🗺️ Land cover: no data at or before 2000-06-01',
    '🌃 Night lights: view only (no values)',
    '🗺️ Land cover: outside the map',
    '♨️ Surface temp: 25.6 °C · data of 2026-08-21',
  ]);
});

test('with no reader the card calls are exactly as before (no layers field)', async () => {
  const { controller, calls } = rig();
  controller.arm();
  await controller.handleClick(CLICK);
  assert.equal('layers' in calls.status.at(-1), false);
  assert.equal('layers' in calls.list.at(-1), false);
  assert.equal(calls.setLayers.length, 0);
});

async function captureConsoleErrorResult(fn) {
  const original = console.error;
  console.error = () => {};
  try { return await fn(); } finally { console.error = original; }
}

test('readLayers throwing does not take the species search down with it', async () => {
  // readLayers was called bare inside run(): a synchronous throw ended the whole search (stage 3 review minor).
  const { controller, calls } = await captureConsoleErrorResult(() => rig({ readLayers: () => { throw new Error('layer list broke'); } }));
  controller.arm();
  await controller.handleClick(CLICK);
  assert.equal(calls.near.length, 1, 'the GBIF search still ran');
  assert.equal(calls.list.length, 1, 'and its list still shows');
  assert.deepEqual(calls.list.at(-1).layers, ['⚠ map layers could not be read: layer list broke']);
});

test('a layer turned off before its reading lands says so, instead of reading… forever', async () => {
  // readoutAt resolves null for a disabled layer; layerRowText(null) threw inside .then and the row never left "reading…".
  const { controller, calls } = rig({ readLayers: () => [{ icon: '🗺️', name: 'Land cover', result: Promise.resolve(null) }] });
  controller.arm();
  await controller.handleClick(CLICK);
  await until(() => calls.setLayers.length === 1, 'the row');
  assert.deepEqual(calls.setLayers.at(-1), ['🗺️ Land cover: turned off before it was read']);
});

test('a gap with no selected time does not end on an empty date', () => {
  assert.equal(layerRowText({ ...LC_ROW, status: 'gap', observed: null }), '🗺️ Land cover: no date served yet');
  assert.equal(layerRowText({ ...LC_ROW, status: 'gap', observed: '2000-06-01T00' }), '🗺️ Land cover: no data at or before 2000-06-01');
});

// critic 2026-12-05: a click on sea surface temperature gave coordinates and no temperature; only an armed WHAT LIVES HERE read layers.
const SST_ROW = { id: 'oisst', name: 'Sea surface temperature', icon: '🌡️', status: 'value', text: '26 °C', date: '2026-12-03' };
const SST = () => [{ icon: '🌡️', name: 'Sea surface temperature', result: Promise.resolve(SST_ROW) }];

test('not armed, a ground click with a value layer on reads it at the spot, marks the spot, and searches nothing', async () => {
  const { controller, calls, areas } = rig({ readLayers: SST });
  const done = controller.handleClick(CLICK);
  assert.ok(done, 'a reading started');
  assert.equal(calls.status.length, 1);
  assert.equal(calls.status[0].heading, SPOT_HEADING);
  assert.match(calls.status[0].message, /^44\.46\W+N, 110\.83\W+W$/, 'the spot, as the pointer readout writes it');
  assert.deepEqual(calls.status[0].layers, ['🌡️ Sea surface temperature: reading…']);
  await done;
  assert.deepEqual(calls.setLayers.at(-1), ['🌡️ Sea surface temperature: 26 °C · data of 2026-12-03']);
  assert.equal(calls.near.length, 0, 'no GBIF search');
  assert.equal(areas.drawn.length, 1);
  assert.ok(areas.drawn[0].markKm > 0 && areas.drawn[0].radiusKm === undefined, 'a cross, not a search circle');
  assert.equal(controller.armed, false);
});

test('not armed: no value layer on, a marker or the sky does nothing; armed, the same click still searches', async () => {
  const none = rig({ readLayers: () => [] });
  assert.equal(none.controller.handleClick(CLICK), null);
  assert.equal(none.calls.status.length + none.areas.drawn.length, 0);
  const marker = rig({ readLayers: SST, picked: { id: 'occ:1' } });
  assert.equal(marker.controller.handleClick(CLICK), null);
  const sky = rig({ readLayers: SST, ground: null });
  assert.equal(sky.controller.handleClick(CLICK), null);
  assert.equal(marker.calls.status.length + sky.calls.status.length, 0);
  // positive control: armed, a ground click is a species search with the rows beside it
  const armed = rig({ readLayers: SST });
  armed.controller.arm();
  await armed.controller.handleClick(CLICK);
  assert.equal(armed.calls.near.length, 1);
  assert.equal(armed.calls.list.at(-1).heading, HEADING);
});

test('a spot reading replaces a search: the search is aborted and its circle goes; arming again removes the cross and drops late rows', async () => {
  const sst = deferred();
  const pending = pendingNear();
  const { controller, calls, areas } = rig({ speciesNear: pending.speciesNear, readLayers: () => [{ icon: '🌡️', name: 'Sea surface temperature', result: sst.promise }] });
  controller.arm();
  void controller.handleClick(CLICK);
  await until(() => pending.searches.length === 1, 'the GBIF search');
  const reading = controller.handleClick(CLICK); // not armed any more: a spot reading
  assert.equal(pending.searches[0].signal.aborted, true, 'the search is aborted');
  assert.deepEqual(areas.cleared, [areas.drawn[0]], 'its circle is gone');
  assert.ok(areas.drawn[1].markKm > 0);
  controller.arm();
  assert.deepEqual(areas.cleared, [areas.drawn[0], areas.drawn[1]], 'arming removes the cross');
  sst.resolve(SST_ROW);
  await reading;
  assert.deepEqual(calls.setLayers.filter((rows) => rows.some((r) => r.includes('26 °C'))), [], 'the late row does not land on the prompt');
});

test('a spot reading whose layer list throws says so on the card and logs it', async () => {
  const logged = await captureConsoleError(async () => {
    const { controller, calls } = rig({ readLayers: () => { throw new Error('boom'); } });
    await controller.handleClick(CLICK);
    assert.deepEqual(calls.status.at(-1).layers, ['⚠ map layers could not be read: boom']);
  });
  assert.equal(logged.length, 1);
  assert.match(String(logged[0][0]), /could not list the map layers/);
});

test('spotMark: a north–south and an east–west arm through the spot, each end markKm away', () => {
  const [ns, ew] = spotMark({ lat: 10, lon: 20, markKm: 111.2 });
  assert.ok(Math.abs(ns[0].lat - 11) < 0.01 && Math.abs(ns[1].lat - 9) < 0.01 && Math.abs(ns[0].lon - 20) < 1e-6);
  assert.ok(Math.abs(ew[0].lon - ew[1].lon) > 1.9 && Math.abs(ew[0].lat - 10) < 0.01);
  // the default primitive draws the cross alone for a spot, circle and cross for a search
  assert.equal(areaOutlinePrimitive({ lat: 10, lon: 20, markKm: 5 }).geometryInstances.length, 2);
  assert.equal(areaOutlinePrimitive({ lat: 10, lon: 20, radiusKm: 10 }).geometryInstances.length, 3);
});

test('review #211: not armed, a click another layer claims (a bird radar\'s drape) is left to it; armed, it is still a search', async () => {
  const claimed = rig({ readLayers: SST, groundClaimed: () => true });
  assert.equal(claimed.controller.handleClick(CLICK), null);
  assert.equal(claimed.calls.status.length + claimed.areas.drawn.length, 0, 'no card, no cross over the radar popup');
  claimed.controller.arm();
  await claimed.controller.handleClick(CLICK);
  assert.equal(claimed.calls.near.length, 1, 'armed, the search is the click\'s (birds stands aside by its own guard)');
  // positive control: unclaimed, the same click reads the spot
  const free = rig({ readLayers: SST, groundClaimed: () => false });
  await free.controller.handleClick(CLICK);
  assert.equal(free.calls.status[0].heading, SPOT_HEADING);
});

// critic 2026-12-05: on a phone the prompt said "Click" and "Esc" (no Escape key there), and the result card covered the
// tapped spot. A touch screen is told to tap and that × cancels; each card about a spot asks revealSpot to keep it in view.
test('a touch screen is told to tap and that × cancels; a mouse to click, with Esc', () => {
  const phone = rig({ touch: () => true, ground: null });
  phone.controller.arm();
  assert.equal(phone.calls.status.at(-1).message, 'Tap a spot on the globe. × cancels.');
  phone.controller.handleClick(CLICK);
  assert.equal(phone.calls.status.at(-1).message, 'Tap on the globe, not the sky.');
  const desk = rig({ touch: () => false, ground: null });
  desk.controller.arm();
  assert.equal(desk.calls.status.at(-1).message, 'Click a spot on the globe. Esc or × cancels.');
  desk.controller.handleClick(CLICK);
  assert.equal(desk.calls.status.at(-1).message, 'Click on the globe, not the sky.');
});

test('the spot is revealed after a spot reading, after the search status and again after the taller list', async () => {
  const shown = [];
  const spot = rig({ readLayers: SST, revealSpot: (p) => shown.push({ ...p, after: 'spot' }) });
  await spot.controller.handleClick(CLICK);
  assert.equal(shown.length, 1);
  assert.ok(Math.abs(shown[0].lat - 44.46) < 1e-6 && Math.abs(shown[0].lon + 110.83) < 1e-6);
  const searched = [];
  const search = rig({ revealSpot: (p) => searched.push(p) });
  search.controller.arm();
  await search.controller.handleClick(CLICK);
  assert.equal(searched.length, 2, 'status, then list');
  // a search names its circle's radius, so the circle is kept in view too (critic 4, 2026-12-08); a read spot is a cross, with no radius
  assert.deepEqual(searched.map((p) => p.radiusKm), [10, 10]);
  assert.equal(shown[0].radiusKm, undefined);
  // positive control: a marker click or no value layer reveals nothing
  const none = [];
  rig({ readLayers: () => [], revealSpot: (p) => none.push(p) }).controller.handleClick(CLICK);
  assert.equal(none.length, 0);
});

// review #215: the empty and failed searches end on a card of their own, longer than "Searching…" (and the failure adds Retry),
// so each is revealed too.
test('the spot is revealed again when a search finds nothing or fails', async () => {
  const empty = [];
  const e = rig({ near: asNear({ total: 0, species: [], datasets: [] }), revealSpot: (p) => empty.push(p) });
  e.controller.arm();
  await e.controller.handleClick(CLICK);
  assert.match(e.calls.status.at(-1).message, /^No CC0\/CC BY records/);
  assert.equal(empty.length, 2, 'status, then the no-records card');
  const failed = [];
  const f = rig({ nearError: new Error('HTTP 503'), revealSpot: (p) => failed.push(p) });
  f.controller.arm();
  await f.controller.handleClick(CLICK);
  assert.match(f.calls.status.at(-1).message, /^GBIF search failed/);
  assert.equal(failed.length, 2, 'status, then the failure card');
});

test('a yearly layer\'s row names its year (dateLabel); a day stays a day', () => {
  assert.equal(layerRowText({ ...LC_ROW, dateLabel: '2024' }), '🗺️ Land cover: Evergreen Broadleaf Forests · data of 2024');
  assert.equal(layerRowText({ ...LC_ROW, status: 'nodata', dateLabel: '2024' }), '🗺️ Land cover: no data here in 2024');
  assert.equal(layerRowText({ ...LC_ROW, status: 'nodata' }), '🗺️ Land cover: no data here on 2024-01-01');
  assert.equal(layerRowText(LC_ROW), '🗺️ Land cover: Evergreen Broadleaf Forests · data of 2024-01-01');
});

// critic 2026-12-05: a list 98% from eBird gave no hint that it ranks what birders log. One dataset holding half or more of the
// records gets its share in the datasets heading; a mixed list keeps the plain heading. Live QA 2026-12-07: as a foot note
// joined to the circle note it took three lines and starved the species rows, so it lives in the heading's one line.
test('datasetLean puts the share of a dataset holding at least half the records in the datasets heading', async () => {
  const { datasetLean, LEAN_SHARE } = await import('./whatLivesHere.js');
  assert.equal(LEAN_SHARE, 0.5);
  const ebird = { total: 1000, datasets: [{ key: 'a', count: 30 }, { key: 'b', count: 970 }] };
  assert.equal(datasetLean({ total: 1000, datasets: [{ key: 'b', count: 970 }, { key: 'a', count: 30 }] }, []), 'Top datasets · one holds 97% of records');
  assert.equal(datasetLean(ebird, [{ title: 'iNat' }, { title: 'eBird' }]), 'Top datasets · eBird holds 97% of records', 'not listed first: named');
  assert.equal(datasetLean({ total: 10, datasets: [{ key: 'a', count: 5 }] }, [{ title: null }]), 'Top datasets · one holds 50% of records', 'at the bound');
  assert.equal(datasetLean({ total: 10, datasets: [{ key: 'a', count: 4 }, { key: 'b', count: 4 }] }, []), null, 'positive control: mixed');
  assert.equal(datasetLean({ total: 0, datasets: [] }, []), null);
  // through the card: the default rig's one dataset holds all 5 records
  const r = rig();
  r.controller.arm();
  await r.controller.handleClick(CLICK);
  assert.equal(r.calls.list[0].datasetsHeading, 'Top datasets · one holds 100% of records');
  assert.equal(r.calls.list[0].footerNote, null, 'the foot note is the circle note alone, and this circle is one');
});

// Critic 2026-12-07: Central Park, 10 km, listed 10 birds and "98% of records from the first" (eBird). The card names every group with
// records and its count in one line, then each group's top species under its own heading. Counts from the live searches, 2026-12-07.
const CENTRAL_PARK = (() => {
  const totals = { birds: 3711162, mammals: 980, herps: 292, fish: 0, insects: 6066, plants: 23436, fungi: 600 };
  const groups = LIFE_GROUPS.map(({ id, label, short }, i) => ({ id, label, short, total: totals[id], species: totals[id] ? [{ key: 100 + i, count: 10, group: id }] : [], error: null }));
  return { total: 3745233, datasets: [], groups, species: groups.flatMap((g) => g.species) };
})();

test('groupsOverview names each group with records, most first, then the records in none of them, said as records in no listed group', () => {
  // critic 5 (2026-12-08): "other 2.6K" read as a group named Other, which the list has no heading for
  assert.equal(groupsOverview(CENTRAL_PARK), 'Records by group: birds 3.7M · plants 23.4K · insects 6.1K · mammals 980 · fungi & lichens 600 · reptiles & amphibians 292 · 2.7K in no listed group');
  // a failed group is named as failed, and the rest cannot be told apart then
  const failed = { ...CENTRAL_PARK, groups: CENTRAL_PARK.groups.map((g) => (g.id === 'plants' ? { ...g, total: null, species: [], error: 'timeout' } : g)) };
  assert.equal(groupsOverview(failed), 'Records by group: birds 3.7M · insects 6.1K · mammals 980 · fungi & lichens 600 · reptiles & amphibians 292 · plants: search failed');
  // nothing in any group: only the records in none
  const none = { total: 12, datasets: [], groups: LIFE_GROUPS.map(({ id, label, short }) => ({ id, label, short, total: 0, species: [], error: null })), species: [] };
  assert.equal(groupsOverview(none), 'Records by group: 12 in no listed group');
  // every part of the line but that one is a listed group's short name: nothing else reads as a group
  const shorts = new Set(LIFE_GROUPS.map((g) => g.short));
  const parts = groupsOverview(CENTRAL_PARK).replace('Records by group: ', '').split(' · ');
  assert.deepEqual(parts.filter((part) => !shorts.has(part.replace(/ [\d.]+[KM]?$/, ''))), ['2.7K in no listed group']);
});

test('groupSections: a heading per group with species, most records first, each with its own entries', () => {
  const entries = CENTRAL_PARK.species.map((s) => ({ key: s.key, count: s.count, scientificName: `S${s.key}`, commonName: null, group: s.group }));
  const sections = groupSections(CENTRAL_PARK, entries);
  assert.deepEqual(sections.map((s) => s.heading), ['Birds · 3,711,162 records', 'Plants · 23,436 records', 'Insects · 6,066 records', 'Mammals · 980 records', 'Fungi and lichens · 600 records', 'Reptiles and amphibians · 292 records']);
  assert.ok(sections.every((s) => s.entries.length === 1 && s.entries.every((e) => e.group === LIFE_GROUPS.find((g) => s.heading.startsWith(g.label)).id)));
  // a failed group keeps a section, last, that says so; a group with records but no species (genus-level only) has none
  const mixed = { ...CENTRAL_PARK, groups: CENTRAL_PARK.groups.map((g) => (g.id === 'birds' ? { ...g, total: null, species: [], error: 'HTTP 503' } : g.id === 'fungi' ? { ...g, species: [] } : g)) };
  const headings = groupSections(mixed, entries.filter((e) => e.group !== 'birds' && e.group !== 'fungi')).map((s) => s.heading);
  assert.deepEqual(headings, ['Plants · 23,436 records', 'Insects · 6,066 records', 'Mammals · 980 records', 'Reptiles and amphibians · 292 records', 'Birds: GBIF search failed (HTTP 503)']);
});

test('the card shows the overview and the group sections; a group search that failed is logged with the group', async () => {
  const near = { ...CENTRAL_PARK, groups: CENTRAL_PARK.groups.map((g) => (g.id === 'fish' ? { ...g, total: null, error: 'timeout' } : g)) };
  const r = rig({ near, realCard: true, speciesName: async (key) => ({ key, scientificName: `Species ${key}`, commonName: `Common ${key}` }) });
  r.controller.arm();
  const logged = await captureConsoleError(() => r.controller.handleClick(CLICK));
  assert.deepEqual(logged.map((args) => [args[0], args[1].group, args[1].error]), [['[what-lives-here] GBIF group search failed', 'fish', 'timeout']]);
  const root = r.card.element;
  assert.match(root.querySelector('.bio-card-overview').textContent, /^Records by group: birds 3\.7M · plants 23\.4K/);
  const body = root.querySelector('.bio-card-body');
  const kinds = body.children.map((c) => (c.className === 'bio-card-group' ? `# ${c.textContent}` : c.children[0].textContent));
  assert.deepEqual(kinds.slice(0, 4), ['# Birds · 3,711,162 records', 'Common 100', '# Plants · 23,436 records', 'Common 105']);
  assert.equal(kinds.at(-1), '# Fish: GBIF search failed (timeout)');
  assert.equal(body.children.filter((c) => c.className === 'bio-card-row').length, 6, 'one row per group with species');
});
