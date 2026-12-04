import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { shouldReread, judgeReadout, judgeTiles, UPSTREAM_TILE_SHARE } from '../scripts/gibsUpstream.mjs';
import { createTilePixelReader } from './data/gibsReadout.js';
import { decodePng } from './data/pngDecode.js';
import { CORRUPT_TILE } from './data/gibsLayer.js'; // pinned through a real readout: gibsLayer.readout.test.mjs

// #174/#185: NASA GIBS answers the same tile inconsistently, and qa-gibs failed the weekly sweep on it. The errors are
// made by the site's own code, so a reworded message fails here instead of silently turning the re-read off.

const errorOf = async (fn) => { try { await fn(); } catch (e) { return e.message; } assert.fail('no error'); };
const http500 = await errorOf(() =>
  createTilePixelReader({ fetchImpl: async () => ({ ok: false, status: 500 }), wait: async () => {} })('u', 0, 0));
const chunk = (type, data) => {
  const b = Buffer.alloc(12 + data.length);
  b.writeUInt32BE(data.length, 0); b.write(type, 4, 'latin1'); data.copy(b, 8);
  return b; // the decoder does not check CRCs; zeros stand in
};
const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]); // 1x1, 8-bit, colour type 2 (RGB)
const rgbWithTrns = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
  chunk('tRNS', Buffer.alloc(6)), chunk('IDAT', deflateSync(Buffer.from([0, 1, 2, 3]))), chunk('IEND', Buffer.alloc(0))]);
const unreadable = await errorOf(() => decodePng(rgbWithTrns));

const row = (status, extra = {}) => ({ status, text: null, date: '2001–2006', ...extra });
const nodata = { lat: 0, lon: -30, status: 'nodata' };
const err = (error) => row('error', { error });

test('every readout error is re-read but "not loaded", which no answer from GIBS can cause; a value is not', () => {
  assert.equal(http500, 'GIBS tile HTTP 500');
  assert.match(unreadable, /colour type 2 with a tRNS/);
  for (const e of [http500, unreadable, 'GIBS tile HTTP 404', 'truncated PNG: no IEND', 'unknown colour 12,34,56',
    'Failed to fetch', // Chrome's word for GIBS's CORS-less 500 (seen in a real browser 2026-12-04, request interception)
    CORRUPT_TILE]) // OPERA's class tile judged corrupt by the readout's own discard check (review of #187)
    assert.equal(shouldReread(err(e)), true, e);
  assert.equal(shouldReread(err('gibs-anthromes not loaded')), false);
  assert.equal(shouldReread(row('nodata')), false);
  assert.equal(shouldReread(row('value', { text: '81' })), false);
});

test('a readout passes when a later read is right, or when every read was a GIBS 5xx; a wrong value never does', () => {
  assert.deepEqual(judgeReadout(nodata, [row('nodata')]), { ok: true, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [err(http500), err(http500), row('nodata')]), { ok: true, upstream: true });
  assert.deepEqual(judgeReadout(nodata, [err(http500), err(http500), err(http500), err(http500)]), { ok: true, upstream: true });
  // a decode error that every read meets is a format the site cannot read: the site's to fix
  assert.deepEqual(judgeReadout(nodata, [err(unreadable), err(http500), err(unreadable), err(unreadable)]), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [row('value', { text: '81' })]), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [err(http500), row('value', { text: '81' })]), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [err('GIBS tile HTTP 404')]), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [err('Failed to fetch'), row('nodata')]), { ok: true, upstream: false });
  assert.deepEqual(judgeReadout(nodata, Array(4).fill(err('Failed to fetch'))), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [err(CORRUPT_TILE), err(CORRUPT_TILE), row('nodata')]), { ok: true, upstream: false });
  assert.deepEqual(judgeReadout(nodata, Array(4).fill(err(CORRUPT_TILE))), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(nodata, []), { ok: false, upstream: false });
  // a pass after a failure NASA did not name is not NASA's: the site's own flake looks the same (review #187)
  assert.deepEqual(judgeReadout(nodata, [err(http500), err(unreadable), row('nodata')]), { ok: true, upstream: false });
  assert.deepEqual(judgeReadout(nodata, [err('Failed to fetch dynamically imported module: gibsLayer.js'), row('nodata')]), { ok: true, upstream: false });
  const forest = { lat: -5, lon: -65, status: 'class', text: 'Remote forest', date: '2001–2006' };
  assert.deepEqual(judgeReadout(forest, [row('class', { text: 'Remote forest' })]), { ok: true, upstream: false });
  assert.deepEqual(judgeReadout(forest, [row('class', { text: 'Residential rainfed mosaic' })]), { ok: false, upstream: false });
  assert.deepEqual(judgeReadout(forest, [row('class', { text: 'Remote forest', date: '2019' })]), { ok: false, upstream: false });
});

test('tiles: a few 5xx are NASA’s; any other status, more than the share, or no tiles fail', () => {
  const tiles = (n, bad = []) => new Map([...Array.from({ length: n }, (_, i) => [`t${i}`, 200]), ...bad.map((s, i) => [`b${i}`, s])]);
  assert.equal(judgeTiles(tiles(48)).ok, true);
  const one = judgeTiles(tiles(47, [500])); // the 12-01 sweep: 1 of 48 anthromes tiles still 500 after the retries
  assert.equal(one.ok, true);
  assert.deepEqual(one.upstream, [['b0', 500]]);
  assert.equal(judgeTiles(tiles(47, [404])).ok, false);
  assert.equal(judgeTiles(tiles(47, [500, 404])).ok, false);
  const n = 40, share = Math.floor(UPSTREAM_TILE_SHARE * n);
  assert.equal(judgeTiles(tiles(n - share, Array(share).fill(503))).ok, true);
  assert.equal(judgeTiles(tiles(n - share - 1, Array(share + 1).fill(503))).ok, false);
  assert.equal(judgeTiles(new Map()).ok, false);
});
