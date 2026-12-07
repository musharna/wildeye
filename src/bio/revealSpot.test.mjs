// src/bio/revealSpot.test.mjs — keep a tapped spot in view beside its card (critic 2026-12-05: a phone's card covered it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { panBy, spotShift } from './revealSpot.js';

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

test('panBy: the camera moves by spot − ground-at-target, wrapping longitude and holding latitude off the poles', () => {
  assert.deepEqual(panBy({ camera: { lon: -45, lat: 30 }, spot: { lon: -45, lat: 22 }, groundAtTarget: { lon: -45, lat: 26 } }), { lon: -45, lat: 26 });
  const wrapped = panBy({ camera: { lon: 178, lat: 0 }, spot: { lon: 179, lat: 0 }, groundAtTarget: { lon: -179, lat: 0 } });
  assert.ok(Math.abs(wrapped.lon - 176) < 1e-9, `across the antimeridian: ${wrapped.lon}`);
  assert.equal(panBy({ camera: { lon: 0, lat: 89 }, spot: { lon: 0, lat: 89 }, groundAtTarget: { lon: 0, lat: 80 } }).lat, 89.9);
});
