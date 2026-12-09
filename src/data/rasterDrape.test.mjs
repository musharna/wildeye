// src/data/rasterDrape.test.mjs — manifest selection + layer contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LAYER_GROUPS } from './layerGroups.js';
import { DATA_CREDITS } from './dataCredits.js';
import { pickProduct, createRasterDrapeLayer, crwBleachingLayer, oisstLayer, legendItems, restackDrapes, _drapeStackForTest, frameAtOrBefore, setStackedImagery, setDrapeSplit, drapeStackState, onDrapeRestack, rampValue, rampPosition, rampReadoutText, classReadoutText, drapePixel, mhwLayer, cmemsZoocLayer, chlorALayer, crwDhwLayer, crwHotspotLayer, crwSeaIceLayer, ndviLayer, soilMoistureLayer } from './rasterDrape.js';

test('pickProduct: finds by id, null when absent or malformed', () => {
  const m = { products: [{ id: 'a', png: 'x' }, { id: 'b' }] };
  assert.deepEqual(pickProduct(m, 'a'), { id: 'a', png: 'x' });
  assert.equal(pickProduct(m, 'zzz'), null);
  assert.equal(pickProduct({}, 'a'), null);
  assert.equal(pickProduct(null, 'a'), null);
});

test('raster drape: contract and ids', () => {
  for (const l of [crwBleachingLayer, oisstLayer, createRasterDrapeLayer({ id: 't', name: 't', icon: 'x', source: 's' })]) {
    for (const k of ['init', 'enable', 'disable', 'update', 'destroy', 'getStats', 'getRowControls']) assert.equal(typeof l[k], 'function');
    assert.equal(l.getStats().count, 0);
  }
  assert.equal(crwBleachingLayer.id, 'crw-bleaching');
  assert.equal(oisstLayer.id, 'oisst');
});

test('legendItems: discrete classes hide the masked class, ramps give min/mid/max swatches, plain text falls back', () => {
  const cls = legendItems({ classes: [{ label: 'none', rgb: [4, 35, 51], hidden: true }, { label: 'watch', rgb: [82, 59, 154] }] });
  assert.deepEqual(cls, [{ label: 'watch', color: 'rgb(82,59,154)', count: null }]);
  const ramp = legendItems({ ramp: { min: -2, max: 32, unit: '°C', stops: [[0, 0, 0], [100, 100, 100], [255, 255, 255]] } });
  assert.equal(ramp.length, 3);
  assert.equal(ramp[0].label, '-2°C'); assert.equal(ramp[0].color, 'rgb(0,0,0)');
  assert.equal(ramp[2].label, '32°C'); assert.equal(ramp[2].color, 'rgb(255,255,255)');
  assert.deepEqual(legendItems({ legend: 'txt' }), [{ label: 'txt', color: 'transparent', count: null }]);
  assert.deepEqual(legendItems(null), []);
});

test('restackDrapes: order is by zrank regardless of which drape arrived last', () => {
  const stack = _drapeStackForTest(); stack.clear();
  const layers = [];
  const imageryLayers = { add: (l) => layers.push(l), remove: (l) => { const i = layers.indexOf(l); if (i >= 0) layers.splice(i, 1); }, contains: (l) => layers.includes(l) };
  const base = { id: 'base' }; imageryLayers.add(base);
  const alerts = { id: 'alerts' }, sst = { id: 'sst' };
  stack.set('crw-bleaching', { layer: alerts, zrank: 90 }); imageryLayers.add(alerts);   // alerts fetched first…
  stack.set('oisst', { layer: sst, zrank: 10 }); imageryLayers.add(sst);                 // …SST arrives later, would sit on top
  assert.deepEqual(restackDrapes(imageryLayers), ['oisst', 'crw-bleaching']);
  assert.deepEqual(layers.map((l) => l.id), ['base', 'sst', 'alerts']);
  stack.clear();
});

test('frameAtOrBefore: nearest earlier acquisition, null when none or bad input', () => {
  const h = [{ time: '2026-09-09T12:00:00Z', png: 'a' }, { time: '2026-09-11T12:00:00Z', png: 'c' }, { time: '2026-09-10T12:00:00Z', png: 'b' }];
  assert.equal(frameAtOrBefore(h, '2026-09-10T18:00:00Z').png, 'b');
  assert.equal(frameAtOrBefore(h, '2026-09-11T12:00:00Z').png, 'c');
  assert.equal(frameAtOrBefore(h, '2026-09-01T00:00:00Z'), null);
  assert.equal(frameAtOrBefore(h, 'garbage'), null);
  assert.equal(frameAtOrBefore([], '2026-09-10T00:00:00Z'), null);
});

test('drape: setObservedTime picks an archived frame and update() keeps it; null returns to latest', async () => {
  const stack = _drapeStackForTest(); stack.clear();
  const layers = [];
  const viewer = { imageryLayers: { add: (l) => layers.push(l), remove: (l) => { const i = layers.indexOf(l); if (i >= 0) layers.splice(i, 1); }, contains: (l) => layers.includes(l) } };
  const entry = { id: 'x', png: 'data/rasters/x.png', time: '2026-09-11T12:00:00Z', bounds: { west: -1, south: -1, east: 1, north: 1 },
    history: [{ time: '2026-09-10T12:00:00Z', png: 'data/rasters/x/20260910T120000Z.png' }, { time: '2026-09-11T12:00:00Z', png: 'data/rasters/x/20260911T120000Z.png' }] };
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [entry] }) });
  const urls = [];
  try {
    const l = createRasterDrapeLayer({ id: 'x', name: 'x', icon: 'i', source: 's',
      providerFor: async (url) => { urls.push(url.split('?')[0]); return { url }; }, imageryLayerFor: (p) => ({ p, show: true }) });
    l.init(viewer); l.enable();
    assert.equal(await l.update(), true);
    assert.equal(l.getStats().time, '2026-09-11T12:00:00Z');
    assert.equal(await l.setObservedTime('2026-09-10T20:00:00Z'), true);
    assert.equal(l.getStats().time, '2026-09-10T12:00:00Z');
    assert.equal(await l.update(), true, 'poll keeps the selected frame');
    assert.equal(l.getStats().time, '2026-09-10T12:00:00Z');
    assert.equal(await l.setObservedTime('2026-09-01T00:00:00Z'), true, 'before every acquisition: hidden, not faked');
    assert.equal(layers.at(-1).show, false);
    assert.match(l.getStats().error, /no x acquisition at or before 2026-09-01/);
    assert.equal(await l.update(), true);
    assert.equal(layers.at(-1).show, false, 'poll keeps the gap');
    assert.equal(await l.setObservedTime(null), true);
    assert.equal(layers.at(-1).show, true);
    assert.equal(l.getStats().error, null);
    assert.equal(l.getStats().time, '2026-09-11T12:00:00Z');
    assert.deepEqual(urls, ['data/rasters/x.png', 'data/rasters/x/20260910T120000Z.png', 'data/rasters/x.png']);
    assert.equal(l.getStats().frames, 2);
    l.destroy(viewer);
  } finally { globalThis.fetch = saved; stack.clear(); }
});

const fakeImagery = () => {
  const on = [];
  return {
    on,
    add(l) { on.push(l); },
    remove(l) { const i = on.indexOf(l); if (i >= 0) on.splice(i, 1); return i >= 0; },
    contains(l) { return on.includes(l); },
  };
};

// critic 2026-12-05: sea surface temperature at 0.5 over the ocean read as colours its legend does not have
test('a raster drape draws opaque: its colour is its value, and an alpha option cannot make it translucent', async () => {
  const layers = [];
  const viewer = { imageryLayers: { add: (l) => layers.push(l), remove: () => {}, contains: (l) => layers.includes(l) } };
  const entry = { id: 'y', png: 'data/rasters/y.png', time: '2026-09-11T12:00:00Z', bounds: { west: -1, south: -1, east: 1, north: 1 } };
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [entry] }) });
  try {
    const l = createRasterDrapeLayer({ id: 'y', name: 'y', icon: 'i', source: 's', alpha: 0.5,
      providerFor: async (url) => ({ url }), imageryLayerFor: (p, opts) => ({ p, show: true, ...opts }) });
    l.init(viewer); l.enable();
    assert.equal(await l.update(), true);
    assert.equal(layers.at(-1).alpha, 1);
    l.destroy(viewer);
  } finally { globalThis.fetch = saved; _drapeStackForTest().clear(); }
});

test('a drape split survives the drape rebuilding its ImageryLayer; other drapes draw full-globe', () => {
  const il = fakeImagery();
  const a1 = { id: 'a1' }, a2 = { id: 'a2' }, b = { id: 'b' };
  setStackedImagery(il, 'split-a', a1, 10);
  setStackedImagery(il, 'split-b', b, 20);
  setDrapeSplit(il, 'split-a', -1);
  assert.equal(a1.splitDirection, -1);
  assert.equal(b.splitDirection, 0);
  // the layer rebuilds (new date / new frame): the new ImageryLayer must carry the split too
  setStackedImagery(il, 'split-a', a2, 10);
  assert.equal(a2.splitDirection, -1);
  assert.deepEqual(drapeStackState(il).filter((e) => e.id.startsWith('split-')), [
    { id: 'split-a', splitDirection: -1, alpha: 1, onGlobe: true },
    { id: 'split-b', splitDirection: 0, alpha: 1, onGlobe: true },
  ]);
  setDrapeSplit(il, 'split-a', 0);
  assert.equal(a2.splitDirection, 0);
  setStackedImagery(il, 'split-a', null);
  setStackedImagery(il, 'split-b', null);
});

// A polar cap (polarCaps.js) is its drape's own entry: in Compare it draws on its drape's side only, or the swipe showed one drape's
// cap over the other half (critic 2026-12-05). Another drape's cap stays whole-globe.
test('a drape\'s polar cap takes its drape\'s side of the split; another drape\'s cap does not', () => {
  const il = fakeImagery();
  const drape = { id: 'd' }, cap = { id: 'c' }, otherCap = { id: 'o' };
  setStackedImagery(il, 'cap-x', drape, 10);
  setStackedImagery(il, 'cap-x#cap-n', cap, 10);
  setStackedImagery(il, 'cap-y#cap-n', otherCap, 12);
  setDrapeSplit(il, 'cap-x', 1);
  assert.equal(cap.splitDirection, 1);
  assert.equal(otherCap.splitDirection, 0);
  setDrapeSplit(il, 'cap-x', 0);
  assert.equal(cap.splitDirection, 0);
  for (const id of ['cap-x', 'cap-x#cap-n', 'cap-y#cap-n']) setStackedImagery(il, id, null);
});

test("restack listeners run after the caller's synchronous bookkeeping", async () => {
  const il = fakeImagery();
  let shown = 'old';
  const seen = [];
  const off = onDrapeRestack(() => seen.push(shown));
  setStackedImagery(il, 'listen-a', { id: 'x' }, 10);
  shown = 'new'; // gibsLayer.js sets _shownDate right AFTER stack(); rasterDrape sets _shown after restackDrapes
  await Promise.resolve();
  assert.deepEqual(seen, ['new']);
  off();
  setStackedImagery(il, 'listen-a', null);
  await Promise.resolve();
  assert.deepEqual(seen, ['new']);
});

test('stats name the frame being fetched until it lands, and the frame on the globe meanwhile', async () => {
  // The compare label read stats.time only, so while a scrubbed frame downloaded it showed the old date
  // with nothing to say a change was on its way (stage 2 review minor).
  const stack = _drapeStackForTest(); stack.clear();
  const viewer = { imageryLayers: fakeImagery() };
  const entry = { id: 'y', png: 'data/rasters/y.png', time: '2026-09-11T12:00:00Z', bounds: { west: -1, south: -1, east: 1, north: 1 },
    history: [{ time: '2026-09-10T12:00:00Z', png: 'data/rasters/y/a.png' }, { time: '2026-09-11T12:00:00Z', png: 'data/rasters/y/b.png' }] };
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [entry] }) });
  let release = null;
  try {
    const l = createRasterDrapeLayer({ id: 'y', name: 'y', icon: 'i', source: 's',
      providerFor: (url) => (url.includes('/a.png') ? new Promise((r) => { release = () => r({ url }); }) : Promise.resolve({ url })),
      imageryLayerFor: (p) => ({ p, show: true }) });
    l.init(viewer); l.enable();
    await l.update();
    assert.equal(l.getStats().loadingTime, null); // nothing in flight
    const pending = l.setObservedTime('2026-09-10T20:00:00Z');
    assert.equal(l.getStats().time, '2026-09-11T12:00:00Z'); // still drawing the old frame
    assert.equal(l.getStats().loadingTime, '2026-09-10T12:00:00Z');
    release();
    assert.equal(await pending, true);
    assert.equal(l.getStats().time, '2026-09-10T12:00:00Z');
    assert.equal(l.getStats().loadingTime, null);
    l.destroy(viewer);
  } finally { globalThis.fetch = saved; stack.clear(); }
});

// The cmems-zooc ramp as in pipeline/rasters.json; the colours below were rendered by pipeline/raster.py ramp_rgba
// with this ramp (2026-10-07), so these tests check the browser against the pipeline, not against a JS copy of it.
const ZOOC = { min: 0.05, max: 5, unit: ' mmol C/m³', log: true,
  stops: [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]] };
const RENDERED = [[0.069, [65, 24, 99]], [0.2, [54, 95, 139]], [0.5, [33, 145, 140]], [0.54, [37, 149, 137]],
  [1.3, [84, 191, 105]], [3.14, [189, 219, 62]], [4.9, [250, 230, 38]]];

test('rampValue: log spaces the ramp in decades, linear in units; ends are min and max', () => {
  assert.equal(rampValue(0, ZOOC), 0.05);
  assert.ok(Math.abs(rampValue(0.5, ZOOC) - 0.5) < 1e-12, 'middle of 0.05..5 on a log ramp is the geometric mean');
  assert.ok(Math.abs(rampValue(0.25, ZOOC) - 0.05 * 10 ** 0.5) < 1e-12);
  assert.ok(Math.abs(rampValue(1, ZOOC) - 5) < 1e-12);
  // positive control: the same ramp without `log` is linear
  assert.equal(rampValue(0.5, { ...ZOOC, log: false }), 2.525);
  assert.equal(rampValue(0.25, { min: 195, max: 395 }), 245);
});

test('rampPosition: a colour the pipeline rendered lies on the ramp; a colour off it is null, never snapped', () => {
  assert.equal(rampPosition([68, 1, 84], ZOOC.stops), 0);
  assert.equal(rampPosition([253, 231, 37], ZOOC.stops), 1);
  assert.equal(rampPosition([33, 145, 140], ZOOC.stops), 0.5);
  assert.equal(rampPosition([59, 82, 139], ZOOC.stops), 0.25);
  for (const [v, rgb] of RENDERED) {
    const back = rampValue(rampPosition(rgb, ZOOC.stops), ZOOC);
    // one 8-bit colour step is at most 1.9% of the value on this ramp (measured over 200,001 values)
    assert.ok(Math.abs(back - v) / v <= 0.019, `${rgb} read back as ${back}, rendered from ${v}`);
  }
  assert.equal(rampPosition([68, 0, 83], ZOOC.stops), 0, 'a rounding step past the first stop is the first stop, not before it');
  assert.equal(rampPosition([255, 0, 0], ZOOC.stops), null, 'pure red is nowhere on viridis');
  assert.equal(rampPosition([33, 145, 143], ZOOC.stops), null, 'three levels off the middle stop is off the ramp');
  assert.notEqual(rampPosition([33, 145, 141], ZOOC.stops), null, 'one level off is rounding, still on the ramp');
});

test('rampReadoutText: two significant figures and the unit; the clamped ends read as bounds', () => {
  assert.deepEqual(rampReadoutText([37, 149, 137], ZOOC), { kind: 'value', text: '0.54 mmol C/m³' });
  assert.deepEqual(rampReadoutText([84, 191, 105], ZOOC), { kind: 'value', text: '1.3 mmol C/m³' });
  assert.deepEqual(rampReadoutText([65, 24, 99], ZOOC), { kind: 'value', text: '0.069 mmol C/m³' });
  assert.deepEqual(rampReadoutText([68, 1, 84], ZOOC), { kind: 'value', text: '≤ 0.05 mmol C/m³' });
  assert.deepEqual(rampReadoutText([253, 231, 37], ZOOC), { kind: 'value', text: '≥ 5 mmol C/m³' });
  assert.deepEqual(rampReadoutText([255, 0, 0], ZOOC), { kind: 'unknown', rgb: [255, 0, 0] });
});

// The chlor-a ramp as in pipeline/rasters.json; colours rendered by pipeline/raster.py ramp_rgba (2026-10-12). Over
// 4,001 log-spaced values 0.05..20 every rendered colour read back on the ramp, worst 2.0% off.
const CHL = { min: 0.05, max: 20, unit: ' mg/m³', log: true,
  stops: [[24, 58, 37], [21, 102, 65], [18, 148, 80], [114, 187, 108], [184, 227, 172]] };

test('chlor-a readout: ramp_rgba colours read back as chlorophyll; the clamped ends read as bounds', () => {
  assert.equal(typeof chlorALayer.readoutAt, 'function', 'chlor-a is drawn by ramp_rgba (Copernicus), so it opts in');
  assert.deepEqual(rampReadoutText([21, 109, 67], CHL), { kind: 'value', text: '0.28 mg/m³' });
  assert.deepEqual(rampReadoutText([18, 148, 80], CHL), { kind: 'value', text: '1 mg/m³' });
  assert.deepEqual(rampReadoutText([69, 169, 95], CHL), { kind: 'value', text: '2.2 mg/m³' });
  assert.deepEqual(rampReadoutText([160, 213, 150], CHL), { kind: 'value', text: '12 mg/m³' });
  assert.deepEqual(rampReadoutText([24, 58, 37], CHL), { kind: 'value', text: '≤ 0.05 mg/m³' }, 'gyres below 0.05');
  assert.deepEqual(rampReadoutText([184, 227, 172], CHL), { kind: 'value', text: '≥ 20 mg/m³' }, 'blooms above 20');
  // the old NOAA frames' pale gyre colour (ERDDAP KT_algae) is not on this ramp: no value rather than a wrong one
  assert.deepEqual(rampReadoutText([215, 249, 208], CHL), { kind: 'unknown', rgb: [215, 249, 208] });
});

// The oisst ramp as in pipeline/rasters.json (linear); colours rendered by ramp_rgba (2026-10-12). Over 4,001 values
// -2..32 every rendered colour read back on the ramp, worst 0.06 °C off.
const SST = { min: -2, max: 32, unit: ' °C', stops: [[4, 35, 51], [82, 59, 154], [176, 95, 124], [242, 151, 72], [232, 250, 91]] };

test('oisst readout: ramp_rgba colours read back as °C; the clamped ends read as bounds', () => {
  assert.equal(typeof oisstLayer.readoutAt, 'function', 'oisst is drawn by ramp_rgba from ERDDAP numbers, so it opts in');
  assert.deepEqual(rampReadoutText([9, 36, 57], SST), { kind: 'value', text: '-1.5 °C' });
  assert.deepEqual(rampReadoutText([215, 128, 93], SST), { kind: 'value', text: '20 °C' });
  assert.deepEqual(rampReadoutText([238, 195, 80], SST), { kind: 'value', text: '27 °C' });
  assert.deepEqual(rampReadoutText([4, 35, 51], SST), { kind: 'value', text: '≤ -2 °C' }, 'ice-edge water');
  assert.deepEqual(rampReadoutText([232, 250, 91], SST), { kind: 'value', text: '≥ 32 °C' });
  // ERDDAP's own KT_thermal colour for the warm equatorial Pacific (the old frames) is off this ramp: no value
  assert.deepEqual(rampReadoutText([239, 229, 80], SST), { kind: 'unknown', rgb: [239, 229, 80] });
});

// The CRW ramps as in pipeline/rasters.json; colours rendered by ramp_rgba (2026-10-12). Over 4,001 values each, every
// rendered colour read back on its ramp, worst 0.03 °C-weeks (DHW), 0.009 °C (HotSpot), 0.26 % (sea ice).
const THERMAL = [[4, 35, 51], [82, 59, 154], [176, 95, 124], [242, 151, 72], [232, 250, 91]];
const DHW = { min: 0, max: 16, unit: ' °C-weeks', stops: THERMAL };
const HOTSPOT = { min: 0, max: 5, unit: ' °C', stops: THERMAL };
const SEAICE = { min: 0, max: 100, unit: ' %', stops: [[27, 27, 55], [61, 67, 137], [66, 123, 183], [107, 177, 203], [188, 228, 231]] };

test('CRW readouts: DHW, HotSpot and sea ice colours read back in their units; off-ramp colours give no value', () => {
  for (const l of [crwDhwLayer, crwHotspotLayer, crwSeaIceLayer]) assert.equal(typeof l.readoutAt, 'function', `${l.id} opts in`);
  assert.deepEqual(rampReadoutText([53, 50, 115], DHW), { kind: 'value', text: '2.5 °C-weeks' });
  assert.deepEqual(rampReadoutText([82, 59, 154], DHW), { kind: 'value', text: '4 °C-weeks' }, 'bleaching likely');
  assert.deepEqual(rampReadoutText([176, 95, 124], DHW), { kind: 'value', text: '8 °C-weeks' }, 'severe');
  assert.deepEqual(rampReadoutText([232, 250, 91], DHW), { kind: 'value', text: '≥ 16 °C-weeks' });
  // 1.0 °C drawn in 8-bit colour reads back 0.99: one colour step is ~0.009 °C on this ramp
  assert.deepEqual(rampReadoutText([66, 54, 133], HOTSPOT), { kind: 'value', text: '0.99 °C' });
  assert.deepEqual(rampReadoutText([153, 86, 131], HOTSPOT), { kind: 'value', text: '2.2 °C' });
  assert.deepEqual(rampReadoutText([63, 94, 159], SEAICE), { kind: 'value', text: '37 %' });
  assert.deepEqual(rampReadoutText([139, 197, 214], SEAICE), { kind: 'value', text: '85 %' });
  // ERDDAP's KT_thermal colour (the old frames) is off the thermal ramp: no value rather than a wrong one
  assert.deepEqual(rampReadoutText([239, 229, 80], DHW), { kind: 'unknown', rgb: [239, 229, 80] });
});

test('a ramp that hides values at or below its min: the first stop reads as under the top of its colour step', () => {
  // ramp_rgba draws a value as the first stop itself until the steepest channel of the first segment moves half a
  // level: DHW [4,35,51]→[82,59,154] is 103 levels in blue over a quarter of 0..16, so 0.5/103/4 × 16 = 0.019
  const DHW0 = { ...DHW, clear_at_or_below: 0 }, HOT0 = { ...HOTSPOT, clear_at_or_below: 0 };
  assert.deepEqual(rampReadoutText([4, 35, 51], DHW0), { kind: 'value', text: '< 0.019 °C-weeks' });
  assert.deepEqual(rampReadoutText([4, 35, 51], HOT0), { kind: 'value', text: '< 0.0061 °C' });
  assert.deepEqual(rampReadoutText([4, 35, 52], DHW0), { kind: 'value', text: '0.024 °C-weeks' }, 'one level up is a value');
  assert.deepEqual(rampReadoutText([232, 250, 91], DHW0), { kind: 'value', text: '≥ 16 °C-weeks' });
  // nothing hidden: the first stop still holds everything at or below min
  assert.deepEqual(rampReadoutText([4, 35, 51], DHW), { kind: 'value', text: '≤ 0 °C-weeks' });
  assert.deepEqual(rampReadoutText([4, 35, 51], SST), { kind: 'value', text: '≤ -2 °C' });
  assert.deepEqual(rampReadoutText([4, 35, 51], { ...SST, clear_at_or_below: -5 }), { kind: 'value', text: '≤ -2 °C' },
    'hiding below min leaves min itself drawn');
  assert.throws(() => rampReadoutText([4, 35, 51], { ...DHW0, stops: [[4, 35, 51], ...DHW.stops] }), /no top/,
    'two equal first stops would read "< Infinity"');
});

test('every shipped ramp that hides its min reads its first stop as a value above it', () => {
  const products = JSON.parse(readFileSync(new URL('../../pipeline/rasters.json', import.meta.url), 'utf8'));
  const hiding = products.filter((p) => p.ramp && p.ramp.clear_at_or_below >= p.ramp.min);
  assert.deepEqual(hiding.map((p) => p.id), ['crw-dhw', 'crw-hotspot'], 'CRW hides 0 = no heat stress');
  for (const p of hiding) assert.match(rampReadoutText(p.ramp.stops[0], p.ramp).text, /^< /, p.id);
});

// The ndvi ramp as in pipeline/rasters.json; colours rendered by ramp_rgba (2026-10-12). Over 4,001 values 0..0.9 every
// rendered colour read back on the ramp, worst 0.003.
const NDVI = { min: 0, max: 0.9, unit: '', stops: [[255, 255, 229], [217, 240, 163], [65, 171, 93], [0, 104, 55]] };

test('ndvi readout: ramp_rgba colours read back as NDVI; the WMS palette colours give no value', () => {
  assert.equal(typeof ndviLayer.readoutAt, 'function', 'ndvi is drawn by ramp_rgba from OPeNDAP numbers, so it opts in');
  assert.deepEqual(rampReadoutText([230, 245, 185], NDVI), { kind: 'value', text: '0.2' });
  assert.deepEqual(rampReadoutText([141, 206, 128], NDVI), { kind: 'value', text: '0.45' });
  assert.deepEqual(rampReadoutText([39, 144, 78], NDVI), { kind: 'value', text: '0.72' });
  assert.deepEqual(rampReadoutText([0, 104, 55], NDVI), { kind: 'value', text: '≥ 0.9' });
  // the most common colours of NCEI's own seq-YlGn WMS PNG are mostly off this ramp (144 of the top 200, 2026-10-09)
  assert.deepEqual(rampReadoutText([240, 249, 180], NDVI), { kind: 'unknown', rgb: [240, 249, 180] });
});

test('drapePixel: the pixel the drape draws at a point, from the manifest bounds; off the image is null', () => {
  const b = { west: -180, south: -80, east: 180, north: 90 };
  assert.deepEqual(drapePixel(90, -180, b, 1440, 681), { px: 0, py: 0 });
  assert.deepEqual(drapePixel(-80, 179.99, b, 1440, 681), { px: 1439, py: 680 }, 'the south edge falls in the last row');
  assert.deepEqual(drapePixel(-80, 180, b, 1440, 681), { px: 0, py: 680 }, '180°E is -180°, the west edge of column 0');
  assert.deepEqual(drapePixel(0, 0, b, 1440, 681), { px: 720, py: Math.floor((90 / 170) * 681) });
  assert.deepEqual(drapePixel(10, 190, b, 1440, 681), drapePixel(10, -170, b, 1440, 681), 'longitude wraps');
  assert.equal(drapePixel(-80.01, 0, b, 1440, 681), null, 'south of the image');
  assert.equal(drapePixel(Number.NaN, 0, b, 1440, 681), null);
  assert.deepEqual(drapePixel(0.5, 0.5, { west: -1, south: -1, east: 1, north: 1 }, 2, 2), { px: 1, py: 0 });
  assert.equal(drapePixel(0, 5, { west: -1, south: -1, east: 1, north: 1 }, 2, 2), null, 'east of a regional image');
  assert.deepEqual(drapePixel(0, 1, { west: -1, south: -1, east: 1, north: 1 }, 2, 2), { px: 1, py: 1 }, 'its east edge is its last column');
});

test('legendItems: a log ramp labels its middle swatch with the value the ramp has there, at 2 significant figures', () => {
  const items = legendItems({ ramp: ZOOC });
  assert.deepEqual(items.map((i) => i.label), ['0.05 mmol C/m³', '0.5 mmol C/m³', '5 mmol C/m³']);
  assert.deepEqual(items.map((i) => i.color), ['rgb(68,1,84)', 'rgb(33,145,140)', 'rgb(253,231,37)']);
  // geometric mean of 0.05 and 4 is 0.4472…: printed as the 2-figure value, not 16 digits
  assert.equal(legendItems({ ramp: { ...ZOOC, max: 4 } })[1].label, '0.45 mmol C/m³');
  // chlor-a's existing log ramp keeps its label; linear middles are untouched (pH prints all its digits)
  assert.equal(legendItems({ ramp: { min: 0.05, max: 20, unit: ' mg/m³', log: true, stops: ZOOC.stops } })[1].label, '1 mg/m³');
  assert.equal(legendItems({ ramp: { min: 7.95, max: 8.16, unit: '', stops: ZOOC.stops } })[1].label, '8.055');
});

/** An RGBA image `w`×`h` filled with `fill`, with `cells` = { 'px,py': [r,g,b,a] } overridden. */
function rgbaImage(w, h, fill, cells = {}) {
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(fill, i * 4);
  for (const [k, c] of Object.entries(cells)) { const [x, y] = k.split(',').map(Number); data.set(c, (y * w + x) * 4); }
  return { width: w, height: h, data };
}

test('readoutAt: the shown frame\'s pixel under the point, inverted through the ramp; land, gap, off-ramp and failures named', async () => {
  const stack = _drapeStackForTest(); stack.clear();
  const viewer = { imageryLayers: fakeImagery() };
  const entry = { id: 'z', png: 'data/rasters/z.png', time: '2026-10-07T00:00:00Z', width: 4, height: 2, ramp: ZOOC,
    bounds: { west: -180, south: -90, east: 180, north: 90 },
    history: [{ time: '2026-10-06T00:00:00Z', png: 'data/rasters/z/a.png' }, { time: '2026-10-07T00:00:00Z', png: 'data/rasters/z/b.png' }] };
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [entry] }) });
  const images = {
    // every pixel a different reading: (2,1) under the point is 0.54, its neighbours read ≥ 5
    'data/rasters/z.png': rgbaImage(4, 2, [253, 231, 37, 255], { '2,1': [37, 149, 137, 255], '0,0': [0, 0, 0, 0], '3,1': [255, 0, 0, 255] }),
    'data/rasters/z/a.png': rgbaImage(4, 2, [84, 191, 105, 255]),
  };
  const read = [];
  let failNext = false;
  try {
    const l = createRasterDrapeLayer({ id: 'z', name: 'Zed', icon: '🦐', source: 's', readout: true,
      providerFor: async (url) => ({ url }), imageryLayerFor: (p) => ({ p, show: true }),
      decodeImage: async (url) => {
        read.push(url);
        if (failNext) { failNext = false; throw new Error('HTTP 503'); }
        return images[url.split('?')[0]];
      } });
    assert.equal(await l.readoutAt(0, 0), null, 'off: no row');
    l.init(viewer); l.enable();
    assert.deepEqual(await l.readoutAt(0, 0), { id: 'z', name: 'Zed', icon: '🦐', status: 'error', text: null, date: null, error: 'z not loaded' });
    await l.update();
    const row = (status, extra) => ({ id: 'z', name: 'Zed', icon: '🦐', status, text: null, date: '2026-10-07', ...extra });
    assert.deepEqual(await l.readoutAt(-45, 0), row('value', { text: '0.54 mmol C/m³' }));
    assert.deepEqual(await l.readoutAt(45, -100), row('nodata'), 'transparent = land');
    assert.deepEqual(await l.readoutAt(-45, 170), row('error', { error: 'colour 255,0,0 is not on the ramp' }));
    assert.equal(read.length, 1, 'one decode per frame');
    // the time bar picks the archived frame: the readout reads that frame, under that date
    await l.setObservedTime('2026-10-06T12:00:00Z');
    assert.deepEqual(await l.readoutAt(-45, 0), { ...row('value', { text: '1.3 mmol C/m³' }), date: '2026-10-06' });
    await l.setObservedTime('2026-09-01T00:00:00Z');
    assert.deepEqual(await l.readoutAt(-45, 0), { id: 'z', name: 'Zed', icon: '🦐', status: 'gap', text: null, date: null, observed: '2026-09-01T00:00:00Z' });
    await l.setObservedTime(null);
    // a failed read is reported and not cached: the next click reads again
    failNext = true;
    images['data/rasters/z.png'] = rgbaImage(4, 2, [65, 24, 99, 255]);
    l.destroy(viewer); l.init(viewer); l.enable(); await l.update();
    assert.deepEqual(await l.readoutAt(-45, 0), row('error', { error: 'HTTP 503' }));
    assert.deepEqual(await l.readoutAt(-45, 0), row('value', { text: '0.069 mmol C/m³' }));
    // an image whose size differs from the manifest is refused by name
    images['data/rasters/z.png'] = rgbaImage(2, 2, [65, 24, 99, 255]);
    entry.time = '2026-10-08T00:00:00Z'; // the next day's frame, a new image to read
    l.destroy(viewer); l.init(viewer); l.enable(); await l.update();
    const before = read.length;
    assert.deepEqual(await l.readoutAt(-45, 0), { ...row('error', { error: 'z image is 2×2, the manifest says 4×2' }), date: '2026-10-08' });
    assert.deepEqual(await l.readoutAt(-45, 0), { ...row('error', { error: 'z image is 2×2, the manifest says 4×2' }), date: '2026-10-08' }, 'a refused image is read again, not kept');
    assert.equal(read.length, before + 2, 'each click decoded it again');
    l.destroy(viewer);
    // a drape not built with readout has no readoutAt (cmems-zooc, chlor-a, oisst, the CRW layers and ndvi opt in)
    assert.equal(createRasterDrapeLayer({ id: 'q', name: 'q', icon: 'i', source: 's' }).readoutAt, undefined);
    assert.equal(typeof cmemsZoocLayer.readoutAt, 'function');
    assert.equal(cmemsZoocLayer.id, 'cmems-zooc');
  } finally { globalThis.fetch = saved; stack.clear(); }
});

test("drape: a failed manifest fetch names its reason, not only 'load error'", async () => {
  // Live QA 2026-10-24: a bare "load error" hid a transient "Failed to fetch" (see gibsLayer.test.mjs).
  const stack = _drapeStackForTest(); stack.clear();
  const viewer = { imageryLayers: { add: () => {}, remove: () => {}, contains: () => false } };
  const entry = { id: 'x', png: 'data/rasters/x.png', time: '2026-09-11T12:00:00Z', bounds: { west: -1, south: -1, east: 1, north: 1 } };
  const saved = globalThis.fetch, warn = console.warn;
  console.warn = () => {};
  try {
    const l = createRasterDrapeLayer({ id: 'x', name: 'x', icon: 'i', source: 's',
      providerFor: async (url) => ({ url }), imageryLayerFor: (p) => ({ p, show: true }) });
    l.init(viewer); l.enable();
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
    assert.equal(await l.update(), false);
    assert.equal(l.getStats().error, 'x load error: Failed to fetch');
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [entry] }) }); // positive control
    assert.equal(await l.update(), true);
    assert.equal(l.getStats().error, null);
    l.destroy(viewer);
  } finally { globalThis.fetch = saved; console.warn = warn; stack.clear(); }
});

test('classes readout (mhw): a class colour reads as its label, a hidden one at alpha 0 too; land is no data; a ramp layer still reads its ramp', async () => {
  assert.equal(mhwLayer.id, 'mhw');
  assert.equal(typeof mhwLayer.readoutAt, 'function', 'mhw is drawn by classes_rgba from ERDDAP codes, so it opts in');
  const classes = [{ label: 'no heatwave', rgb: [179, 242, 255], hidden: true }, { label: 'moderate', rgb: [255, 255, 128] },
    { label: 'severe', rgb: [255, 128, 0] }];
  assert.deepEqual(classReadoutText([255, 128, 0], classes), { kind: 'value', text: 'severe' });
  assert.deepEqual(classReadoutText([179, 242, 255], classes), { kind: 'unknown', rgb: [179, 242, 255] }, 'a hidden colour shown is no class');
  assert.deepEqual(classReadoutText([179, 242, 255], classes, true), { kind: 'value', text: 'no heatwave' });
  assert.deepEqual(classReadoutText([255, 255, 128], classes, true), { kind: 'unknown', rgb: [255, 255, 128] }, 'a visible colour cleared is no class');
  const bounds = { west: -180, south: -90, east: 180, north: 90 };
  // one row, four cells at lon -135, -45, 45, 135: moderate, hidden no-heatwave, land, off every class
  const pixels = [255, 255, 128, 255, 179, 242, 255, 0, 0, 0, 0, 0, 1, 2, 3, 255];
  const ramp = { min: 0, max: 1, stops: [[0, 0, 0], [255, 255, 255]] };
  const saved = globalThis.fetch;
  const viewer = { imageryLayers: fakeImagery() };
  try {
    const read = async (entry) => {
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ products: [entry] }) });
      const l = createRasterDrapeLayer({ id: entry.id, name: 'n', icon: 'i', source: 's', readout: true,
        providerFor: async (url) => ({ url }), imageryLayerFor: (p) => ({ p, show: true }),
        decodeImage: async () => ({ width: 4, height: 1, data: Uint8Array.from(pixels) }) });
      l.init(viewer); l.enable();
      assert.equal(await l.update(), true);
      const rows = [];
      for (const lon of [-135, -45, 45, 135]) rows.push(await l.readoutAt(0, lon));
      l.destroy(viewer);
      return rows;
    };
    const [mod, none, land, off] = await read({ id: 'mhw', png: 'p.png', time: '2026-10-24T12:00:00Z', bounds, width: 4, height: 1, kind: 'classes', classes });
    assert.deepEqual([mod.status, mod.text, mod.date], ['value', 'moderate', '2026-10-24']);
    assert.deepEqual([none.status, none.text], ['value', 'no heatwave'], 'open ocean with no heatwave says so, not "no data"');
    assert.equal(land.status, 'nodata');
    assert.deepEqual([off.status, off.error], ['error', 'colour 1,2,3 is not a class colour']);
    const [r0, , rLand] = await read({ id: 'r', png: 'p.png', time: '2026-10-24T12:00:00Z', bounds, width: 4, height: 1, ramp });
    assert.equal(r0.status, 'error', 'a ramp layer reads its ramp: (255,255,128) is off this grey ramp');
    assert.match(r0.error, /not on the ramp/);
    assert.equal(rLand.status, 'nodata');
  } finally { globalThis.fetch = saved; _drapeStackForTest().clear(); }
});

test('mhw wiring: registered, a drape, read on click and on the time bar, in Ocean conditions, credited to CRW', () => {
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.match(main, /import \{[^}]*\bmhwLayer\b[^}]*\} from '\.\/data\/rasterDrape\.js';/);
  assert.match(main, /dataManager\.register\(mhwLayer\);/);
  const list = (re) => main.match(re)?.[1].split(',').map((s) => s.trim());
  const drapes = list(/const drapeLayers = \[([^\]]+)\];/);
  const reads = list(/const readGibsLayers = \(\{ lat, lon \}\) => \[\n\s*\.\.\.\[([^\]]+)\]/);
  const observed = list(/const observedLayers = \[([^\]]+)\];/);
  assert.ok(drapes?.includes('crwSeaIceLayer') && reads?.includes('crwSeaIceLayer') && observed?.includes('crwSeaIceLayer'),
    'positive control: the three lists were found');
  for (const [name, l] of [['drapes', drapes], ['read on click', reads], ['time bar', observed]]) assert.ok(l.includes('mhwLayer'), name);
  assert.ok(LAYER_GROUPS.find((g) => g.id === 'ocean').layers.includes('mhw'));
  const crw = DATA_CREDITS.find((c) => c.key === 'noaa-crw').html;
  assert.ok(crw.includes('marine heatwaves') && crw.includes('Marine Heatwave Watch v1.0.1') && crw.includes('doi:10.5670/oceanog.2018.205'));
});

test('soil-moisture wiring: registered, a drape, read on click and on the time bar, in Land conditions, credited with the CEMS wording', () => {
  assert.equal(soilMoistureLayer.id, 'soil-moisture');
  assert.equal(typeof soilMoistureLayer.readoutAt, 'function', 'each class is named on click');
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.match(main, /import \{[^}]*\bsoilMoistureLayer\b[^}]*\} from '\.\/data\/rasterDrape\.js';/);
  assert.match(main, /dataManager\.register\(soilMoistureLayer\);/);
  const list = (re) => main.match(re)?.[1].split(',').map((s) => s.trim());
  const drapes = list(/const drapeLayers = \[([^\]]+)\];/);
  const reads = list(/const readGibsLayers = \(\{ lat, lon \}\) => \[\n\s*\.\.\.\[([^\]]+)\]/);
  const observed = list(/const observedLayers = \[([^\]]+)\];/);
  assert.ok(drapes?.includes('ndviLayer') && reads?.includes('ndviLayer') && observed?.includes('ndviLayer'),
    'positive control: the three lists were found');
  for (const [name, l] of [['drapes', drapes], ['read on click', reads], ['time bar', observed]]) assert.ok(l.includes('soilMoistureLayer'), name);
  assert.ok(LAYER_GROUPS.find((g) => g.id === 'land').layers.includes('soil-moisture'));
  const gdo = DATA_CREDITS.find((c) => c.key === 'jrc-gdo').html;
  for (const s of ['contains modified Copernicus Emergency Management Service information 2026', 'v3.0.1', 'doi:10.2905/JRC.NXWJPVG', 'CC BY 4.0'])
    assert.ok(gdo.includes(s), s);
});
