import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stackAboveChrome } from './bottomStack.js';

// The time bar sat at a constant bottom:28px under the command dock (bottom:2vh, ~62px tall), so at
// every viewport a click on the slider's middle hit the dock (live qa-observed-time slider-clickable,
// 2026-09-23). Bottom-centre is one stack above the bottom chrome: dock + credits → time bar → compare.

const el = (top, height, extra = {}) => ({
  style: {},
  children: [],
  querySelectorAll: () => [],
  getBoundingClientRect: () => ({ top, height }),
  ...extra,
});

const env = (innerHeight = 900, innerWidth = 1440) => {
  const ros = [];
  const mos = [];
  let resize = null;
  const win = {
    innerHeight,
    innerWidth,
    addEventListener: (ev, fn) => { if (ev === 'resize') resize = fn; },
    removeEventListener: (ev, fn) => { if (ev === 'resize' && resize === fn) resize = null; },
    ResizeObserver: class {
      constructor(cb) { this.cb = cb; this.seen = []; this.off = false; ros.push(this); }
      observe(t) { this.seen.push(t); }
      disconnect() { this.off = true; }
    },
    MutationObserver: class {
      constructor(cb) { this.cb = cb; this.seen = []; this.off = false; mos.push(this); }
      observe(t, opts) { this.seen.push([t, opts]); }
      disconnect() { this.off = true; }
    },
  };
  return { doc: { defaultView: win }, ros, mos, resize: () => resize?.(), hasResize: () => !!resize };
};

test('the time bar sits above the dock\'s highest edge (a child pokes out), and compare above the time bar', () => {
  const { doc } = env();
  const dock = el(820, 62, { children: [el(804, 86)] }); // the voice widget reaches above the dock's box
  const bar = el(0, 43);
  const toggle = el(0, 26);
  stackAboveChrome({ doc, below: () => [dock], items: () => [bar, toggle] });
  assert.equal(bar.style.bottom, '104px'); // 900 - 804 + 8
  assert.equal(toggle.style.bottom, '155px'); // 104 + 43 + 8
});

test('an open pinned tray raises the stack: the anchor\'s trays count as part of it', () => {
  const { doc } = env();
  const tray = el(600, 200);
  const dock = el(820, 62, { querySelectorAll: (sel) => (sel.includes('dock-popover-content') ? [tray] : []) });
  const bar = el(0, 43);
  stackAboveChrome({ doc, below: () => [dock], items: () => [bar] });
  assert.equal(bar.style.bottom, '308px'); // 900 - 600 + 8
});

test('a hidden item keeps a place but gives up its height; one slot can hold alternates (pill | panel)', () => {
  const { doc } = env();
  const dock = el(820, 62);
  const bar = el(0, 0); // time bar hidden: no layer to scrub
  const toggle = el(0, 0); // pill hidden while the panel shows
  const panel = el(0, 30);
  const above = el(0, 10);
  stackAboveChrome({ doc, below: () => [dock], items: () => [bar, [toggle, panel], above] });
  assert.equal(bar.style.bottom, '88px'); // 900 - 820 + 8
  assert.equal(toggle.style.bottom, '88px');
  assert.equal(panel.style.bottom, '88px');
  assert.equal(above.style.bottom, '126px'); // 88 + 30 + 8
});

test('with no dock on screen the stack starts at the floor, never below it', () => {
  const { doc } = env();
  const bar = el(0, 43);
  stackAboveChrome({ doc, below: () => [null], items: () => [bar] });
  assert.equal(bar.style.bottom, '28px');
  const hiddenDock = el(0, 0);
  const bar2 = el(0, 43);
  stackAboveChrome({ doc, below: () => [hiddenDock], items: () => [bar2] });
  assert.equal(bar2.style.bottom, '28px');
  const lowDock = el(895, 5); // a dock hugging the bottom edge cannot pull the bar under 28px
  const bar3 = el(0, 43);
  stackAboveChrome({ doc, below: () => [lowDock], items: () => [bar3] });
  assert.equal(bar3.style.bottom, '28px');
});

test('it re-places on resize, on any watched box resizing, and on the dock\'s class/children changing — no polling', () => {
  const { doc, ros, mos, resize } = env();
  const tray = el(0, 0);
  const dock = el(820, 62, { querySelectorAll: (sel) => (sel.includes('dock-popover-content') ? [tray] : []) });
  const bar = el(0, 43);
  const toggle = el(0, 26);
  stackAboveChrome({ doc, below: () => [dock], items: () => [bar, toggle] });
  assert.equal(ros.length, 1);
  for (const t of [dock, tray, bar, toggle]) assert.ok(ros[0].seen.includes(t), 'every box whose size moves the stack is watched');
  assert.equal(mos.length, 1);
  assert.equal(mos[0].seen[0][0], dock);
  assert.ok(mos[0].seen[0][1].attributes && mos[0].seen[0][1].childList && mos[0].seen[0][1].subtree);

  tray.getBoundingClientRect = () => ({ top: 700, height: 120 }); // user pins a tray
  ros[0].cb();
  assert.equal(bar.style.bottom, '208px');
  tray.getBoundingClientRect = () => ({ top: 0, height: 0 });
  mos[0].cb();
  assert.equal(bar.style.bottom, '88px');
  doc.defaultView.innerHeight = 1000;
  resize();
  assert.equal(bar.style.bottom, '188px'); // 1000 - 820 + 8
  bar.getBoundingClientRect = () => ({ top: 0, height: 60 }); // the bar wraps taller
  ros[0].cb();
  assert.equal(toggle.style.bottom, '256px'); // 188 + 60 + 8
});

test('destroy stops every trigger', () => {
  const { doc, ros, mos, hasResize } = env();
  const s = stackAboveChrome({ doc, below: () => [el(820, 62)], items: () => [el(0, 43)] });
  s.destroy();
  assert.ok(ros[0].off && mos[0].off && !hasResize());
});

// Moving the bar clear of the dock put it on the map credits at a phone width (390px: play and LIVE hit
// cesium-credit-*). The credits are Google/Cesium ToS attribution and must stay visible, so they are
// bottom chrome the stack sits above, same as the dock.
test('the stack sits above the highest of all the bottom chrome it is given (dock and credits)', () => {
  const { doc, ros, mos } = env();
  const dock = el(820, 62);
  const credits = el(760, 16, { children: [el(758, 18)] });
  const bar = el(0, 43);
  stackAboveChrome({ doc, below: () => [dock, credits], items: () => [bar] });
  assert.equal(bar.style.bottom, '150px'); // 900 - 758 + 8
  assert.ok(ros[0].seen.includes(credits) && mos[0].seen.some(([t]) => t === credits));
});

// At 390 px the HUD's bottom corners (constant CSS offsets) sat under the Compare pill; at 1400 px they sit far to the
// sides and must not move. A box beside the stack keeps its own CSS place unless it overlaps the stack across (a shown
// item or the chrome); then it sits at least as high as the stack's top.
const box = (top, height, left, right, extra = {}) => el(top, height, {
  getBoundingClientRect: () => ({ top, height, left, right, width: right - left, bottom: top + height }),
  ...extra,
});

test('a box beside the stack keeps its CSS place unless it overlaps the stack across; then it sits above it', () => {
  const { doc } = env();
  doc.defaultView.getComputedStyle = (e) => ({ bottom: e.cssBottom });
  // desktop: the corners are far to the sides, so they keep their CSS place (a stale inline value is cleared)
  const pill = box(0, 26, 648, 752);
  const hiddenBar = box(0, 0, 0, 1400); // no layer to scrub: takes no room and overlaps nothing
  const farLeft = box(0, 40, 59, 334, { cssBottom: '122px', style: { bottom: '999px' } });
  const farRight = box(0, 40, 1076, 1341, { cssBottom: '122px' });
  stackAboveChrome({ doc, below: () => [box(820, 62, 616, 784)], items: () => [hiddenBar, pill], beside: () => [farLeft, farRight] });
  assert.equal(pill.style.bottom, '88px'); // 900 - 820 + 8
  assert.equal(farLeft.style.bottom, '');
  assert.equal(farRight.style.bottom, '');
  // phone: each corner spans half the row, so both overlap the centred pill and sit at least at the stack's top
  const phonePill = box(0, 26, 143, 247);
  const phoneLeft = box(0, 40, 16, 189, { cssBottom: '120px' });
  const phoneRight = box(0, 40, 201, 374, { cssBottom: '400px' });
  stackAboveChrome({ doc, below: () => [box(774, 62, 117, 273)], items: () => [phonePill], beside: () => [phoneLeft, phoneRight] });
  assert.equal(phonePill.style.bottom, '134px'); // 900 - 774 + 8
  assert.equal(phoneLeft.style.bottom, '168px'); // max(its 120, the stack top 134 + 26 + 8)
  assert.equal(phoneRight.style.bottom, ''); // already higher: its own place, left to the CSS
});

// An inline bottom copied from the CSS outlives the CSS state it was copied from. At 1400 px the HUD's bottom-left corner
// overlaps the map credits across but sits well above them; it was pinned inline at its own CSS bottom anyway, so on leaving
// recording mode (minimal HUD → tactical, 17.6 px higher) it held the minimal place for a frame and the left stack laid out
// 17.6 px too tall (qa-species left-stack recordingOffOk: 518.2 px allocated, then 500.6). A box that need not rise is left to the CSS.
test('a box beside the stack that already clears what it overlaps gets no inline bottom, so a CSS change moves it at once', () => {
  const { doc } = env();
  doc.defaultView.getComputedStyle = (e) => ({ bottom: e.cssBottom });
  const credits = box(867, 20, 24, 257);
  const corner = box(735, 40, 36, 338, { cssBottom: '125px' });
  const { place } = stackAboveChrome({ doc, below: () => [credits], items: () => [], beside: () => [corner] });
  assert.equal(corner.style.bottom, ''); // 125 > the credits' 900 - 867 + 8 = 41
  corner.cssBottom = '108px'; // the HUD variant changed; nothing re-placed yet, and nothing needs to
  assert.equal(corner.style.bottom, '');
  place();
  assert.equal(corner.style.bottom, '');
});

test('a box beside the stack is watched, so its own resize re-places it', () => {
  const { doc, ros } = env();
  doc.defaultView.getComputedStyle = (e) => ({ bottom: e.cssBottom });
  const corner = box(0, 40, 16, 189, { cssBottom: '120px' });
  stackAboveChrome({ doc, below: () => [box(774, 62, 117, 273)], items: () => [box(0, 26, 143, 247)], beside: () => [corner] });
  assert.ok(ros[0].seen.includes(corner));
});

// A tray opens with a transform (it slides up 10 px and scales from 0.985). A ResizeObserver never fires for a
// transform, so the stack was placed against the tray's first frame and the pill ended 3 px inside the settled tray
// at every width (qa-command-dock, 2026-09-28). The end of a transition or animation in the chrome re-places it.
test('the end of a transition or animation in the bottom chrome re-places the stack', () => {
  const { doc } = env();
  const listeners = {};
  let trayTop = 671;
  const tray = el(0, 0, { getBoundingClientRect: () => ({ top: trayTop, height: 140 }) });
  const dock = el(820, 62, {
    querySelectorAll: (sel) => (sel.includes('dock-popover-content') ? [tray] : []),
    addEventListener: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
    removeEventListener: (ev, fn) => { listeners[ev] = (listeners[ev] ?? []).filter((f) => f !== fn); },
  });
  const pill = el(0, 26);
  const s = stackAboveChrome({ doc, below: () => [dock], items: () => [pill] });
  assert.equal(pill.style.bottom, '237px'); // 900 - 671 + 8: the tray's first frame
  trayTop = 660; // settled
  for (const fn of listeners.transitionend ?? []) fn();
  assert.equal(pill.style.bottom, '248px'); // 900 - 660 + 8
  trayTop = 650;
  for (const fn of listeners.animationend ?? []) fn();
  assert.equal(pill.style.bottom, '258px');
  s.destroy();
  assert.equal((listeners.transitionend ?? []).length + (listeners.animationend ?? []).length, 0);
});

// At 1400x900 the details card sat at its CSS bottom (104 px) while the time bar, lifted above the dock, reached 122 px
// from the bottom: the card covered the bar's right end by 176 x 18 px (measured 2026-10-21). The card is beside the stack.
test('the details card rises above the time bar where it overlaps it across, and keeps its CSS place where it does not', () => {
  const { doc } = env();
  doc.defaultView.getComputedStyle = (e) => ({ bottom: e.cssBottom });
  const dock = () => box(820, 62, 616, 784);
  const card = box(431, 365, 1016, 1376, { cssBottom: '104px' });
  const bar = box(0, 34, 208, 1192);
  stackAboveChrome({ doc, below: () => [dock()], items: () => [bar], beside: () => [card] });
  assert.equal(bar.style.bottom, '88px'); // 900 - 820 + 8
  assert.equal(card.style.bottom, '130px'); // 88 + 34 + 8
  // the bar hidden: the card overlaps nothing it must clear (the dock is left of it) and keeps its CSS place
  const card2 = box(431, 365, 1016, 1376, { cssBottom: '104px', style: { bottom: '130px' } });
  stackAboveChrome({ doc, below: () => [dock()], items: () => [box(0, 0, 0, 0)], beside: () => [card2] });
  assert.equal(card2.style.bottom, '');
  // a wide window: the centred bar ends left of the card
  const card3 = box(431, 365, 1536, 1896, { cssBottom: '104px' });
  stackAboveChrome({ doc, below: () => [box(820, 62, 876, 1044)], items: () => [box(0, 34, 468, 1452)], beside: () => [card3] });
  assert.equal(card3.style.bottom, '');
});

// On a short viewport the card hangs from the top (CSS bottom: auto) with a max-height; an inline bottom there as well
// would stretch it from top to bottom. A top-anchored box is left to its CSS, and an inline bottom from before is cleared.
test('a top-anchored box beside the stack gets no inline bottom, and loses one it had', () => {
  const { doc } = env();
  doc.defaultView.getComputedStyle = (e) => ({ bottom: e.cssBottom });
  let short = true;
  const card = box(76, 200, 1016, 1376, { cssBottom: '104px', style: { bottom: '130px' } });
  const { place } = stackAboveChrome({ doc, below: () => [box(820, 62, 616, 784)], items: () => [box(0, 34, 208, 1192)],
    beside: () => [card], topAnchored: (e) => e === card && short });
  assert.equal(card.style.bottom, '');
  short = false; // the window grows past the short query: bottom-anchored again, so it rises
  place();
  assert.equal(card.style.bottom, '130px');
});

// The card is made after the stack is installed (main.js), so it is not there to watch at install; showing it resizes
// it from nothing, and only a watched box re-places the stack when that happens.
test('a box that joins beside() after install is watched from the first place() that sees it', () => {
  const { doc, ros } = env();
  doc.defaultView.getComputedStyle = (e) => ({ bottom: e.cssBottom });
  let card = null;
  const { place } = stackAboveChrome({ doc, below: () => [box(820, 62, 616, 784)], items: () => [box(0, 34, 208, 1192)],
    beside: () => [card] });
  card = box(431, 365, 1016, 1376, { cssBottom: '104px' });
  assert.ok(!ros[0].seen.includes(card));
  place();
  place();
  assert.equal(ros[0].seen.filter((t) => t === card).length, 1, 'watched once, however often it is placed');
  assert.equal(card.style.bottom, '130px');
});

// The open Layers panel covered the time bar's play button at 1440x900 (critic 2026-12-05): the bar moves right of a
// left-side panel it would sit under, and only where its own layout fits beside it in two rows or fewer (review #200).
const rect = (left, top, width, height) => ({
  style: {}, children: [], querySelectorAll: () => [],
  getBoundingClientRect: () => ({ left, right: left + width, top, bottom: top + height, width, height }),
});
// A flex-wrap bar of `natural` px in one row of `rowH` px: under a max-width it takes ceil(natural / maxWidth) rows, as the real one does.
const wrapBar = (left, natural, rowH) => {
  const e = { style: {}, children: [], querySelectorAll: () => [] };
  e.getBoundingClientRect = () => {
    const cap = parseFloat(e.style.maxWidth) || Infinity;
    const w = Math.min(natural, cap);
    const rows = Math.ceil(natural / w);
    const x = e.style.left ? parseFloat(e.style.left) : left;
    return { left: x, right: x + w, top: 0, bottom: rows * rowH, width: w, height: rows * rowH };
  };
  return e;
};

test('the time bar moves right of an open left panel it would sit under, and back when the panel closes', () => {
  const { doc } = env(900, 1440);
  const dock = rect(500, 820, 400, 62);
  const bar = wrapBar(228, 985, 34); // centred: 228..1213, one row
  const panel = rect(52, 230, 360, 640); // open Layers panel: 230..870 reaches down past the bar
  const stack = stackAboveChrome({ doc, below: () => [dock], items: () => [bar], walls: () => [panel], dodge: () => [bar] });
  assert.equal(bar.style.bottom, '88px'); // 900 - 820 + 8: the bar spans 778..812, inside the panel's 230..870
  assert.equal(bar.style.left, '420px'); // 52 + 360 + 8
  assert.equal(bar.style.maxWidth, '1012px'); // 1440 - 420 - 8: room for its one row
  // positive control: the panel collapsed to its header up top, so the same place() gives the bar its centre back
  panel.getBoundingClientRect = () => ({ left: 52, right: 412, top: 230, bottom: 270, width: 360, height: 40 });
  stack.place();
  assert.equal(bar.style.left, '');
  assert.equal(bar.style.maxWidth, '');
});

test('beside the panel the bar may take two rows, never three: 1024 px moves it, 800 px leaves it (review #200)', () => {
  const dock = () => rect(400, 700, 300, 62);
  const panel = () => rect(52, 120, 360, 640); // 120..760
  // 1024 px wide: 596 px beside the panel for a 604 px bar -> two rows, every control on screen, so it moves
  const mid = env(768, 1024);
  const bar = wrapBar(210, 604, 34);
  stackAboveChrome({ doc: mid.doc, below: () => [dock()], items: () => [bar], walls: () => [panel()], dodge: () => [bar] });
  assert.equal(bar.style.left, '420px');
  assert.equal(bar.getBoundingClientRect().height, 68);
  // 800 px wide: 372 px beside it -> two rows is not enough (604 / 372 -> 2, but a 900 px bar -> 3), so a wider bar goes back
  const narrow = env(768, 800);
  const wide = wrapBar(0, 900, 34);
  stackAboveChrome({ doc: narrow.doc, below: () => [dock()], items: () => [wide], walls: () => [panel()], dodge: () => [wide] });
  assert.equal(wide.style.left, '');
  assert.equal(wide.style.maxWidth, '');
});

test("under a phone's full-width panel the bar stays put, and a non-dodging item never moves", () => {
  const { doc } = env(844, 390);
  const dock = rect(20, 780, 350, 50);
  const bar = wrapBar(8, 374, 60);
  const panel = rect(16, 70, 358, 760); // a phone's full-width panel: no room at all
  stackAboveChrome({ doc, below: () => [dock], items: () => [bar], walls: () => [panel], dodge: () => [bar] });
  assert.equal(bar.style.left, '');
  const { doc: wide } = env(900, 1440);
  const pill = rect(650, 0, 90, 22);
  const panel2 = rect(52, 230, 700, 640); // over the pill too
  stackAboveChrome({ doc: wide, below: () => [rect(500, 820, 400, 62)], items: () => [pill], walls: () => [panel2], dodge: () => [] });
  assert.equal(pill.style.left, undefined, 'only dodge() items move');
});

test('the walls are watched from install, so a panel opening later re-places the bar', () => {
  const { doc, ros } = env(900, 1440);
  const panel = rect(52, 230, 360, 40);
  stackAboveChrome({ doc, below: () => [rect(500, 820, 400, 62)], items: () => [rect(228, 0, 985, 34)], walls: () => [panel], dodge: () => [] });
  assert.ok(ros[0].seen.includes(panel));
});

// The Compare panel centres itself with inline left:0 and max-width (compareUi.js). An undone or refused move must give
// those back: blanked, it pinned to the right edge on a desktop and ran 786 px wide off a phone (2026-12-06).
test("a dodger's own inline left and max-width come back when it does not move, and after a move is undone", () => {
  const { doc } = env(844, 390);
  const panelOnPhone = rect(16, 70, 358, 760); // full width: no room, so no move
  const cmp = wrapBar(8, 786, 40);
  cmp.style.left = '0px';
  cmp.style.maxWidth = 'calc(100vw - 16px)';
  stackAboveChrome({ doc, below: () => [rect(20, 780, 350, 50)], items: () => [cmp], walls: () => [panelOnPhone], dodge: () => [cmp] });
  assert.equal(cmp.style.left, '0px');
  assert.equal(cmp.style.maxWidth, 'calc(100vw - 16px)');
  // desktop: moved beside the open panel, then the panel collapses and the panel's own centring comes back
  const desk = env(900, 1440);
  const panel = rect(52, 230, 320, 640);
  const bar = wrapBar(327, 786, 40);
  bar.style.left = '0px';
  bar.style.maxWidth = 'calc(100vw - 16px)';
  const stack = stackAboveChrome({ doc: desk.doc, below: () => [rect(500, 820, 400, 62)], items: () => [bar], walls: () => [panel], dodge: () => [bar] });
  assert.equal(bar.style.left, '380px', 'moved: 52 + 320 + 8');
  panel.getBoundingClientRect = () => ({ left: 52, right: 372, top: 230, bottom: 270, width: 320, height: 40 });
  stack.place();
  assert.equal(bar.style.left, '0px');
  assert.equal(bar.style.maxWidth, 'calc(100vw - 16px)');
});
