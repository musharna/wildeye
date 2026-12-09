// src/data/tracks.test.mjs — track contract layer: pure helpers + contract + observed-time clipping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { citationHtml, clipSegment, describeTrack, createTracksLayer, groupColor, GROUP_COLORS } from './tracks.js';

const T = (h) => `2026-09-10T${String(h).padStart(2, '0')}:00:00Z`;

test('clipSegment: null before first fix, interpolated head inside, full segment after last', () => {
  const coords = [[0, 0], [2, 0], [4, 2]];
  const times = [T(0), T(2), T(4)];
  assert.equal(clipSegment(coords, times, Date.parse('2026-09-09T00:00:00Z')), null);
  const mid = clipSegment(coords, times, Date.parse(T(3)));
  assert.deepEqual(mid.head, [3, 1]);
  assert.deepEqual(mid.coords, [[0, 0], [2, 0], [3, 1]]);
  assert.equal(mid.complete, false);
  const end = clipSegment(coords, times, Date.parse('2026-09-11T00:00:00Z'));
  assert.equal(end.complete, true); assert.equal(end.coords.length, 3);
  assert.equal(clipSegment([], [], 0), null);
  assert.equal(clipSegment(coords, times, NaN), null);
});

test('describeTrack escapes and carries citation + licence', () => {
  const html = describeTrack({ species: 'spotted seal', sci: 'Phoca largha', animal: '<b>', start: '2018-04-20T00:00:00Z', end: '2018-06-18T00:00:00Z', n: 40, institution: 'NOAA AFSC', citation: 'London et al. 2025', license: 'free to redistribute, no warranty', url: 'https://x', source_name: 'ATN' });
  assert.match(html, /<b>Spotted Seal<\/b> <i>Phoca largha<\/i>.*&lt;b&gt;.*40 fixes.*NOAA AFSC.*London et al\. 2025.*free to redistribute/s);
  // the species is the file's common name in Title Case (live tracks.geojson 2026-12-08); a name already capitalized keeps its case
  assert.match(describeTrack({ species: 'eastern Santa Cruz giant tortoise', sci: 'Chelonoidis donfaustoi', n: 9 }), /^<b>Eastern Santa Cruz Giant Tortoise<\/b> <i>Chelonoidis donfaustoi<\/i>/);
  assert.match(describeTrack({ species: "Blainville's beaked whale", sci: 'Mesoplodon densirostris', n: 2 }), /^<b>Blainville's Beaked Whale<\/b>/);
  // positive control: a species field that holds the binomial itself keeps its lowercase epithet
  assert.match(describeTrack({ species: 'Panthera leo', sci: 'Panthera leo', n: 2 }), /^<b>Panthera leo<\/b> <i>Panthera leo<\/i>/);
  // five groups, five different colours, fixed per group (not by position in the file)
  const css = Object.values(GROUP_COLORS);
  assert.deepEqual(Object.keys(GROUP_COLORS), ['whales & dolphins', 'seals', 'land mammals', 'birds', 'reptiles']);
  assert.equal(new Set(css).size, 5);
  assert.equal(groupColor('seals').toCssHexString(), Cesium.Color.fromCssColorString(GROUP_COLORS.seals).toCssHexString());
  assert.throws(() => groupColor('rodents'), /no colour for group/);
});

// Two Movebank citations verbatim from the live tracks.geojson (2026-12-05): HTML, which the popup printed as text (critic 2026-12-05).
const VULTURES = "Bildstein KL, Barber D, Bechard MJ, Graña Grilli M, Therrien J. 2021. Data from: Study \"Vultures Acopian Center USA GPS\" (2003-2021). Movebank Data Repository. <a href=\"https://www.doi.org/10.5441/001/1.f3qt46r2\" target=\"_blank\">https://www.doi.org/10.5441/001/1.f3qt46r2</a> <br><br> Mallon JM, Bildstein KL, Fagan WF. 2021. Inclement weather forces stopovers and prevents migratory progress for obligate soaring migrants. Mov Ecol. 9:39. https://doi.org/10.1186/s40462-021-00274-6 <br><br> Graña Grilli M, Lambertucci SA, Therrien J-F, Bildstein KL. 2017. Wing size but not wing shape is related to migratory behavior in a soaring bird. J Avian Biol. 48(5):669-678. https://doi.org/10.1111/jav.01220 <br><br> Dodge S, Bohrer G, Bildstein K, Davidson SC, Weinzierl R, Mechard MJ, Barber D, Kays R, Brandes D, Han J, et al. 2014. Environmental drivers of variability in the movement ecology of turkey vultures (Cathartes aura) in North and South America. Philos T Roy Soc B. 369(1643):20130195. https://doi.org/10.1098/rstb.2013.0195 <br><br> Portions of these data are published with DOIs 10.5441/001/1.37r2b884 (study  \"Vultures Acopian Center USA 2003-2016\") and 10.5441/001/1.46ft1k05 (study  \"Turkey vultures in North and South America (data from Dodge et al. 2014)\")";
const ECOSPHERE = "Clermont J., Grenier-Potvin A., Duchesne É., Couchoux C., Dulude-de Broin F., Beardsell A., Bêty J., Berteaux D. 2021. The predator activity landscape predicts the anti-predator behavior and distribution of prey in a tundra community. Ecosphere 12(12):e03858. <a href=\"https://doi.org/10.1002/ecs2.3858\"target=\"_blank\">https://doi.org/10.1002/ecs2.3858</a><br><br>Clermont J., Woodward-Gagné S., Berteaux D. 2021. Digging into the behaviour of an active hunting predator: arctic fox prey caching events revealed by accelerometry. Mov Ecol 9:58. <a href=\"https://doi.org/10.1186/s40462-021-00295-1\" target=\"_blank\"> https://doi.org/10.1186/s40462-021-00295-1</a><br><br>Poulin M-P, Clermont J, Berteaux D. 2021. Extensive daily movement rates measured in territorial arctic foxes. Ecol Evol. 11(6):2503-14. <a href=\"https://www.doi.org/10.1002/ece3.7165  \" target=\"_blank\">https://www.doi.org/ 10.1002/ece3.7165</a><br><br>Grenier-Potvin A, Clermont J, Gauthier G, Berteaux D. 2021. Prey and habitat distribution are not enough to explain predator habitat selection: addressing intraspecific interactions, behavioural state and time. Mov Ecol. 9:12.  <a href=\"https://www.doi.org/10.1186/s40462-021-00250-0\" target=\"_blank\">https://www.doi.org/10.1186/s40462-021-00250-0</a><br><br>";

test('citationHtml: Movebank HTML becomes lines of text with linked DOIs, never escaped markup', () => {
  for (const raw of [VULTURES, ECOSPHERE]) {
    const html = citationHtml(raw);
    assert.doesNotMatch(html, /&lt;|&gt;|target=&quot;/, 'no markup shown as text');
    assert.doesNotMatch(html, /<br><br>|^<br>|<br>$/, 'no empty lines');
    // every DOI in the source is a link to itself, once
    const dois = [...new Set(raw.match(/href="[^"]+"/g).map((h) => h.slice(6, -1).trim()))];
    for (const u of dois) assert.ok(html.includes(`<a href="${u}" target="_blank" rel="noopener">${u}</a>`), u);
    // one link per URL the reader sees: every URL in the source, less the copy each <a> carries in its href
    const shown = raw.match(/https?:\/\//g).length - raw.match(/href="https?:\/\//g).length;
    assert.equal(html.match(/<a /g).length, shown);
    assert.equal(new Set(html.match(/href="[^"]+"/g)).size, html.match(/<a /g).length, 'no URL linked twice');
  }
  // a hand-typed link in the source: href "https://www.doi.org/10.1002/ece3.7165  ", label "https://www.doi.org/ 10.1002/ece3.7165"
  const e = citationHtml(ECOSPHERE);
  assert.match(e, /Ecol Evol\. 11\(6\):2503-14\. <a href="https:\/\/www\.doi\.org\/10\.1002\/ece3\.7165" target="_blank" rel="noopener">https:\/\/www\.doi\.org\/10\.1002\/ece3\.7165<\/a><br>/);
  assert.doesNotMatch(e, />https:\/\/www\.doi\.org\/<\/a>/, 'no link cut off at the typed space');
  const v = citationHtml(VULTURES);
  assert.match(v, /^Bildstein KL, .*Movebank Data Repository\. <a href="https:\/\/www\.doi\.org\/10\.5441\/001\/1\.f3qt46r2"/);
  assert.match(v, /<\/a><br>Mallon JM, Bildstein KL, Fagan WF\. 2021\./, 'a <br><br> is one line break');
  // the popup itself, as the critic opened it (black vulture, Acopian Center)
  const popup = describeTrack({ species: 'black vulture', sci: 'Coragyps atratus', animal: 'McDevitt', start: '2026-10-01T00:00:00Z', end: '2026-11-23T00:00:00Z', n: 195, institution: 'dbarber', citation: VULTURES, license: 'CC BY', url: 'https://www.movebank.org', source_name: 'Movebank' });
  assert.ok(popup.includes(`<small>${v}</small>`));
  assert.doesNotMatch(popup, /&lt;/);
  // positive control: plain text (ATN) is unchanged but escaped
  assert.equal(citationHtml('London et al. 2025 & co'), 'London et al. 2025 &amp; co');
});

test('citationHtml: hostile or odd markup is text, only http(s) URLs link', () => {
  assert.equal(citationHtml('a <script>alert(1)</script> b'), 'a alert(1) b');
  assert.equal(citationHtml('<img src=x onerror=alert(1)>x'), 'x');
  assert.equal(citationHtml('<a href="javascript:alert(1)">click</a>'), 'click (javascript:alert(1))');
  assert.equal(citationHtml('1 &lt;b&gt; 2'), '1 &lt;b&gt; 2', 'an entity for markup stays text');
  assert.equal(citationHtml('<a href="https://doi.org/1">Journal</a>'), 'Journal (<a href="https://doi.org/1" target="_blank" rel="noopener">https://doi.org/1</a>)');
  // sentence punctuation is not part of a URL; a DOI's own parentheses are
  assert.equal(citationHtml('see https://doi.org/10.1/x.'), 'see <a href="https://doi.org/10.1/x" target="_blank" rel="noopener">https://doi.org/10.1/x</a>.');
  assert.match(citationHtml('(https://doi.org/10.1016/0006-3207(93)90055-5)'), /href="https:\/\/doi\.org\/10\.1016\/0006-3207\(93\)90055-5"/);
  assert.match(citationHtml('see https://en.wikipedia.org/wiki/Vulture_(bird) now'), /href="https:\/\/en\.wikipedia\.org\/wiki\/Vulture_\(bird\)"/);
  assert.match(citationHtml('(see https://doi.org/10.1/x)'), /href="https:\/\/doi\.org\/10\.1\/x"[^)]*<\/a>\)$/);
  // review #207: single-quoted and bare hrefs, entities beyond the five, ! ? ] after a URL
  assert.equal(citationHtml("<a href='https://doi.org/1'>Journal</a>"), 'Journal (<a href="https://doi.org/1" target="_blank" rel="noopener">https://doi.org/1</a>)');
  assert.equal(citationHtml('<a href=https://doi.org/2 target=_blank>J</a>'), 'J (<a href="https://doi.org/2" target="_blank" rel="noopener">https://doi.org/2</a>)');
  assert.equal(citationHtml('Cl&eacute;ment &ndash; Gra&#241;a &#xE9; &bogus; &#0;'), 'Clément – Graña é &amp;bogus; &amp;#0;');
  assert.equal(citationHtml('see https://doi.org/x! or [https://doi.org/y]?'), 'see <a href="https://doi.org/x" target="_blank" rel="noopener">https://doi.org/x</a>! or [<a href="https://doi.org/y" target="_blank" rel="noopener">https://doi.org/y</a>]?');
  assert.match(citationHtml('https://example.org/a[1]'), /href="https:\/\/example\.org\/a\[1\]"/);
  assert.equal(citationHtml(''), '');
});

test('tracks layer: contract, chips, observed-time clipping and fading', async () => {
  const GRP = { 'ribbon seal': 'seals', 'spotted seal': 'seals', 'lion': 'land mammals' };
  const mk = (species, dataset, times, coords) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
    properties: { species, group: GRP[species], dataset, segment: 0, animal: 'A', times, start: times[0], end: times.at(-1), n: coords.length, source: 'atn', source_name: 'ATN' } });
  const gj = { type: 'FeatureCollection', species: ['lion', 'ribbon seal', 'spotted seal'], groups: ['seals', 'land mammals'], features: [
    mk('lion', 'd9', ['2010-03-01T00:00:00Z', '2010-03-02T00:00:00Z'], [[23, -21], [23.1, -21.1]]),
    mk('ribbon seal', 'd1', [T(0), T(2), T(4)], [[0, 0], [2, 0], [4, 2]]),
    mk('spotted seal', 'd2', ['2026-08-01T00:00:00Z', '2026-08-02T00:00:00Z'], [[10, 10], [11, 11]]),
    { ...mk('spotted seal', 'd2', ['2026-08-05T00:00:00Z', '2026-08-06T00:00:00Z'], [[12, 12], [13, 13]]), properties: { ...mk('spotted seal', 'd2', ['2026-08-05T00:00:00Z', '2026-08-06T00:00:00Z'], [[12, 12], [13, 13]]).properties, segment: 1 } },
  ] };
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => gj });
  try {
    const l = createTracksLayer();
    for (const k of ['init', 'enable', 'disable', 'update', 'destroy', 'getStats', 'getAnalystRecords', 'getRowControls', 'setParams', 'getParams', 'setObservedTime']) assert.equal(typeof l[k], 'function');
    let ds; l.init({ dataSources: { add(d) { ds = d; }, remove() {} } });
    assert.equal(await l.update(), true);
    assert.equal(ds.entities.values.length, 7, 'four polylines + one head per deployment (last segment only)');
    // a head dot must not show through the Earth: with depth testing off at any distance, Alaska's seal
    // heads drew over the Balkans and Hawaii's whales over the Sahara from an Africa view (2026-09-25)
    const heads0 = ds.entities.values.filter((e) => e.id.endsWith(':head'));
    assert.ok(heads0.length > 0);
    for (const h of heads0) assert.equal(h.point.disableDepthTestDistance.getValue(), 50_000, 'same as the other bio point layers');
    assert.deepEqual(l.getRowControls().chips.map((c) => c.label), ['Seals 3', 'Land mammals 1'], 'one chip per group, in legend order, segment counts');
    assert.deepEqual(l.getRowControls().legend.slice(0, 2).map((g) => [g.label, g.color]), [['seals', GROUP_COLORS.seals], ['land mammals', GROUP_COLORS['land mammals']]]);
    const lion = ds.entities.values.find((e) => e.id.startsWith('trk:d9'));
    const seal = ds.entities.values.find((e) => e.id.startsWith('trk:d1'));
    assert.equal(lion.polyline.material.getValue().color.withAlpha(1).toCssHexString(), Cesium.Color.fromCssColorString(GROUP_COLORS['land mammals']).toCssHexString(), 'coloured by group');
    assert.equal(seal.polyline.material.getValue().color.withAlpha(1).toCssHexString(), Cesium.Color.fromCssColorString(GROUP_COLORS.seals).toCssHexString());
    // observed time inside track 1, outside track 2
    assert.equal(l.setObservedTime(T(3)), true);
    const heads = ds.entities.values.filter((e) => e.id.endsWith(':head'));
    assert.equal(heads.length, 1, 'only the in-span track gets a head');
    const faded = ds.entities.values.find((e) => e.id.startsWith('trk:d2'));
    assert.ok(faded.polyline.material.getValue().color.alpha < 0.5, 'out-of-span track is faded');
    assert.equal(l.setParams({ 'land mammals': false }), true);
    assert.equal(l.setParams({ 'ribbon seal': false }), false, 'species are not toggles any more');
    assert.equal(ds.entities.values.filter((e) => e.id.startsWith('trk:d9') && e.show).length, 0, 'the lion is hidden with its group');
    assert.ok(ds.entities.values.filter((e) => e.id.startsWith('trk:d1') && e.show).length > 0, 'seals stay');
    assert.equal(l.setObservedTime(null), true);
    assert.equal(ds.entities.values.filter((e) => e.id.endsWith(':head')).length, 3);
    assert.equal(l.setObservedTime('bad'), false);
    l.enable();
    assert.equal(l.getAnalystRecords().length, 2, 'hidden group excluded');
    assert.deepEqual(l.getAnalystRecords().map((r) => r.group), ['seals', 'seals']);
  } finally { globalThis.fetch = saved; }
});

test('tracks layer refuses a file with a track outside the five groups, loudly', async () => {
  const f = (group) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] },
    properties: { species: 'x', group, dataset: 'd', segment: 0, times: ['2020-01-01T00:00:00Z', '2020-01-02T00:00:00Z'] } });
  const saved = globalThis.fetch;
  try {
    const l = createTracksLayer();
    l.init({ dataSources: { add() {}, remove() {} } });
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ type: 'FeatureCollection', groups: ['birds'], features: [f('birds')] }) });
    assert.equal(await l.update(), true, 'positive control: a grouped file loads');
    for (const bad of [undefined, 'rodents']) {
      globalThis.fetch = async () => ({ ok: true, json: async () => ({ type: 'FeatureCollection', groups: ['birds'], features: [f('birds'), f(bad)] }) });
      assert.equal(await l.update(), false);
      assert.match(l.getStats().error, /1 of 2 tracks have no known group/);
      assert.equal(l.getStats().count, 1, 'the last good load stays');
    }
  } finally { globalThis.fetch = saved; }
});

// ---- incremental time steps (2026-09-26): a step rebuilt all 1,132 entities (~50 ms on an Intel iGPU, 192 ms on
// swiftshader) though a weekly step changes at most 44 of 1,114 segments (median 0). Only the in-span set may be touched.
const H = (h) => new Date(Date.parse('2026-09-10T00:00:00Z') + h * 3600000).toISOString();
function shelf() {
  const f = (species, group, dataset, segment, hours, coords) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
    properties: { species, group, dataset, segment, animal: dataset, times: hours.map(H), start: H(hours[0]), end: H(hours.at(-1)), n: coords.length, source: 'atn', source_name: 'ATN' } });
  const features = [];
  for (let k = 0; k < 40; k++) features.push(f('lion', 'land mammals', `old${k}`, 0, [-9000 - k, -8990 - k], [[20 + k * 0.1, -20], [20.5 + k * 0.1, -20.5]]));
  features.push(f('ribbon seal', 'seals', 'A', 0, [0, 2, 4], [[0, 0], [2, 0], [4, 2]]));   // live at 3, complete at 5
  features.push(f('ribbon seal', 'seals', 'B', 0, [1, 3, 6, 8], [[5, 5], [6, 5], [7, 6], [8, 8]])); // live 3..7
  features.push(f('spotted seal', 'seals', 'C', 0, [6, 9], [[10, 10], [11, 11]]));        // enters at 6
  features.push(f('spotted seal', 'seals', 'C', 1, [12, 14], [[12, 12], [13, 13]]));      // not before 12
  features.push(f('lion', 'land mammals', 'L', 0, [2, 7], [[30, -1], [31, -2]]));          // group toggled below
  return { type: 'FeatureCollection', features };
}
async function loaded(gj) {
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => gj });
  try {
    const l = createTracksLayer();
    let ds; l.init({ dataSources: { add(d) { ds = d; }, remove() {} } });
    assert.equal(await l.update(), true);
    l.enable();
    return { l, ds };
  } finally { globalThis.fetch = saved; }
}
const NOW = Cesium.JulianDate.now();
const deg = (c) => { const g = Cesium.Cartographic.fromCartesian(c); return [+Cesium.Math.toDegrees(g.longitude).toFixed(6), +Cesium.Math.toDegrees(g.latitude).toFixed(6)]; };
/** What is drawn: every shown entity, keyed by the segment it belongs to (not by entity id), with geometry and style. */
function drawn(ds) {
  return ds.entities.values.filter((e) => e.show).map((e) => {
    const seg = e.id.replace(/:(live|head)$/, '').replace(/:live$/, '');
    if (e.polyline) return `line ${seg} w${e.polyline.width.getValue(NOW)} a${e.polyline.material.getValue(NOW).color.alpha.toFixed(2)} ${JSON.stringify(e.polyline.positions.getValue(NOW).map(deg))}`;
    return `head ${seg} a${e.point.color.getValue(NOW).alpha.toFixed(2)} ${JSON.stringify(deg(e.position.getValue(NOW)))} ${e.properties.kind.getValue(NOW)}`;
  }).sort();
}

test('tracks: a time step leaves every segment whose state did not change untouched', async () => {
  const { l, ds } = await loaded(shelf());
  l.setObservedTime(H(3));
  const before = new Map(ds.entities.values.map((e) => [e.id, e]));
  const events = [];
  for (const e of ds.entities.values) e.definitionChanged.addEventListener((ent, prop) => events.push(`${ent.id} ${prop}`));
  let adds = 0, removes = 0;
  const { add, remove, removeById } = ds.entities;
  ds.entities.add = function (...a) { adds++; return add.apply(this, a); };
  ds.entities.remove = function (...a) { removes++; return remove.apply(this, a); };
  ds.entities.removeById = function (...a) { removes++; return removeById.apply(this, a); };
  ds.entities.removeAll = () => assert.fail('a time step must not clear the collection');
  l.setObservedTime(H(5)); // A leaves its span, B moves on, the 40 old lions and C do not change
  for (let k = 0; k < 40; k++) {
    const e = ds.entities.values.find((x) => x.id.startsWith(`trk:old${k}:`));
    assert.equal(e, before.get(e.id), `old${k} is the same entity`);
  }
  assert.deepEqual(events.filter((x) => x.startsWith('trk:old')), [], 'nothing on an unchanged segment is redefined, so its Cesium batch is not rebuilt');
  assert.ok(adds + removes <= 6, `only the in-span set is touched (adds ${adds}, removes ${removes})`);
  assert.ok(adds + removes > 0, 'positive control: A leaving its span and B moving did change something');
});

test('tracks: stepping through time draws exactly what a fresh load at that time draws', async () => {
  const steps = [null, H(-1), H(1), H(3), H(3.5), H(5), H(6), H(7.5), H(9), H(13), H(20), null, H(3)];
  const { l, ds } = await loaded(shelf());
  l.setParams({ 'land mammals': false });
  for (const [i, t] of steps.entries()) {
    if (i === 6) l.setParams({ 'land mammals': true });
    l.setObservedTime(t);
    const fresh = await loaded(shelf());
    if (i < 6) fresh.l.setParams({ 'land mammals': false });
    fresh.l.setObservedTime(t);
    assert.deepEqual(drawn(ds), drawn(fresh.ds), `step ${i} (${t})`);
  }
  // positive control: the snapshot sees a step (B's head moves between 3 and 3.5)
  l.setObservedTime(H(3)); const a = drawn(ds); l.setObservedTime(H(3.5));
  assert.notDeepEqual(a, drawn(ds));
});

// ---- glide (spec 2026-10-01-tracks-glide-design.md): while the time bar plays, heads move between ticks.
const HOUR = 3600000;
async function loadedWithClock(gj) {
  const clock = { now: 0 };
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => gj });
  try {
    const l = createTracksLayer({ clock: () => clock.now });
    let ds; l.init({ dataSources: { add(d) { ds = d; }, remove() {} } });
    assert.equal(await l.update(), true);
    l.enable();
    return { l, ds, clock };
  } finally { globalThis.fetch = saved; }
}
const shownNow = (p) => p === undefined || p.getValue(NOW) !== false;
/** drawn(), counting only what Cesium would draw this frame: a callback may hide a line or a head. */
function drawnNow(ds) {
  return drawn({ entities: { values: ds.entities.values.filter((e) => shownNow(e.polyline?.show) && shownNow(e.point?.show)) } });
}
const isDynamic = (e) => [e.position, e.polyline?.positions, e.point?.show, e.polyline?.show].some((p) => p && !p.isConstant);
const playing = (stepMs = 2 * HOUR, tickMs = 1000) => ({ playing: true, stepMs, tickMs });

test('tracks glide: at every moment of a playing tick the layer draws exactly what a paused layer draws at that moment', async () => {
  const { l, ds, clock } = await loadedWithClock(shelf());
  // ticks of 2 h cross every boundary of the shelf: A ends at 4, C enters at 6, C's gap from 9 to 12, the old lions never
  for (const k of [-1, 1, 3, 5, 6, 8, 9, 11, 13]) {
    clock.now = 50_000 * (k + 2);
    l.setObservedTime(H(k), playing());
    for (const f of [0, 0.25, 0.5, 0.9, 1, 1.4]) {
      clock.now = 50_000 * (k + 2) + f * 1000;
      const fresh = await loaded(shelf());
      fresh.l.setObservedTime(H(k + 2 * Math.min(f, 1)));
      assert.deepEqual(drawnNow(ds), drawn(fresh.ds), `tick at ${k} h, ${f} of the way (past the tick: held at the next step)`);
    }
  }
  // positive control: the head really moves inside one tick (B between its fixes at 3 and 6)
  clock.now = 0; l.setObservedTime(H(3), playing());
  const headB = () => drawnNow(ds).find((x) => x.startsWith('head trk:B'));
  clock.now = 200; const early = headB(); clock.now = 700; const late = headB();
  assert.ok(early && late && early !== late, `${early} vs ${late}`);
});

test('tracks glide: between ticks nothing is added, removed or redefined; only the in-span set moves, and pausing stills it', async () => {
  const { l, ds, clock } = await loadedWithClock(shelf());
  l.setObservedTime(H(3), playing());
  const events = [];
  for (const e of ds.entities.values) e.definitionChanged.addEventListener((ent, prop) => events.push(`${ent.id} ${prop}`));
  let adds = 0, removes = 0;
  const { add, remove } = ds.entities;
  ds.entities.add = function (...a) { adds++; return add.apply(this, a); };
  ds.entities.remove = function (...a) { removes++; return remove.apply(this, a); };
  for (const t of [100, 400, 800, 1200]) { clock.now = t; drawnNow(ds); }
  assert.deepEqual([adds, removes, events], [0, 0, []], 'the motion is all in callbacks');
  // in the tick from 3 h to 5 h: A (to 4), B (to 8) and the lion L (2..7) cover some moment; nothing else. A also
  // leaves its span inside the tick, so its faded base line shows by callback from 4 h
  const dynamic = ds.entities.values.filter(isDynamic).map((e) => e.id.replace(/:\d+(:live|:head)?$/, '$1')).sort();
  assert.deepEqual(dynamic, ['trk:A:0', 'trk:A:0:head', 'trk:A:0:live', 'trk:B:0:head', 'trk:B:0:live', 'trk:L:0:head', 'trk:L:0:live']);
  assert.ok(ds.entities.values.filter((e) => e.id.startsWith('trk:old')).every((e) => !isDynamic(e)), 'the 40 old lions cost nothing a frame');
  // paused at the same instant: a still, drawn as a fresh paused load
  l.setObservedTime(H(3), { playing: false, stepMs: 2 * HOUR, tickMs: null });
  assert.equal(ds.entities.values.filter(isDynamic).length, 0, 'paused: nothing evaluated a frame');
  const fresh = await loaded(shelf()); fresh.l.setObservedTime(H(3));
  assert.deepEqual(drawnNow(ds), drawn(fresh.ds));
  assert.throws(() => l.setObservedTime(H(3), { playing: true, stepMs: null, tickMs: 1000 }), /step/);
});
