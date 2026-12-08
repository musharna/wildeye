// src/bio/revealSpot.test.mjs — keep a tapped spot in view beside its card (critic 2026-12-05: a phone's card covered it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { circleShift, panBy, spotShift, whenAtRest } from './revealSpot.js';

// a 390x844 phone: the card spans 24..366 across, 480..700 down; the panels end at 158
const CARD = { left: 24, right: 366, top: 480, bottom: 700 };

test('spotShift: a spot under the card moves midway into the room above it; one clear of the card stays', () => {
  assert.deepEqual(spotShift({ spot: { x: 195, y: 523 }, card: CARD, top: 158 }), { x: 195, y: 319 }); // (182 + 456) / 2
  assert.equal(spotShift({ spot: { x: 195, y: 300 }, card: CARD, top: 158 }), null, 'above the card');
  assert.equal(spotShift({ spot: { x: 195, y: 760 }, card: CARD, top: 158 }), null, 'below it');
  assert.deepEqual(spotShift({ spot: { x: 195, y: 470 }, card: CARD, top: 158 }), { x: 195, y: 319 }, 'within the margin above its edge');
  assert.equal(spotShift({ spot: { x: 195, y: 523 }, card: { ...CARD, top: 220 }, top: 158 }), null, 'no room above a tall card');
  assert.equal(spotShift({ spot: null, card: CARD, top: 158 }), null);
});

// Critic 4 (2026-12-08), measured on a 390x844 phone: the list card 278..717, the folded panels ending at 164, Central Park's 10 km circle
// 180 px in radius at 40 km up. The spot went above the card, but half its circle stayed under the card and the panels.
const PHONE = { left: 0, right: 390 };
test('circleShift: a circle the card cuts goes midway into the room above it, the camera rising until it fits; a clear one stays', () => {
  const card = { left: 24, right: 366, top: 278, bottom: 717 };
  const got = circleShift({ spot: { x: 195, y: 422 }, radius: 180, card, top: 164, globe: PHONE });
  assert.equal(got.y, 221, '(172 + 270) / 2');
  assert.equal(got.zoom, 180 / 49, 'the room is 98 px tall: a 49 px radius fits');
  assert.equal(got.x, 195);
  // a lower card (396..717): the same circle needs less rise
  const lower = circleShift({ spot: { x: 195, y: 582 }, radius: 180, card: { ...card, top: 396 }, top: 164, globe: PHONE });
  assert.deepEqual(lower, { x: 195, y: 280, zoom: 180 / 108 });
  // a circle that already fits is not zoomed into: the camera never comes down
  assert.equal(circleShift({ spot: { x: 195, y: 500 }, radius: 40, card: { ...card, top: 396 }, top: 164, globe: PHONE }).zoom, 1);
  // the card's top edge within half the radius below the spot cuts a fifth of the disc or more: that counts, though the spot is clear
  assert.notEqual(circleShift({ spot: { x: 195, y: 330 }, radius: 180, card: { ...card, top: 396 }, top: 164, globe: PHONE }), null);
  // positive controls: a spot farther above the card than half the radius, or beside the card, stays where it is
  assert.equal(circleShift({ spot: { x: 195, y: 300 }, radius: 180, card: { ...card, top: 396 }, top: 164, globe: PHONE }), null, 'card edge 96 px below, radius/2 = 90');
  assert.equal(circleShift({ spot: { x: 640, y: 500 }, radius: 4, card: { left: 896, right: 1256, top: 300, bottom: 696 }, top: 0, globe: { left: 0, right: 1280 } }), null, 'desktop: beside the card');
  assert.equal(circleShift({ spot: { x: 195, y: 422 }, radius: 180, card: { ...card, top: 210 }, top: 164, globe: PHONE }), null, 'no room above a tall card');
  assert.equal(circleShift({ spot: { x: 195, y: 422 }, radius: null, card, top: 164, globe: PHONE }), null, 'no circle: spotShift decides');
  // a circle wider than the window fits across it, and its centre moves in from an edge so all of it shows
  const wide = circleShift({ spot: { x: 30, y: 600 }, radius: 300, card: { left: 0, right: 390, top: 700, bottom: 800 }, top: 0, globe: PHONE });
  assert.equal(wide.zoom, 300 / 187);
  assert.equal(wide.x, 195, 'pushed in from the left edge');
  // review #233: the fit and the clamp are to the globe's own span, not 0..its right edge: a 390 px globe offset 100 px fits a 187 px
  // radius (not 237) and pushes the circle in from 100
  const offset = circleShift({ spot: { x: 130, y: 680 }, radius: 220, card: { left: 100, right: 490, top: 700, bottom: 800 }, top: 0, globe: { left: 100, right: 490 } });
  assert.deepEqual(offset, { x: 295, y: 350, zoom: 220 / 187 });
});

test('panBy: the camera moves by spot − ground-at-target, wrapping longitude and holding latitude off the poles', () => {
  assert.deepEqual(panBy({ camera: { lon: -45, lat: 30 }, spot: { lon: -45, lat: 22 }, groundAtTarget: { lon: -45, lat: 26 } }), { lon: -45, lat: 26 });
  const wrapped = panBy({ camera: { lon: 178, lat: 0 }, spot: { lon: 179, lat: 0 }, groundAtTarget: { lon: -179, lat: 0 } });
  assert.ok(Math.abs(wrapped.lon - 176) < 1e-9, `across the antimeridian: ${wrapped.lon}`);
  assert.equal(panBy({ camera: { lon: 0, lat: 89 }, spot: { lon: 0, lat: 89 }, groundAtTarget: { lon: 0, lat: 80 } }).lat, 89.9);
});

// Live 2026-12-07: the card is placed over its first frames (top 635 → 511 → 494 on a 390×844 phone, as the bottom stack moves
// it). A reveal that read the box on the first frame saw the card below the spot and did nothing (2 of 4 live runs); the card
// then rose over it. The box is read once it has held still.
test('whenAtRest reads the box once it has held still for some frames, and gives up waiting after a cap', () => {
  const frames = [];
  const nextFrame = (fn) => frames.push(fn);
  const run = () => { while (frames.length) frames.shift()(); };
  const tops = [635, 511, 511, 494, 494, 494, 494];
  let i = 0;
  const got = [];
  whenAtRest({ read: () => ({ left: 16, right: 374, top: tops[Math.min(i++, tops.length - 1)], bottom: 616 }), nextFrame, frames: 3 }, (box) => got.push(box.top));
  run();
  assert.deepEqual(got, [494], 'read at rest, not the entry box (635) nor the passing one (511)');
  assert.equal(i, 6, 'three equal reads in a row');
  // positive control: a box already at rest is read after three frames, not held back
  let j = 0;
  const still = [];
  whenAtRest({ read: () => { j++; return { left: 0, right: 1, top: 494, bottom: 1 }; }, nextFrame }, (box) => still.push(box.top));
  run();
  assert.deepEqual(still, [494]); assert.equal(j, 3);
  // a box that never settles is read at the cap, so a reveal is never lost to a moving card
  let n = 0;
  const capped = [];
  whenAtRest({ read: () => ({ left: 0, right: 1, top: n++, bottom: 1 }), nextFrame, maxFrames: 30 }, (box) => capped.push(box.top));
  run();
  assert.deepEqual(capped, [29]);
});
