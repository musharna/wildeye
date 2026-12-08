// A share link carries the time bar's instant (ot=) when it is off Live, and a recipient's bar lands on it (critic 5: a view of
// fires 6 h ago opened at Live). The browser run is scripts/qa-share-time.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ShareLinkManager, decodeObservedTimeParam } from './sharelink.js';
import { createObservedTime, restoreSharedInstant } from './observedTime.js';

// verbatim from sharelink.celestial.test.mjs
function makeManager(hash = '') {
  globalThis.window = { location: { hash, href: `http://localhost/${hash}` } };
  globalThis.history = {
    replaceState(_state, _title, nextHash) {
      window.location.hash = nextHash;
    },
  };
  const viewer = {
    camera: {
      changed: { addEventListener() {} },
      positionCartographic: { latitude: 0, longitude: 0, height: 1000 },
      heading: 0,
      pitch: -Math.PI / 2,
      roll: 0,
    },
  };
  return new ShareLinkManager(viewer);
}

const PAST = Date.parse('2026-12-08T06:00:00Z');
const HOUR = 3_600_000;

test('a link made off Live names the instant and a recipient parses it back; a link made at Live names none', () => {
  const sender = makeManager();
  let instant = null;
  sender.setObservedTimeProvider(() => instant);
  const live = sender._buildHashParams();
  assert.equal(live.has('ot'), false, 'Live writes no instant');
  assert.equal(makeManager(`#${live}`).parseInitialHash().observedTimeMs ?? null, null, 'a Live link opens at Live');

  instant = PAST;
  const past = sender._buildHashParams();
  assert.equal(past.get('ot'), '2026-12-08T06:00:00Z');
  assert.equal(makeManager(`#${past}`).parseInitialHash().observedTimeMs, PAST, 'the past instant round-trips');
  assert.equal(past.has('at'), false, 'the live address carries no copy time');

  instant = null;
  assert.equal(sender._buildHashParams().has('ot'), false, 'back to Live drops the instant');
});

test('the copied link carries the instant beside its copy time', async () => {
  const m = makeManager();
  m.setObservedTimeProvider(() => PAST);
  let copied = null;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (t) => { copied = t; } } } });
  assert.equal(await m.copyLink({ nowMs: PAST + 7 * HOUR }), true);
  const params = new URLSearchParams(new URL(copied).hash.slice(1));
  assert.equal(params.get('ot'), '2026-12-08T06:00:00Z');
  assert.equal(params.get('at'), String((PAST + 7 * HOUR) / 1000), 'at is still the copy time, not the instant');
});

test('a malformed ot is ignored (Live) and the rest of the link still restores', () => {
  for (const bad of ['abc', '1765173600', '2026-12-08', '2026-12-08T06:30:00Z', '2026-13-45T06:00:00Z', '2026-12-08T06:00:00Z%20x', '']) {
    const parsed = makeManager(`#v=2&lat=10&lon=20&map=osm&ot=${bad}`).parseInitialHash();
    assert.equal(parsed.observedTimeMs ?? null, null, `ot=${bad} is ignored`);
    assert.equal(parsed.lat, 10, `ot=${bad}: the camera still restores`);
    assert.equal(parsed.mapStack, 'osm', `ot=${bad}: the basemap still restores`);
  }
  // positive control: the same link with a well-formed instant decodes it
  assert.equal(makeManager('#v=2&lat=10&lon=20&map=osm&ot=2026-12-08T06:00:00Z').parseInitialHash().observedTimeMs, PAST);
  assert.equal(decodeObservedTimeParam(new URLSearchParams('ot=2026-12-08T06:00:00Z')), PAST);
});

const fakeTimer = () => {
  let fn = null;
  return { setTimeout: (f) => { fn = f; return 1; }, clearTimeout: () => { fn = null; }, fire: () => fn?.() };
};
const flush = () => new Promise((r) => setTimeout(r, 0));

test('restoreSharedInstant: the instant waits for the restored layer to declare its span, where an early set snaps to Live', async () => {
  const now = () => PAST + 48 * HOUR;
  // the old way: set as the restore settles, before fires' extent has landed — the clamp has no domain and the bar stays Live
  const early = createObservedTime({ now });
  early.set(PAST);
  assert.equal(early.get(), null, 'control: a set before any span lands is lost');

  const s = createObservedTime({ now });
  const t = fakeTimer();
  let settled = null;
  const p = restoreSharedInstant(s, PAST, { layerIds: ['fires', 'birds'], isEnabled: (id) => id === 'fires', ...t })
    .then((r) => { settled = r; return r; });
  await flush();
  assert.equal(settled, null, 'still waiting: fires is on and has no span');
  assert.equal(s.get(), null);
  s.setLayerExtent('fires', { startMs: PAST - 72 * HOUR, endMs: PAST + 40 * HOUR });
  const r = await p;
  assert.deepEqual(r, { status: 'applied', iso: '2026-12-08T06:00:00Z' });
  assert.equal(s.get(), '2026-12-08T06:00:00Z');
});

test('restoreSharedInstant: a bar the user moved first is left alone; outside the spans clamps; no span stays Live', async () => {
  const now = () => PAST + 48 * HOUR;
  const span = { startMs: PAST - 72 * HOUR, endMs: PAST + 40 * HOUR };

  const moved = createObservedTime({ now });
  const p = restoreSharedInstant(moved, PAST, { layerIds: ['fires', 'birds'], isEnabled: () => true, ...fakeTimer() });
  moved.setLayerExtent('fires', span);
  moved.set(PAST - 10 * HOUR); // the user scrubs while birds' manifest is still on its way
  assert.equal((await p).status, 'superseded');
  assert.equal(moved.getMs(), PAST - 10 * HOUR, 'the user keeps their instant');

  const old = createObservedTime({ now });
  old.setLayerExtent('fires', span);
  const c = await restoreSharedInstant(old, PAST - 30 * 24 * HOUR, { layerIds: ['fires'], isEnabled: () => true, ...fakeTimer() });
  assert.deepEqual(c, { status: 'clamped', iso: new Date(span.startMs).toISOString().replace('.000', '') });

  const none = createObservedTime({ now });
  const t = fakeTimer();
  const warn = console.warn;
  const warned = [];
  console.warn = (m) => warned.push(String(m));
  try {
    const q = restoreSharedInstant(none, PAST, { layerIds: ['fires'], isEnabled: () => true, ...t });
    t.fire(); // fires never declared a span
    assert.deepEqual(await q, { status: 'no-span', iso: null });
  } finally {
    console.warn = warn;
  }
  assert.match(warned.join('\n'), /before fires declared a span/, 'the timeout says which layer it gave up on');
});

// StyleManager cannot be built under node (sharelink.compare.test.mjs pins its cmp the same way); qa-share-time drives the wiring.
test('StyleManager keeps the link\'s instant and main.js hands it to restoreSharedInstant after the share restore', () => {
  const ui = fs.readFileSync(new URL('./ui.js', import.meta.url), 'utf8');
  assert.match(ui, /this\._initialObservedTimeMs = this\._initialShareState\?\.observedTimeMs \?\? null;/);
  const main = fs.readFileSync(new URL('./main.js', import.meta.url), 'utf8');
  assert.match(main, /setObservedTimeProvider\(\(\) => observedTime\.getMs\(\) \?\? sharedInstant\)/);
  assert.match(main, /initialRestorePromise\s*\.then\(\(\) => restoreSharedInstant\(observedTime, sharedInstant,/);
});
