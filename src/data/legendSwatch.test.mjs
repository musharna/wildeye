import test from 'node:test';
import assert from 'node:assert/strict';
import { LEGEND_PAPER, MIN_SWATCH_CONTRAST, contrastOver, parseCssColor, swatchNeedsEdge } from './legendSwatch.js';

// critic 2026-12-08: Esri land cover's "Snow or ice" dot was invisible on the Layers panel. The forms the layers' legends use parse to the
// same color, light fills need the edge and fills that show do not (positive control), and the edge's own ring clears the bar.
test('parseCssColor reads the legend color forms the layers use', () => {
  assert.deepEqual(parseCssColor('#fde047'), [253, 224, 71, 1]);
  assert.deepEqual(parseCssColor('#FFF'), [255, 255, 255, 1]);
  assert.deepEqual(parseCssColor('#00000080'), [0, 0, 0, 128 / 255]);
  assert.deepEqual(parseCssColor('rgb(242, 242, 242)'), [242, 242, 242, 1]);
  assert.deepEqual(parseCssColor('rgba(29,58,79,0.5)'), [29, 58, 79, 0.5]);
  assert.deepEqual(parseCssColor('rgb(242 242 242 / 50%)'), [242, 242, 242, 0.5]);
  assert.deepEqual(parseCssColor('repeating-linear-gradient(90deg, #d1d5db 0 4px, transparent 4px 7px)'), [209, 213, 219, 1], "hotspots' dashed swatch: its color");
  assert.equal(parseCssColor('white'), null);
  assert.equal(parseCssColor('#12345'), null);
});

test('swatchNeedsEdge: a light fill gets the edge, a fill that shows does not, an unread color gets it and is logged', (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  // Esri "Snow or ice" (the drawn palette's near-white), the fires' "< 10 MW" yellow, hotspots' dashed gray
  for (const light of ['rgb(242, 242, 242)', '#fde047', 'repeating-linear-gradient(90deg, #d1d5db 0 4px, transparent 4px 7px)']) {
    assert.equal(swatchNeedsEdge(light), true, light);
  }
  for (const shows of ['#6b7280', '#dc2626', '#1e88e5', '#9ca3af']) assert.equal(swatchNeedsEdge(shows), false, shows);
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(swatchNeedsEdge('white'), true);
  assert.equal(errors.mock.callCount(), 1, 'an unread color is said, not hidden');
  // the bar is the bound: just under it gets the edge, at it does not
  const at = (c) => contrastOver(parseCssColor(c), LEGEND_PAPER);
  assert.ok(at('#d1d5db') < MIN_SWATCH_CONTRAST && at('#9ca3af') >= MIN_SWATCH_CONTRAST);
  // the edge style.css draws (rgba(29, 58, 79, 0.5)) clears the bar on the panel; the old 0.12 hairline did not
  assert.ok(contrastOver([29, 58, 79, 0.5], LEGEND_PAPER) >= MIN_SWATCH_CONTRAST);
  assert.ok(contrastOver([29, 58, 79, 0.12], LEGEND_PAPER) < MIN_SWATCH_CONTRAST);
});
