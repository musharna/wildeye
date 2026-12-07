/**
 * Bottom-centre is one vertical stack above the bottom chrome: the command dock (with its pinned
 * trays) and the map credits → time bar → compare. Each item's `bottom` is measured from what is below
 * it, because the dock's height changes with the viewport, its voice widget pokes out of its box,
 * open trays grow it upward, and the credits (ToS attribution: must stay visible) move with the
 * layout. A constant offset put the time bar under the dock at every viewport (2026-09-23).
 *
 * `items()` lists slots bottom-to-top; a slot is an element or an array of alternates that share one
 * place (the compare pill and its panel). A hidden item keeps its place but gives up its height.
 *
 * `beside()` lists boxes with their own CSS place near the bottom (the details card; the camera HUD's
 * bottom corners until 2026-10-20). Each keeps that place unless it overlaps, across, something below it
 * (chrome or a placed item); then it sits above the highest such thing. On a phone a wide box sat under
 * the Compare pill; at 1400x900 the card's fixed 104 px sat 18 px into the time bar's right end.
 * A box may join after install (the card is made later); the first place() that sees it watches it.
 *
 * `walls()` are boxes that come down the left side (the open Layers and Species panels) and `dodge()` the stack items,
 * centred by margin-inline:auto, that move right of a wall they would sit under: the open Layers panel covered the
 * time bar's play button at 1440x900 (critic 2026-12-05). The room is judged by the item's own layout, not a constant: moved,
 * it may wrap to `maxRows` rows (two keeps every control on screen beside the panel); more than that and it goes back,
 * as under a phone's full-width panel. A fixed 360 px, the panel's width, let a ~600 px bar wrap into three rows (review #200).
 *
 * `topAnchored(e)` says a beside box hangs from the top right now (the card on a short viewport, whose
 * CSS sets `bottom: auto`): it gets no inline bottom, since `top` and `bottom` together would stretch it.
 */
// Any open tray takes its room, however it was opened. Counting pinned trays only let a tray opened by a
// click or a hover cover the Compare pill but its bottom 11 px (1400 px, 2026-09-28).
const TRAYS = ".panel-collapsible:not(.collapsed) .dock-popover-content";

export function stackAboveChrome({
  doc = globalThis.document,
  below,
  items,
  beside = () => [],
  topAnchored = () => false,
  walls = () => [],
  dodge = () => [],
  maxRows = 2,
  gap = 8,
  floor = 28,
}) {
  const win = doc?.defaultView;
  const heightOf = (e) => e?.getBoundingClientRect?.()?.height || 0;
  const chrome = () => below().filter(Boolean);
  const chromeBoxes = () =>
    chrome().flatMap((a) => [a, ...(a.children || []), ...(a.querySelectorAll?.(TRAYS) || [])]);
  const slots = () =>
    items().map((s) => (Array.isArray(s) ? s : [s]).filter(Boolean));
  const watched = new Set();
  let ro = null;
  const watch = (e) => {
    if (!e || watched.has(e)) return;
    watched.add(e);
    ro?.observe(e);
  };

  // Each dodger's own inline left and max-width, read before its first move: an undo restores those, not "". The Compare
  // panel centers itself with inline left:0 and max-width; cleared, it pinned right and ran 786 px wide on a phone (2026-12-06).
  const home = new WeakMap();
  const restore = (e) => {
    if (!home.has(e)) home.set(e, { left: e.style.left ?? "", maxWidth: e.style.maxWidth ?? "" });
    const o = home.get(e);
    e.style.left = o.left;
    e.style.maxWidth = o.maxWidth;
  };
  // Move e right of any wall it would sit under at this bottom offset; the vertical span comes from the offset, so no
  // layout read is needed for it. Undoes an earlier move first, so a closed panel gives the bar its centre back.
  const dodgeWalls = (e, bottom, vh) => {
    restore(e);
    const vw = win?.innerWidth;
    const r = e.getBoundingClientRect?.();
    if (!vh || !vw || !r?.width) return;
    const top = vh - bottom - r.height;
    const low = vh - bottom;
    const hits = walls()
      .filter(Boolean)
      .map((w) => (watch(w), w.getBoundingClientRect?.()))
      .filter((w) => w?.width > 0 && w.left < r.right && r.left < w.right && w.top < low && top < w.bottom);
    if (!hits.length) return;
    const left = Math.round(Math.max(...hits.map((w) => w.right)) + gap);
    const room = vw - left - gap;
    if (room <= 0) return;
    e.style.left = `${left}px`;
    e.style.maxWidth = `${room}px`;
    // the layout after the move decides: wrapped past maxRows of its centred height, it goes back
    const moved = e.getBoundingClientRect?.();
    if (moved && moved.height > maxRows * r.height + 1) restore(e);
  };

  const place = () => {
    const vh = win?.innerHeight;
    const dodgers = new Set(dodge().filter(Boolean));
    const chromeRects = chromeBoxes()
      .map((e) => e.getBoundingClientRect?.())
      .filter((r) => r && r.height > 0);
    const tops = chromeRects.map((r) => r.top);
    let bottom =
      vh && tops.length
        ? Math.max(floor, Math.round(vh - Math.min(...tops) + gap))
        : floor;
    // what a box beside the stack must clear: [left, right, the bottom offset just above it]
    const under = vh ? chromeRects.map((r) => [r.left, r.right, Math.round(vh - r.top + gap)]) : [];
    for (const slot of slots()) {
      for (const e of slot) e.style.bottom = `${bottom}px`;
      for (const e of slot) if (dodgers.has(e)) dodgeWalls(e, bottom, vh);
      const h = Math.max(0, ...slot.map(heightOf));
      if (h > 0) {
        for (const e of slot) {
          const r = e.getBoundingClientRect?.();
          if (r?.height > 0) under.push([r.left, r.right, bottom + Math.round(h) + gap]);
        }
        bottom += Math.round(h) + gap;
      }
    }
    for (const e of beside().filter(Boolean)) {
      watch(e);
      e.style.bottom = "";
      if (topAnchored(e)) continue;
      const r = e.getBoundingClientRect?.();
      if (!r?.width) continue;
      const clear = under
        .filter(([l, rt]) => l < r.right && r.left < rt)
        .map(([, , above]) => above);
      if (!clear.length) continue;
      // Only a box that must rise gets an inline bottom. One copied from its own CSS outlives the CSS state it
      // was read in: a HUD corner once held its recording-mode place for a frame after the HUD variant changed.
      const own = parseFloat(win?.getComputedStyle?.(e)?.bottom) || 0;
      const need = Math.max(...clear);
      if (need > own) e.style.bottom = `${need}px`;
    }
  };

  // Every box whose size moves the stack is watched: an item shown or hidden resizes too. The chrome
  // is also watched for class/children changes (pinning a tray toggles classes before it lays out).
  ro = win?.ResizeObserver ? new win.ResizeObserver(() => place()) : null;
  for (const e of [
    ...chromeBoxes(),
    ...chrome().flatMap((a) => [...(a.querySelectorAll?.('.dock-popover-content') || [])]),
    ...slots().flat(),
    ...beside().filter(Boolean),
    ...walls().filter(Boolean), // a panel opening resizes it, which re-places the bar
  ]) watch(e);
  const mo = win?.MutationObserver
    ? new win.MutationObserver(() => place())
    : null;
  for (const a of chrome())
    mo?.observe(a, {
      attributes: true,
      attributeFilter: ["class"],
      childList: true,
      subtree: true,
    });
  // A tray opens with a transform (slides up, scales in); no ResizeObserver fires for that, so a stack
  // placed on its first frame ended inside the settled tray. Re-place when a chrome transition ends.
  const settled = () => place();
  const chromeAtInstall = chrome();
  for (const a of chromeAtInstall)
    for (const ev of ["transitionend", "animationend"]) a.addEventListener?.(ev, settled);
  win?.addEventListener?.("resize", place);
  place();

  return {
    place,
    destroy() {
      ro?.disconnect();
      mo?.disconnect();
      for (const a of chromeAtInstall)
        for (const ev of ["transitionend", "animationend"]) a.removeEventListener?.(ev, settled);
      win?.removeEventListener?.("resize", place);
    },
  };
}
