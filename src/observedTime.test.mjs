// src/observedTime.test.mjs — shared observed-time store, bridge and bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createObservedTime, attachObservedTime, describeObservedTime, isoHour, installObservedTimeUi, labelUnit, stepName, rowTimeText } from './observedTime.js';
import { DataLayerManager } from './data/manager.js';
import { installDrapeExclusivity } from './data/drapeExclusive.js';

const NOW = Date.parse('2026-09-11T15:37:12Z');
const HOUR = 3_600_000;
const DAY = 86_400_000;
const at = (iso) => Date.parse(iso);

function fakeTimers() {
  const timers = new Map(); let id = 0;
  return {
    setInterval: (fn, ms) => { timers.set(++id, { fn, ms }); return id; },
    clearInterval: (h) => timers.delete(h),
    tick() { for (const t of [...timers.values()]) t.fn(); },
    count: () => timers.size,
  };
}

test('store: no layer has declared data, so there is no domain and nothing to select', () => {
  const s = createObservedTime({ now: () => NOW });
  assert.equal(s.domain(), null);
  assert.equal(s.set('2026-09-11T10:00:00Z'), false, 'cannot scrub to an hour no layer can serve');
  assert.equal(s.get(), null);
  assert.equal(s.step(-1), false);
  s.play();
  assert.equal(s.isPlaying(), false, 'play on an empty domain does nothing');
});

test('store: the domain is the data, so it ends where the data ends — not at now', () => {
  // THE REGRESSION. This was domainDays:30 applied to now(), invented in the store and checked
  // against nothing, so the bar offered every hour up to the present whatever the layers held. The
  // birds archive is a fixed backfill that stopped advancing on 2026-09-10; on the old code the
  // right-hand 12 days of this slider addressed hours with no frame behind them.
  const s = createObservedTime({ now: () => NOW });
  s.setLayerExtent('birds', { startMs: at('2026-08-11T02:00:00Z'), endMs: at('2026-09-10T12:00:00Z') });
  const d = s.domain();
  assert.equal(new Date(d.start).toISOString(), '2026-08-11T02:00:00.000Z');
  assert.equal(new Date(d.end).toISOString(), '2026-09-10T12:00:00.000Z', 'ends at the last frame, not at now');
  assert.ok(d.end < NOW, 'and that is well before now');
  s.set('2026-09-11T10:00:00Z');
  assert.equal(s.get(), '2026-09-10T12:00:00Z', 'an hour past the data clamps to the last hour that has it');
  s.set('2026-07-01T00:00:00Z');
  assert.equal(s.get(), '2026-08-11T02:00:00Z', 'and before it clamps to the first');
});

test('store: rollingDays resolves against the clock, and extents union', () => {
  const s = createObservedTime({ now: () => NOW });
  s.setLayerExtent('oisst', { rollingDays: 10 });
  assert.equal(new Date(s.domain().start).toISOString(), '2026-09-01T15:00:00.000Z');
  assert.equal(new Date(s.domain().end).toISOString(), '2026-09-11T15:00:00.000Z', 'a rolling window ends now');
  // occurrences reaches back to May; the union has to take the wider start AND keep the later end.
  s.setLayerExtent('occurrences', { startMs: at('2026-05-24T00:00:00Z'), endMs: at('2026-09-01T00:00:00Z') });
  assert.equal(new Date(s.domain().start).toISOString(), '2026-05-24T00:00:00.000Z');
  assert.equal(new Date(s.domain().end).toISOString(), '2026-09-11T15:00:00.000Z');
  assert.equal(s.extents().size, 2);
  assert.equal(s.setLayerExtent('oisst', { rollingDays: 10 }), false, 're-declaring the same extent is not a change');
});

test('store: withdrawing the layer that carried the span pulls the instant back in', () => {
  const s = createObservedTime({ now: () => NOW });
  s.setLayerExtent('tracks', { startMs: at('2009-06-23T00:00:00Z'), endMs: at('2026-09-01T00:00:00Z') });
  s.setLayerExtent('birds', { startMs: at('2026-08-11T02:00:00Z'), endMs: at('2026-09-10T12:00:00Z') });
  s.set('2009-07-01T00:00:00Z');
  assert.equal(s.get(), '2009-07-01T00:00:00Z');
  s.setLayerExtent('tracks', null);
  assert.equal(s.get(), '2026-08-11T02:00:00Z', 'clamped into what is left, not left parked in 2009');
  s.setLayerExtent('birds', null);
  assert.equal(s.domain(), null);
  assert.equal(s.get(), null, 'the last extent going away returns the bar to live');
});

test('store: the step scales with the span, and an explicit stepMs still wins', () => {
  // tracks carries fixes from 2009. At a fixed hourly step that is ~150,000 notches on one slider.
  const s = createObservedTime({ now: () => NOW });
  s.setLayerExtent('birds', { startMs: at('2026-08-11T02:00:00Z'), endMs: at('2026-09-10T12:00:00Z') });
  assert.equal(s.domain().stepMs, HOUR, 'a month of hourly frames steps by the hour');
  s.setLayerExtent('occurrences', { startMs: at('2026-05-24T00:00:00Z'), endMs: at('2026-09-01T00:00:00Z') });
  assert.equal(s.domain().stepMs, DAY, 'a hundred days steps by the day');
  s.setLayerExtent('tracks', { startMs: at('2009-06-23T00:00:00Z'), endMs: at('2026-09-01T00:00:00Z') });
  assert.equal(s.domain().stepMs, 7 * DAY, 'seventeen years steps by the week');
  const pinned = createObservedTime({ now: () => NOW, stepMs: HOUR });
  pinned.setLayerExtent('tracks', { startMs: at('2009-06-23T00:00:00Z'), endMs: at('2026-09-01T00:00:00Z') });
  assert.equal(pinned.domain().stepMs, HOUR, 'an explicit step is not overridden');
});

test('store: set clamps to the hourly domain, null returns to live', () => {
  const s = createObservedTime({ now: () => NOW });
  s.setLayerExtent('oisst', { rollingDays: 2 });
  assert.equal(s.get(), null);
  assert.equal(isoHour(NOW), '2026-09-11T15:00:00Z');
  const seen = []; s.subscribe((v) => seen.push(v));
  assert.equal(s.set('2026-09-11T10:42:00Z'), true);
  assert.equal(s.get(), '2026-09-11T10:00:00Z');
  assert.equal(s.set('2026-09-11T10:05:00Z'), false, 'same hour is not a change');
  s.set('2000-01-01T00:00:00Z');
  assert.equal(s.get(), '2026-09-09T15:00:00Z', 'clamped to domain start');
  s.set('2099-01-01T00:00:00Z');
  assert.equal(s.get(), '2026-09-11T15:00:00Z', 'clamped to domain end');
  assert.equal(s.set('garbage'), false);
  s.set(null);
  assert.equal(s.get(), null);
  assert.deepEqual(seen, ['2026-09-11T10:00:00Z', '2026-09-09T15:00:00Z', '2026-09-11T15:00:00Z', null]);
});

test('store: play steps one step per tick from the domain start and stops at the end', () => {
  const t = fakeTimers();
  const s = createObservedTime({ now: () => NOW, ...t });
  s.setLayerExtent('oisst', { rollingDays: 1 });
  s.set('2026-09-11T13:00:00Z');
  s.play();
  assert.equal(s.isPlaying(), true);
  t.tick(); assert.equal(s.get(), '2026-09-11T14:00:00Z');
  t.tick(); assert.equal(s.get(), '2026-09-11T15:00:00Z');
  assert.equal(s.isPlaying(), false, 'paused at domain end');
  assert.equal(t.count(), 0);
  s.set(null); s.play(); assert.equal(s.get(), '2026-09-10T15:00:00Z', 'play from live starts at domain start');
  s.set(null); assert.equal(s.isPlaying(), false, 'returning to live pauses');
});

test('bridge: a layer is told whether play is running, with the step and the tick, so it can move between ticks', async () => {
  // spec 2026-10-01-tracks-glide-design.md: tracks glide between the ticks of play; a paused or scrubbed time is a still
  const t = fakeTimers();
  const s = createObservedTime({ now: () => NOW, ...t });
  const told = [];
  const tracks = { id: 'tracks', setObservedTime: (iso, motion) => { told.push([iso, motion]); }, getObservedExtent: () => ({ rollingDays: 1 }) };
  const dm = { isEnabled: () => true, subscribe: () => () => {} };
  const off = attachObservedTime(s, dm, [tracks]);
  await Promise.resolve(); await Promise.resolve();
  s.set('2026-09-11T10:00:00Z');
  await Promise.resolve();
  assert.deepEqual(told.at(-1), ['2026-09-11T10:00:00Z', { playing: false, stepMs: s.domain().stepMs, tickMs: null }], 'scrubbed: a still');
  s.play(750);
  await Promise.resolve();
  assert.deepEqual(told.at(-1), ['2026-09-11T10:00:00Z', { playing: true, stepMs: s.domain().stepMs, tickMs: 750 }], 'play: the same instant, now moving');
  t.tick();
  await Promise.resolve();
  assert.equal(told.at(-1)[0], '2026-09-11T11:00:00Z');
  assert.equal(told.at(-1)[1].playing, true, 'each tick says play is still running');
  s.pause();
  await Promise.resolve();
  assert.deepEqual(told.at(-1), ['2026-09-11T11:00:00Z', { playing: false, stepMs: s.domain().stepMs, tickMs: null }], 'paused: a still again');
  assert.deepEqual(s.playState(), { playing: false, stepMs: s.domain().stepMs, tickMs: null });
  off();
});

test('bridge: a render is requested once a layer has redrawn for the new time, not before (critic 5: Live dots under a past label)', async () => {
  const s = createObservedTime({ now: () => NOW });
  const pending = []; // fires' redraws, each resolved by the test
  const fires = { id: 'fires', setObservedTime: () => new Promise((res) => { pending.push(res); }), getObservedExtent: () => ({ rollingDays: 2 }) };
  const failing = { id: 'oisst', setObservedTime: () => Promise.reject(new Error('boom')), getObservedExtent: () => ({ rollingDays: 2 }) };
  const dm = { isEnabled: () => true, subscribe: () => () => {} };
  const asked = [];
  const off = attachObservedTime(s, dm, [fires, failing], { requestRender: (why) => asked.push(why) });
  await Promise.resolve(); await Promise.resolve();
  s.set('2026-09-11T10:00:00Z');
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.ok(pending.length > 0, 'fires was told the time');
  assert.ok(asked.includes('observed-time:oisst'), 'a layer whose redraw failed still gets a frame');
  assert.ok(!asked.includes('observed-time:fires'), 'no frame for fires before its redraw is done');
  pending.forEach((res) => res(true));
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(asked.filter((w) => w === 'observed-time:fires').length, pending.length, 'positive control: one frame per finished fires redraw');
  off();
});

test('bridge: only enabled sampling layers receive the time; a layer enabled later is caught up', async () => {
  const s = createObservedTime({ now: () => NOW });
  const calls = [];
  const mk = (id) => ({ id, setObservedTime: (iso) => { calls.push([id, iso]); }, getObservedExtent: () => ({ rollingDays: 2 }) });
  const birds = mk('birds'), sst = mk('oisst'), plain = { id: 'plain' };
  const enabled = new Set(['birds']);
  const listeners = new Set();
  const dm = { isEnabled: (id) => enabled.has(id), subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
  const off = attachObservedTime(s, dm, [birds, sst, plain]);
  await Promise.resolve(); await Promise.resolve();
  s.set('2026-09-11T10:00:00Z');
  await Promise.resolve();
  assert.deepEqual(calls.filter(([, iso]) => iso), [['birds', '2026-09-11T10:00:00Z']]);
  enabled.add('oisst');
  // The settled announcement the manager really sends. This read {type:'visibility-transition',
  // lifecycleState:'enabled'} until 2026-09-20 — an event the manager never emits — so the test passed
  // while the branch it covers was dead in the browser. The real-manager test below keeps it honest.
  for (const fn of listeners) fn({ type: 'visibility', layerId: 'oisst', enabled: true });
  assert.deepEqual(calls.at(-1), ['oisst', '2026-09-11T10:00:00Z']);
  off();
  assert.equal(s.domain(), null, 'detaching withdraws every extent it declared');
  assert.equal(describeObservedTime('2026-09-11T10:00:00Z'), '2026-09-11 10:00 UTC');
  assert.equal(describeObservedTime(null), 'Live');
});

test('bridge: a layer switched off while scrubbed and back on under LIVE is told LIVE; a never-scrubbed one is left alone', async () => {
  // Review 2026-09-22: night lights scrubbed to 2014, switched off, bar sent to LIVE (disabled layers
  // get no push), switched on again → drew 2012 tiles under a LIVE bar.
  const s = createObservedTime({ now: () => NOW });
  const calls = [];
  const mk = (id) => ({ id, setObservedTime: (iso) => { calls.push([id, iso]); }, getObservedExtent: () => ({ rollingDays: 2 }) });
  const nl = mk('gibs-nightlights'), lst = mk('gibs-lst');
  const enabled = new Set(['gibs-nightlights']);
  const listeners = new Set();
  const dm = { isEnabled: (id) => enabled.has(id), subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn); } };
  const off = attachObservedTime(s, dm, [nl, lst]);
  const settle = (id, on) => { if (on) enabled.add(id); else enabled.delete(id); for (const fn of listeners) fn({ type: 'visibility', layerId: id, enabled: on }); };
  await Promise.resolve(); await Promise.resolve();
  s.set('2026-09-11T10:00:00Z');
  await Promise.resolve();
  settle('gibs-nightlights', false);
  s.set(null);
  await Promise.resolve();
  assert.deepEqual(calls.at(-1), ['gibs-nightlights', '2026-09-11T10:00:00Z'], 'the switched-off layer missed LIVE');
  settle('gibs-nightlights', true);
  assert.deepEqual(calls.at(-1), ['gibs-nightlights', null], 're-enabled under LIVE is told LIVE');
  const n = calls.length;
  settle('gibs-lst', true);
  assert.equal(calls.length, n, 'a layer never told a past time gets no redundant push under LIVE');
  off();
});

// Minimal DOM stub shared by the bar tests below. `style` is a plain object, so a test reads back
// exactly what the code assigned — including `display`, which is what actually hides the bar.
function stubDoc() {
  const mkEl = (tag) => ({
    tag, children: [], style: {}, hidden: false, handlers: {}, _html: '', min: '0', max: '0', value: '0', textContent: '', attrs: {},
    setAttribute(k, v) { this.attrs[k] = String(v); },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(ev, fn) { this.handlers[ev] = fn; },
    set innerHTML(h) { this._html = h; this.children = [...h.matchAll(/class="([a-z-]+)"/g)].map((m) => Object.assign(mkEl('x'), { cls: m[1] })); },
    get innerHTML() { return this._html; },
    querySelector(sel) { return this.children.find((c) => c.cls === sel.slice(1)) || null; },
    querySelectorAll() { return this.children; },
  });
  const doc = { body: mkEl('body'), getElementById: () => null, createElement: (t) => mkEl(t) };
  return doc;
}

test('bar: hidden until a sampling layer is enabled, slider maps to the domain, LIVE resets', () => {
  const s = createObservedTime({ now: () => NOW });
  const enabled = new Set(); const listeners = new Set();
  const dm = { isEnabled: (id) => enabled.has(id), subscribe: (fn) => { listeners.add(fn); return () => {}; } };
  const doc = stubDoc();
  const root = installObservedTimeUi(s, dm, [{ id: 'birds', setObservedTime() {} }], doc);
  assert.equal(root.hidden, true);
  enabled.add('birds');
  s.setLayerExtent('birds', { rollingDays: 1 });
  for (const fn of listeners) fn({ type: 'visibility', layerId: 'birds', enabled: true });
  assert.equal(root.hidden, false);
  const range = root.querySelector('.ot-range'), label = root.querySelector('.ot-label');
  const liveBtn = root.querySelector('.ot-live');
  // live is said once, by the pressed button, not again by the label ("Live Live", critic 2026-12-05); the label names the newest
  // hour the bar reaches, so the present has a time on it (critic 2026-12-05: no timestamp at Live)
  const newest = s.domain().end;
  assert.equal(range.max, '24'); assert.equal(range.value, '24'); assert.equal(label.textContent, '2026-09-11 15:00 UTC');
  assert.equal(new Date(newest).toISOString(), '2026-09-11T15:00:00.000Z');
  assert.doesNotMatch(label.textContent, /Live/);
  assert.equal(liveBtn.attrs['aria-pressed'], 'true');
  range.value = '3'; range.handlers.input();
  assert.equal(s.get(), '2026-09-10T18:00:00Z');
  assert.equal(label.textContent, '2026-09-10 18:00 UTC');
  assert.equal(liveBtn.attrs['aria-pressed'], 'false');
  liveBtn.handlers.click();
  assert.equal(s.get(), null); assert.equal(range.value, '24');
  assert.equal(label.textContent, '2026-09-11 15:00 UTC'); assert.equal(liveBtn.attrs['aria-pressed'], 'true');
  // a one-day span steps an hour, and the buttons say so
  assert.equal(root.querySelector('.ot-back').title, 'Back one hour');
  assert.equal(root.querySelector('.ot-play').title, 'Play / pause (1 hour per second)');
  // forest loss, 2001-2025: the step is a week, and the buttons now say week, not hour (critic 2026-12-05)
  s.setLayerExtent('birds', { startMs: Date.UTC(2001, 0, 1), endMs: Date.UTC(2025, 11, 31, 23) });
  for (const fn of listeners) fn({ type: 'visibility', layerId: 'birds', enabled: true });
  assert.equal(root.querySelector('.ot-back').title, 'Back one week');
  assert.equal(root.querySelector('.ot-fwd').title, 'Forward one week');
  assert.equal(root.querySelector('.ot-play').title, 'Play / pause (1 week per second)');
  assert.equal(installObservedTimeUi(s, dm, [], { ...doc, getElementById: () => root }), null, 'installed once');
});

test('bar: an enabled layer with nothing to scrub over does not get a slider', () => {
  // A layer can be on while its extent is still in flight (birds fetches its manifest) or absent.
  // A bar over an empty range is a control that lies about being usable, so it stays away.
  const s = createObservedTime({ now: () => NOW });
  const enabled = new Set(['birds']); const listeners = new Set();
  const dm = { isEnabled: (id) => enabled.has(id), subscribe: (fn) => { listeners.add(fn); return () => {}; } };
  const root = installObservedTimeUi(s, dm, [{ id: 'birds', setObservedTime() {} }], stubDoc());
  assert.equal(root.style.display, 'none', 'enabled but no declared data: no bar');
  assert.equal(root.querySelector('.ot-range').max, '0');
  s.setLayerExtent('birds', { startMs: at('2026-08-11T02:00:00Z'), endMs: at('2026-09-10T12:00:00Z') });
  for (const fn of listeners) fn({ type: 'visibility', layerId: 'birds', enabled: true });
  assert.equal(root.style.display, 'flex', 'the extent arriving is what brings the bar in');
  assert.equal(root.querySelector('.ot-range').max, '730', '30 days 10 hours of hourly frames');
});

/** A layer module the real DataLayerManager can drive, recording the observed times it is handed. */
function samplingLayer(id, extent = { rollingDays: 1 }) {
  const seen = [];
  return {
    seen,
    module: {
      id,
      async init() {},
      async enable() {},
      async disable() {},
      async update() {},
      updateInterval: -1,
      setObservedTime(iso) { seen.push(iso); },
      getObservedExtent() { return extent; },
    },
  };
}

test('bridge: a layer enabled through the REAL manager while scrubbed is handed the observed time', async () => {
  // The fixture this replaces synthesised {type:'visibility-transition', lifecycleState:'enabled'} —
  // an event DataLayerManager never sends. _setLifecycleTransition has one call site and passes only
  // 'enabling'/'disabling'; the settle that sets 'enabled' notifies nobody. Settled visibility is
  // announced as {type:'visibility', enabled}. Driving the real manager is what catches that.
  const s = createObservedTime({ now: () => NOW });
  const mgr = new DataLayerManager({}, { hasBackend: false });
  const birds = samplingLayer('birds', { rollingDays: 2 });
  mgr.register(birds.module);
  const off = attachObservedTime(s, mgr, [birds.module]);
  s.setLayerExtent('probe', { rollingDays: 2 }); // a domain exists so an instant can be selected
  s.set('2026-09-11T10:00:00Z');
  await Promise.resolve();
  assert.deepEqual(birds.seen, [], 'a disabled layer is not sampled');
  await mgr.setEnabled('birds', true);
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(birds.seen.includes('2026-09-11T10:00:00Z'),
    'enabling while scrubbed must hand the layer the observed time, not leave it live');
  off();
});

test('bridge: the REAL manager enabling a layer is what puts its extent on the bar', async () => {
  const s = createObservedTime({ now: () => NOW });
  const mgr = new DataLayerManager({}, { hasBackend: false });
  const birds = samplingLayer('birds', { startMs: at('2026-08-11T02:00:00Z'), endMs: at('2026-09-10T12:00:00Z') });
  mgr.register(birds.module);
  const off = attachObservedTime(s, mgr, [birds.module]);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.domain(), null, 'a registered but disabled layer contributes no span');
  await mgr.setEnabled('birds', true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(new Date(s.domain().end).toISOString(), '2026-09-10T12:00:00.000Z', 'its real archive end');
  await mgr.setEnabled('birds', false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(s.domain(), null, 'and it is withdrawn when the layer goes off');
  off();
});

test('bar: shows and hides by display, driven by the REAL manager', async () => {
  // `hidden` alone cannot hide this bar: installObservedTimeUi sets inline display:flex, which outranks
  // the UA's [hidden]{display:none}. The assertion is therefore on display, which is what a user sees.
  const s = createObservedTime({ now: () => NOW });
  const mgr = new DataLayerManager({}, { hasBackend: false });
  const birds = samplingLayer('birds');
  mgr.register(birds.module);
  attachObservedTime(s, mgr, [birds.module]);
  const root = installObservedTimeUi(s, mgr, [birds.module], stubDoc());
  assert.equal(root.style.display, 'none', 'no sampling layer enabled: the bar is not displayed');
  await mgr.setEnabled('birds', true);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(root.style.display, 'flex', 'the bar appears once a sampling layer is on');
  await mgr.setEnabled('birds', false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(root.style.display, 'none', 'and goes away again');
});

const settled = async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); };

test('bridge: swapping one dated drape for another keeps the selected time instead of snapping to live', async () => {
  // Exclusivity switches the old drape off in answer to the new one's request; its span is withdrawn
  // before the new drape's span is declared, and re-clamping into that empty gap made the bar LIVE.
  const s = createObservedTime({ now: () => NOW });
  const mgr = new DataLayerManager({}, { hasBackend: false });
  const nhm = samplingLayer('bii', { startMs: at('2000-01-01T00:00:00Z'), endMs: at('2020-12-31T23:00:00Z') });
  const io = samplingLayer('bii100', { startMs: at('2017-01-01T00:00:00Z'), endMs: at('2025-12-31T23:00:00Z') });
  mgr.register(nhm.module);
  mgr.register(io.module);
  installDrapeExclusivity(mgr, ['bii', 'bii100']);
  const off = attachObservedTime(s, mgr, [nhm.module, io.module]);
  await mgr.setEnabled('bii', true);
  await settled();
  s.set('2018-06-01T00:00:00Z');
  await mgr.setEnabled('bii100', true);
  await settled();
  assert.equal(mgr.isEnabled('bii'), false, 'exclusivity switched the old drape off');
  assert.equal(s.get(), '2018-06-01T00:00:00Z', 'the bar keeps 2018, which the incoming drape covers');
  assert.equal(io.seen.at(-1), '2018-06-01T00:00:00Z', 'and the incoming drape is told 2018, not live');
  assert.ok(!io.seen.includes(null), 'it was never told live on the way');

  // into a drape that does not cover the instant: clamped once, into the incoming span
  s.set('2024-03-01T00:00:00Z');
  await mgr.setEnabled('bii', true);
  await settled();
  assert.equal(s.get(), '2020-12-31T23:00:00Z', 'clamped to the end of the incoming span, not to live');

  // positive control: switching the last dated drape off still returns the bar to live
  await mgr.setEnabled('bii', false);
  await settled();
  assert.equal(s.get(), null);
  off();
});

test('bridge: an enable that fails releases the hold, so the bar re-clamps as before', async () => {
  const s = createObservedTime({ now: () => NOW });
  const mgr = new DataLayerManager({}, { hasBackend: false });
  const nhm = samplingLayer('bii', { startMs: at('2000-01-01T00:00:00Z'), endMs: at('2020-12-31T23:00:00Z') });
  const broken = samplingLayer('bii100', { startMs: at('2017-01-01T00:00:00Z'), endMs: at('2025-12-31T23:00:00Z') });
  broken.module.enable = async () => { throw new Error('enable failed'); };
  mgr.register(nhm.module);
  mgr.register(broken.module);
  installDrapeExclusivity(mgr, ['bii', 'bii100']);
  const off = attachObservedTime(s, mgr, [nhm.module, broken.module]);
  await mgr.setEnabled('bii', true);
  await settled();
  s.set('2018-06-01T00:00:00Z');
  const { warn, error } = console;
  console.warn = () => {};
  console.error = () => {};
  try {
    await mgr.setEnabled('bii100', true).catch(() => false);
    await settled();
  } finally {
    console.warn = warn;
    console.error = error;
  }
  assert.equal(mgr.isEnabled('bii100'), false, 'the broken drape did not come on');
  assert.equal(mgr.isEnabled('bii'), false, 'and the old one was switched off for it');
  assert.equal(s.get(), null, 'nothing dated is left on, so the bar is live: the hold did not outlive the failed request');
  await mgr.setEnabled('bii', true);
  await settled();
  s.set('2005-01-01T00:00:00Z');
  await mgr.setEnabled('bii', false);
  await settled();
  assert.equal(s.get(), null, 'and later withdrawals still re-clamp');
  off();
});

test('stepName names the step the bar takes', () => {
  assert.equal(stepName(3_600_000), 'hour');
  assert.equal(stepName(86_400_000), 'day');
  assert.equal(stepName(7 * 86_400_000), 'week');
});

// critic 2026-12-05: with forest loss alone the bar read "2005-10-03 00:00 UTC" for a yearly product. The label is as fine
// as the finest layer on: yearly alone names the year; an hourly layer beside it brings the hour back.
test('bar: the label names a year when only yearly layers are on, and the hour when an hourly one joins', () => {
  assert.equal(describeObservedTime('2005-10-03T00:00:00Z', 'year'), '2005');
  assert.equal(describeObservedTime('2005-10-03T00:00:00Z', 'day'), '2005-10-03');
  assert.equal(describeObservedTime('2005-10-03T00:00:00Z'), '2005-10-03 00:00 UTC');
  const on = new Set(['hansen-loss']);
  const loss = { id: 'hansen-loss', timeUnit: 'year', setObservedTime() {} };
  const birds = { id: 'birds', setObservedTime() {} };
  const evi = { id: 'gibs-evi', timeUnit: () => 'day', setObservedTime() {} };
  assert.equal(labelUnit([loss, birds, evi], (id) => on.has(id)), 'year');
  on.add('gibs-evi');
  assert.equal(labelUnit([loss, birds, evi], (id) => on.has(id)), 'day');
  on.add('birds');
  assert.equal(labelUnit([loss, birds, evi], (id) => on.has(id)), 'hour');
  assert.equal(labelUnit([loss], () => false), 'hour', 'nothing on');
  // through the bar itself
  const s = createObservedTime({ now: () => NOW });
  const enabled = new Set(['hansen-loss']); const listeners = new Set();
  const dm = { isEnabled: (id) => enabled.has(id), subscribe: (fn) => { listeners.add(fn); return () => {}; } };
  const root = installObservedTimeUi(s, dm, [loss, birds], stubDoc());
  s.setLayerExtent('hansen-loss', { startMs: Date.UTC(2001, 0, 1), endMs: Date.UTC(2025, 11, 31, 23) });
  s.set(Date.UTC(2005, 9, 3));
  assert.equal(root.querySelector('.ot-label').textContent, '2005');
  enabled.add('birds');
  for (const fn of listeners) fn({ type: 'visibility', layerId: 'birds', enabled: true });
  assert.equal(root.querySelector('.ot-label').textContent, '2005-10-03 00:00 UTC');
});

// review #218: the bar spans the union of the layers on, so its instant can lie outside one layer's own data. Forest loss ends
// 2025; with a layer that runs to 2026 on, the bar reached 2026 and the forest-loss row said "showing 2026". A row names the
// time the bar shows only inside that layer's span, and otherwise the edge it stops at.
test('a row names the bar\'s time inside its layer\'s span, and the edge it stops at outside it', () => {
  const s = createObservedTime({ now: () => NOW });
  s.setLayerExtent('loss', { startMs: Date.UTC(2001, 0, 1), endMs: Date.UTC(2025, 11, 31, 23) });
  s.setLayerExtent('fires', { rollingDays: 7 });
  assert.deepEqual(s.layerSpan('loss'), { start: Date.UTC(2001, 0, 1), end: Date.UTC(2025, 11, 31, 23) });
  assert.deepEqual(s.layerSpan('fires'), { start: Date.parse('2026-09-04T15:00:00Z'), end: Date.parse('2026-09-11T15:00:00Z') });
  assert.equal(s.layerSpan('birds'), null, 'a layer that declared nothing has no span');
  // review #218 nit: an inverted span is dropped from the bar's domain, so a row must not read an edge off it either
  s.setLayerExtent('inverted', { startMs: Date.UTC(2025, 0, 1), endMs: Date.UTC(2001, 0, 1) });
  assert.equal(s.layerSpan('inverted'), null);
  const loss = s.layerSpan('loss');
  assert.equal(rowTimeText(Date.UTC(2005, 5, 1), loss, 'year'), 'showing 2005', 'positive control: inside the span');
  assert.equal(rowTimeText(Date.UTC(2026, 3, 1), loss, 'year'), 'newest is 2025');
  assert.equal(rowTimeText(Date.UTC(1999, 3, 1), loss, 'year'), 'none before 2001');
  assert.equal(rowTimeText(Date.UTC(2026, 3, 1), null, 'day'), 'showing 2026-04-01', 'no span: the bar\'s time');
  assert.equal(rowTimeText(null, loss, 'year'), null, 'live: no label, the row keeps its age');
});
