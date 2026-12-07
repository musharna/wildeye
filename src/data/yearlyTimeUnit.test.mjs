// src/data/yearlyTimeUnit.test.mjs — the yearly time-bar layers say so, so the bar names a year (observedTime.js labelUnit;
// critic 2026-12-05: forest loss read "2005-10-03 00:00 UTC").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHansenLossLayer } from './hansenLoss.js';
import { createMalariaLayer } from './malaria.js';
import { createEsriLulcLayer } from './esriLulc.js';
import { oisstLayer } from './rasterDrape.js';

test('forest loss, malaria and Esri land cover declare timeUnit "year"; a daily drape declares none', () => {
  for (const make of [createHansenLossLayer, createMalariaLayer, createEsriLulcLayer]) {
    const layer = make();
    assert.equal(layer.timeUnit, 'year', layer.id);
    assert.equal(typeof layer.setObservedTime, 'function', `${layer.id} is on the time bar`);
  }
  assert.equal(oisstLayer.timeUnit, undefined, 'sea surface temperature keeps the default hour');
});
