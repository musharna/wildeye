// src/data/esriLulc.test.mjs — the 10 m land cover layer: year on the time bar, tile boxes, readout, loud failures, wiring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Cesium from 'cesium';
import {
  CLASSES, FIRST_YEAR, LAST_YEAR, MAJORITY_BELOW_LEVEL, MAX_LEVEL, NONE_TEXT, SERVICE, TILE_FAILURE_LIMIT,
  LULC_LAYER_OPTIONS, bleedEdges, clearWhereMaskClear, createEsriLulcLayer, decodeLulcPixel, loadLulcTile, lulcMaskUrl, lulcTileUrl, tileBox,
  yearFor,
} from './esriLulc.js';
import { tilePixel } from './gibsReadout.js';
import { LAYER_GROUPS } from './layerGroups.js';
import { LAYER_STATE_REGISTRY, REGISTERED_LAYER_IDS } from './layerState.js';

const HALF = Math.PI * 6378137;

function harness({ pixel = [53, 130, 33, 255], fail = null } = {}) {
  const providers = [], loads = [], masks = [], reads = [], list = [];
  const viewer = { imageryLayers: { add: (l) => list.push(l), remove: (l) => { list.splice(list.indexOf(l), 1); return true; } } };
  const layer = createEsriLulcLayer({
    providerFor: (requestImage) => {
      const listeners = [];
      const p = { requestImage, errorEvent: { addEventListener: (fn) => listeners.push(fn) }, fail: (error) => listeners.forEach((fn) => fn({ error })) };
      providers.push(p);
      return p;
    },
    loadImage: (provider, url, maskUrl) => { loads.push(url); masks.push(maskUrl); return url; },
    imageryLayerFor: (provider, options) => ({ provider, options, show: true }),
    stack: () => {},
    readTilePixel: async (url, px, py) => {
      reads.push({ url, px, py });
      if (fail) throw fail;
      return { rgba: pixel, timeActual: null };
    },
  });
  layer.init(viewer);
  return { layer, providers, loads, masks, reads, list };
}

test('the year drawn: newest when live or later, the scrubbed year inside 2017–2025, none before 2017', () => {
  assert.equal(yearFor(null), LAST_YEAR);
  assert.equal(yearFor('2019-12-31T23:00:00Z'), 2019);
  assert.equal(yearFor('2017-01-01T00:00:00Z'), FIRST_YEAR);
  assert.equal(yearFor('2016-12-31T23:59:59Z'), null);
  assert.equal(yearFor('2026-10-26T12:00:00Z'), 2025);
  assert.throws(() => yearFor('not a date'), /land cover: not a date: not a date/);
});

test('tile boxes are web-mercator metres as Cesium cuts them, and hold the point tilePixel puts in them', () => {
  assert.deepEqual(tileBox(0, 0, 0), [-HALF, -HALF, HALF, HALF]);
  assert.deepEqual(tileBox(1, 1, 0), [0, 0, HALF, HALF], 'row 0 is the north row');
  assert.deepEqual(tileBox(1, 0, 1), [-HALF, -HALF, 0, 0]);
  for (const [lat, lon] of [[41.6, -93.6], [-3.1, -60.0], [64.8, 25.5], [-33.9, 151.2]]) {
    const t = tilePixel(lat, lon, MAX_LEVEL, 256);
    const [w, s, e, n] = tileBox(MAX_LEVEL, t.x, t.y);
    const x = (lon * HALF) / 180;
    const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 6378137;
    assert.ok(w <= x && x < e && s < y && y <= n, `${lat},${lon} inside its tile`);
    // and at the pixel tilePixel names
    const px = Math.floor(((x - w) / (e - w)) * 256), py = Math.floor(((n - y) / (n - s)) * 256);
    assert.deepEqual([px, py], [t.px, t.py]);
  }
});

test('tile URL: exportImage of the box for the year at 1 July, PNG32 in the service default renderer, 256 px', () => {
  const u = new URL(lulcTileUrl(3, 2, 5, 2021));
  assert.equal(`${u.origin}${u.pathname}`, `${SERVICE}/exportImage`);
  const q = u.searchParams;
  assert.equal(q.get('bbox'), tileBox(3, 2, 5).join(','));
  assert.equal(q.get('bboxSR'), '3857');
  assert.equal(q.get('imageSR'), '3857');
  assert.equal(q.get('size'), '256,256');
  assert.equal(q.get('format'), 'png32');
  assert.equal(q.get('time'), String(Date.UTC(2021, 6, 1)));
  assert.equal(q.get('renderingRule'), null, 'the default is the cartographic renderer; a JSON rule cannot pass through Cesium (next test)');
  assert.equal(q.get('f'), 'image');
  assert.notEqual(lulcTileUrl(3, 2, 5, 2017), lulcTileUrl(3, 2, 5, 2021), 'another year is another request');
});

// critic 2026-12-08: zoomed out the layer was a speckle of single 10 m cells (Compare's default pair looked broken on its left half).
test('tile URL: majority class below level 13, the nearest 10 m cell from 13 in (the level the readout reads included)', () => {
  const interp = (z) => new URL(lulcTileUrl(z, 0, 0, 2025)).searchParams.get('interpolation');
  for (const z of [0, 1, 4, 8, 12]) assert.equal(interp(z), 'RSP_Majority', `level ${z}`);
  assert.equal(MAJORITY_BELOW_LEVEL, 13);
  for (const z of [13, MAX_LEVEL]) assert.equal(interp(z), null, `level ${z}: the service default, nearest`);
});

// critic 2026-12-08: majority skips cells with no data, so over open sea an island or reef drew a whole pixel of Water.
test('mask URL: below level 13 the same box, year and size, nearest; none from 13 in, where the tile is nearest already', () => {
  for (const z of [0, 4, 12]) {
    const tile = new URL(lulcTileUrl(z, 1, 1, 2021)), mask = new URL(lulcMaskUrl(z, 1, 1, 2021));
    assert.equal(tile.searchParams.get('interpolation'), 'RSP_Majority', 'positive control: the tile is majority');
    assert.equal(mask.searchParams.get('interpolation'), null, `level ${z}: the mask is nearest`);
    tile.searchParams.delete('interpolation');
    assert.deepEqual([...mask.searchParams].sort(), [...tile.searchParams].sort(), `level ${z}: otherwise the same request`);
    assert.equal(mask.origin + mask.pathname, tile.origin + tile.pathname);
  }
  for (const z of [13, MAX_LEVEL]) assert.equal(lulcMaskUrl(z, 1, 1, 2021), null);
});

// Cesium's Resource turns every %7B/%7D back into a brace (its URL-template placeholders), and the service answers a raw
// brace with a 400 that has no CORS header, so the browser drew no tile at all (qa-esri-lulc, 2026-10-26).
test('tile URL reaches the service as written: through Cesium Resource every parameter survives and no raw brace is sent', () => {
  for (const url of [lulcTileUrl(3, 2, 5, 2021), lulcTileUrl(MAX_LEVEL, 4000, 6000, FIRST_YEAR)]) {
    const sent = new Cesium.Resource({ url }).url;
    const want = [...new URL(url).searchParams].sort();
    assert.deepEqual([...new URL(sent).searchParams].sort(), want);
    assert.ok(want.length >= 7);
    assert.doesNotMatch(sent, /[{}]/);
  }
});

test('pixels: each legend colour is its class, transparent is none, any other colour or partial alpha is named', () => {
  assert.equal(CLASSES.length, 9);
  for (const c of CLASSES) assert.equal(decodeLulcPixel([...c.rgb, 255]).label, c.label);
  assert.equal(decodeLulcPixel([0, 0, 0, 0]).kind, 'none');
  assert.equal(decodeLulcPixel([53, 130, 34, 255]).kind, 'unknown');
  assert.equal(decodeLulcPixel([53, 130, 33, 128]).kind, 'unknown', 'a blended pixel is not a class');
  assert.equal(decodeLulcPixel([255, 255, 255, 255]).kind, 'unknown', "the legend's No Data white is never drawn opaque");
});

test('time bar: live draws 2025; a scrubbed year rebuilds the drape for that year, the same year does not; extent 2017–2025', async () => {
  const { layer, providers, loads, masks } = harness();
  assert.deepEqual(layer.getObservedExtent(), { startMs: Date.UTC(2017, 0, 1), endMs: Date.UTC(2025, 11, 31, 23) });
  layer.enable();
  assert.equal(await layer.update(), true);
  assert.equal(providers.length, 1);
  providers[0].requestImage(5, 9, 4);
  assert.equal(loads.at(-1), lulcTileUrl(4, 5, 9, 2025));
  assert.equal(masks.at(-1), lulcMaskUrl(4, 5, 9, 2025), 'each tile is loaded with its mask');
  assert.equal(layer.getStats().time, '2025');

  await layer.setObservedTime('2019-06-01T00:00:00Z');
  assert.equal(providers.length, 2);
  providers[1].requestImage(5, 9, 4);
  assert.equal(loads.at(-1), lulcTileUrl(4, 5, 9, 2019));
  assert.equal(layer.getStats().time, '2019');
  await layer.setObservedTime('2019-11-30T00:00:00Z');
  assert.equal(providers.length, 2, 'another instant in 2019 keeps the drape');
  await layer.setObservedTime('2026-02-01T00:00:00Z');
  assert.equal(providers.length, 3);
  providers[2].requestImage(5, 9, 4);
  assert.equal(loads.at(-1), lulcTileUrl(4, 5, 9, 2025), 'after the last year: the newest map');
});

test('before 2017 the drape is hidden and the gap is named; live shows it again', async () => {
  const { layer, list } = harness();
  layer.enable();
  await layer.update();
  await layer.setObservedTime('2012-03-01T00:00:00Z');
  assert.equal(list.at(-1).show, false);
  assert.match(layer.getStats().error, /no land cover is mapped before 2017 \(shown: 2012-03-01\)/);
  assert.equal(layer.getStats().time, null);
  await layer.setObservedTime(null);
  assert.equal(list.at(-1).show, true);
  assert.equal(layer.getStats().error, null);
});

test('readout: the class from the level-14 tile of the year shown; none, odd colour, failed fetch, off and before 2017', async () => {
  const lat = 41.6, lon = -93.6;
  const h = harness();
  assert.equal(await h.layer.readoutAt(lat, lon), null, 'off → no row');
  h.layer.enable();
  await h.layer.update();
  const r = await h.layer.readoutAt(lat, lon);
  assert.deepEqual([r.status, r.text, r.date], ['class', 'Trees', '2025']);
  const t = tilePixel(lat, lon, MAX_LEVEL, 256);
  assert.deepEqual(h.reads.at(-1), { url: lulcTileUrl(MAX_LEVEL, t.x, t.y, 2025), px: t.px, py: t.py });
  await h.layer.setObservedTime('2018-05-01T00:00:00Z');
  await h.layer.readoutAt(lat, lon);
  assert.equal(h.reads.at(-1).url, lulcTileUrl(MAX_LEVEL, t.x, t.y, 2018));
  await h.layer.setObservedTime('2010-05-01T00:00:00Z');
  assert.equal((await h.layer.readoutAt(lat, lon)).status, 'outside');

  const none = harness({ pixel: [0, 0, 0, 0] });
  none.layer.enable();
  await none.layer.update();
  const n = await none.layer.readoutAt(lat, lon);
  assert.deepEqual([n.status, n.text, n.date], ['class', NONE_TEXT, '2025']);

  const odd = harness({ pixel: [1, 2, 3, 255] });
  odd.layer.enable();
  await odd.layer.update();
  const o = await odd.layer.readoutAt(lat, lon);
  assert.equal(o.status, 'error');
  assert.match(o.error, /unrecognised pixel 1,2,3,255/);

  const errs = [];
  const orig = console.error;
  console.error = (...a) => errs.push(a);
  try {
    const bad = harness({ fail: new Error('GIBS tile HTTP 500') });
    bad.layer.enable();
    await bad.layer.update();
    const b = await bad.layer.readoutAt(lat, lon);
    assert.deepEqual([b.status, b.error], ['error', 'GIBS tile HTTP 500']);
  } finally {
    console.error = orig;
  }
  assert.equal(errs.length, 1, 'a failed readout is logged once');
  assert.equal((await h.layer.readoutAt(91, 0)).status, 'outside');
});

test('tile failures: the limit marks the layer failing, an update retries with a fresh provider; a stale provider is ignored', async () => {
  const errs = [];
  const orig = console.error;
  console.error = (...a) => errs.push(a);
  try {
    const { layer, providers } = harness();
    layer.enable();
    await layer.update();
    for (let i = 0; i < TILE_FAILURE_LIMIT - 1; i++) providers[0].fail(new Error('HTTP 503'));
    assert.equal(layer.getStats().error, null, 'below the limit the layer is still healthy');
    providers[0].fail(new Error('HTTP 503'));
    assert.equal(layer.getStats().error, 'map tiles failing');
    await layer.update();
    assert.equal(providers.length, 2, 'a fresh provider is the retry');
    assert.equal(layer.getStats().error, null);
    for (let i = 0; i < TILE_FAILURE_LIMIT; i++) providers[0].fail(new Error('HTTP 503'));
    assert.equal(layer.getStats().error, null, 'the old provider cannot mark the new one');
  } finally {
    console.error = orig;
  }
  assert.equal(errs.length, 1);
});

test('legend: a swatch per class in the service colours, then a short note with the years and sampling; the credit on the row', () => {
  const { layer } = harness();
  const { legend } = layer.getRowControls();
  assert.equal(legend.length, CLASSES.length + 1);
  assert.deepEqual(legend[1], { label: 'Trees', color: 'rgb(53,130,33)', count: null });
  const note = legend.at(-1).label;
  assert.match(note, /2017–2025/);
  assert.match(note, /Zoomed out, each pixel shows the most common class under it\./);
  // critic 2026-12-08: "one long run-on sentence" (~70 words, the parts joined by semicolons); now short sentences
  const parts = note.split(/(?<=\.) /);
  assert.ok(parts.length >= 3, `sentences: ${JSON.stringify(parts)}`);
  for (const p of parts) assert.ok(p.split(/\s+/).length <= 22, `a sentence a reader takes in at once: ${p}`);
  // critic 2026-12-08: at 67 words it ran 10 lines and pushed the next row past the Layers panel's edge. With the ocean masked
  // there is no near-shore rim to explain; the 10 m is in the layer's name; the credit and licence are the row's source line,
  // drawn just above the legend, so the caption does not repeat them
  assert.ok(note.split(/\s+/).length <= 40, `the caption in at most 40 words: ${note.split(/\s+/).length}`);
  assert.doesNotMatch(note, /near-shore|CC BY/);
  assert.equal(layer.source, 'Impact Observatory, Microsoft and Esri via Esri · data CC BY 4.0', 'positive control: the row credits the source');
});

test('wired in main.js: registered, a drape, read on click, on the time bar; Habitats beside MODIS land cover; token lu', () => {
  const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.match(main, /import \{ esriLulcLayer \} from '\.\/data\/esriLulc\.js';/);
  assert.match(main, /dataManager\.register\(esriLulcLayer\);/);
  const list = (re) => main.match(re)?.[1].split(',').map((s) => s.trim());
  const drapes = list(/const drapeLayers = \[([^\]]+)\];/);
  const reads = list(/const readGibsLayers = \(\{ lat, lon \}\) => \[\n\s*\.\.\.\[([^\]]+)\]/);
  const observed = list(/const observedLayers = \[([^\]]+)\];/);
  assert.ok(drapes?.includes('hansenLossLayer') && reads?.includes('hansenLossLayer') && observed?.includes('hansenLossLayer'), 'positive control: the three lists were found');
  assert.ok(drapes.includes('esriLulcLayer'), 'a drape, so turning it on turns another drape off');
  assert.ok(reads.includes('esriLulcLayer'), 'read on click');
  assert.ok(observed.includes('esriLulcLayer'), 'one map a year, on the time bar');
  const habitats = LAYER_GROUPS.find((g) => g.id === 'habitats').layers;
  assert.equal(habitats.indexOf('esri-lulc'), habitats.indexOf('gibs-landcover') + 1);
  assert.ok(REGISTERED_LAYER_IDS.includes('esri-lulc'));
  assert.equal(LAYER_STATE_REGISTRY.find((e) => e.id === 'esri-lulc')?.token, 'lu');
});

// critic 2026-12-05: a ring round the South Pole and dark coast outlines. The classes stop at 80° S (the data's UTM grid) and at every
// coast, beside transparent pixels; a filtered blend of the two is a half-transparent grey line. The layer is drawn nearest-pixel.
test('the land cover is drawn nearest-pixel, so a class edge beside no data draws no blended ring; the label says none south of 80° S', async () => {
  assert.equal(LULC_LAYER_OPTIONS.minificationFilter, Cesium.TextureMinificationFilter.NEAREST);
  assert.equal(LULC_LAYER_OPTIONS.magnificationFilter, Cesium.TextureMagnificationFilter.NEAREST);
  const h = harness();
  h.layer.enable();
  await h.layer.update();
  assert.equal(h.list.length, 1, 'positive control: the layer is drawn');
  assert.equal(h.list[0].options, LULC_LAYER_OPTIONS);
  // the real constructor takes them (not only the fake): a Cesium ImageryLayer built with these options keeps them
  const real = new Cesium.ImageryLayer({ tilingScheme: new Cesium.WebMercatorTilingScheme(), rectangle: Cesium.Rectangle.MAX_VALUE, ready: true, errorEvent: new Cesium.Event() }, LULC_LAYER_OPTIONS);
  assert.equal(real.magnificationFilter, Cesium.TextureMagnificationFilter.NEAREST);
  assert.match(h.layer.getRowControls().legend.at(-1).label, /none south of 80° S/);
});

// critic 2026-12-08: a solid "Water" block on the Ross Ice Shelf at 180°. It is the service's own class (getSamples: 1 in 2023 and
// 2025, 9 in 2017–2021), drawn as served; the caption names it, by years and place, as the source's error.
test('the caption names the source error on the Ross Ice Shelf, with the years it is in, beside the 80° S note', () => {
  const h = harness();
  const caption = h.layer.getRowControls().legend.at(-1).label;
  assert.match(caption, /none south of 80° S/, 'positive control: the caption is the one that describes coverage');
  assert.match(caption, /Source error: the 2023–2025 maps show a strip of the Ross Ice Shelf at 180° as water\./);
});

test('bleedEdges gives each transparent pixel beside a class that class colour, alpha kept 0; others are left alone', () => {
  // 4x1: snow, clear, clear, water — the clear pixels take their neighbour's colour; a lone clear pixel far from any class stays black
  const SNOW = [242, 250, 255, 255], WATER = [26, 91, 171, 255], CLEAR = [0, 0, 0, 0];
  const row = Uint8Array.from([...SNOW, ...CLEAR, ...CLEAR, ...WATER]);
  bleedEdges(row, 4, 1);
  assert.deepEqual([...row], [...SNOW, 242, 250, 255, 0, 26, 91, 171, 0, ...WATER]);
  const far = Uint8Array.from([...SNOW, ...CLEAR, ...CLEAR, ...CLEAR]);
  bleedEdges(far, 4, 1);
  assert.deepEqual([...far.slice(8)], [0, 0, 0, 0, 0, 0, 0, 0], 'positive control: two pixels from a class, still clear black');
  assert.equal(far[7], 0, 'alpha untouched');
});

test('loadLulcTile decodes the service PNG to raw RGBA for Cesium and bleeds it (real tile, 80° S edge)', async () => {
  // fixtures/esri-lulc-z2-1-3.png: lulcTileUrl(2, 1, 3, 2025) fetched 2026-12-06; column 128 runs water, snow to 80.03° S, then clear
  const bytes = readFileSync(new URL('./fixtures/esri-lulc-z2-1-3.png', import.meta.url));
  const tile = await loadLulcTile('u', null, async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.equal(tile.internalFormat, Cesium.PixelFormat.RGBA);
  assert.deepEqual([tile.width, tile.height, tile.bufferView.length], [256, 256, 256 * 256 * 4]);
  const at = (x, y) => [...tile.bufferView.slice((y * 256 + x) * 4, (y * 256 + x) * 4 + 4)];
  assert.deepEqual(at(128, 140), [242, 250, 255, 255], 'the last snow row');
  assert.deepEqual(at(128, 141), [242, 250, 255, 0], 'the first clear row carries the snow colour');
  assert.deepEqual(at(128, 200), [0, 0, 0, 0], 'positive control: deep in the clear area, untouched');
});

test('clearWhereMaskClear clears each pixel whose mask pixel is clear and keeps the rest; a mask of another size throws', () => {
  const WATER = [26, 91, 171, 255], TREES = [53, 130, 33, 255], CLEAR = [0, 0, 0, 0];
  const data = Uint8Array.from([...WATER, ...TREES]);
  clearWhereMaskClear(data, Uint8Array.from([...CLEAR, ...WATER]));
  assert.deepEqual([...data], [...CLEAR, ...TREES], 'the masked pixel is cleared; the other keeps its own class, not the mask colour');
  assert.throws(() => clearWhereMaskClear(data, new Uint8Array(4)), /land cover: mask is 4 bytes, tile 8/);
});

test('loadLulcTile cuts a majority tile to its nearest mask (real tiles over the Maldives and Madagascar)', async () => {
  // fixtures/esri-lulc-z3-5-4-{maj,near}.png: lulcTileUrl and lulcMaskUrl (3, 5, 4, 2025), fetched 2026-12-08. Majority drew 2509
  // pixels and nearest 1670; the 839 majority drew alone are 813 Water (Maldives, Chagos, Seychelles, reefs) and 26 coast land.
  const read = (name) => { const b = readFileSync(new URL(`./fixtures/esri-lulc-z3-5-4-${name}.png`, import.meta.url)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const fetchBytes = async (u) => read(u);
  const drawn = (t) => { let n = 0; for (let i = 3; i < t.bufferView.length; i += 4) if (t.bufferView[i]) n += 1; return n; };
  const at = (t, x, y) => [...t.bufferView.slice((y * 256 + x) * 4, (y * 256 + x) * 4 + 4)];
  const alone = await loadLulcTile('maj', null, fetchBytes), masked = await loadLulcTile('maj', 'near', fetchBytes);
  const near = await loadLulcTile('near', null, fetchBytes);
  assert.deepEqual([drawn(alone), drawn(near)], [2509, 1670], 'positive control: majority alone draws more than nearest');
  assert.deepEqual(at(alone, 159, 0), [26, 91, 171, 255], 'positive control: majority alone draws Water by the Maldives');
  assert.equal(drawn(masked), 1670, "masked: nearest's footprint");
  assert.equal(at(masked, 159, 0)[3], 0, 'masked: no Water where nearest has no data');
  assert.deepEqual(at(near, 10, 90), [53, 130, 33, 255], 'nearest reads one Trees cell here');
  assert.deepEqual(at(masked, 10, 90), [239, 207, 168, 255], 'masked: the pixel keeps its majority class, Rangeland');
});
