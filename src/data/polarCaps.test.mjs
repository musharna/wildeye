import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rowColour, edgeColours, createPolarCaps, MERCATOR_MAX_LAT } from './polarCaps.js';

const W = [70, 107, 159, 255];
const L = [200, 180, 120, 255];
const T = [0, 0, 0, 0];
const row = (n, p) => Array.from({ length: n }, () => p);

test('rowColour: the most common opaque colour when the row is mostly opaque and it holds half; else null', () => {
  assert.deepEqual(rowColour([...row(12, W), ...row(4, L)]), W);
  assert.equal(rowColour([...row(8, W), ...row(8, T)]), null, 'half transparent: the basemap shows there anyway');
  assert.equal(rowColour([...row(7, W), ...row(5, L), ...row(4, [9, 9, 9, 255])]), null, 'no colour holds half');
  // 11 opaque of 16 is under 3/4 only if the half-transparent five do not count as opaque
  assert.equal(rowColour([...row(11, W), ...row(5, [70, 107, 159, 128])]), null, 'a part-transparent pixel is not opaque');
});

test('edgeColours reads the top row and the bottom row of the tile it is given', async () => {
  const reads = [];
  const read = async (url, x, y) => { reads.push([url, x, y]); return { rgba: y === 0 ? W : L }; };
  assert.deepEqual(await edgeColours(read, 'u/0/0/0.png'), { n: W, s: L });
  assert.equal(reads.length, 32);
  assert.deepEqual([...new Set(reads.map((r) => r[2]))].sort((a, b) => a - b), [0, 255]);
  assert.ok(reads.every((r) => r[0] === 'u/0/0/0.png' && r[1] >= 0 && r[1] < 256));
});

test('caps: one per coloured edge, past 85.05°, stacked as the drape\'s own entries; shown with it; dropped and replaced cleanly', () => {
  const list = [];
  const stack = [];
  const imageryLayers = { add: (l) => list.push(l), remove: (l) => list.splice(list.indexOf(l), 1) };
  const made = [];
  const caps = createPolarCaps({
    imageryLayers, id: 'gibs-landcover', zrank: 14,
    stack: (_l, id, layer, z) => stack.push([id, layer ? 'on' : 'off', z]),
    layerFor: (rgba, rect) => { const l = { rgba, rect, show: true }; made.push(l); return l; },
  });
  caps.set({ n: W, s: null });
  assert.equal(list.length, 1);
  assert.deepEqual(made[0].rect, [-180, MERCATOR_MAX_LAT, 180, 90]);
  assert.equal(made[0].show, false, 'hidden until the drape says it shows');
  assert.deepEqual(stack, [['gibs-landcover#cap-n', 'on', 14]]);
  caps.setShow(true);
  assert.equal(made[0].show, true);
  caps.set({ n: W, s: L }); // a new date: the old cap goes first
  assert.equal(list.length, 2);
  assert.deepEqual(made[2].rect, [-180, -90, 180, -MERCATOR_MAX_LAT]);
  assert.equal(made[2].show, true, 'a cap made while the drape shows starts shown');
  caps.drop();
  assert.equal(list.length, 0);
  assert.equal(caps.count(), 0);
});
