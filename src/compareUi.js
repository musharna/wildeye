/**
 * The Compare panel (grill Q5): a '⇆ Compare' pill above the observed-time bar opens two drape
 * pickers, each labelled with ITS OWN date (A7), and a draggable divider over the globe. All state
 * lives in the compare controller (compare.js); this only draws it and forwards input.
 */
import { LAYER_GROUPS, orderLayersForPanel } from './data/layerGroups.js';
import { COMPARE_PARTNERS } from './data/comparePartners.js';

const BTN =
  'background:var(--paper);color:var(--text-primary);border:1px solid var(--glass-border-hover);border-radius:4px;padding:2px 7px;cursor:pointer;font:inherit';
const day = (t) => String(t).slice(0, 10);
// A drape keeps drawing its old frame while the next one downloads, so the label names both.
// (`loadingTime`, not `loading`: the manager owns stats.loading as its own enable/disable flag.)
// A layer that names its own date (stats.timeLabel: a yearly GIBS layer's year) is shown by that name, so both sides
// read alike ("2024" beside Esri's "2025", not "2024-01-01").
const shownOf = (stats) => stats.timeLabel ?? day(stats.time);
const dateOf = (stats) =>
  stats?.error
    ? `⚠ ${stats.error}`
    : stats?.loadingTime && stats.loadingTime !== stats.time
      ? `${stats.time ? shownOf(stats) : 'no date'} → loading ${day(stats.loadingTime)}`
      : stats?.time
        ? shownOf(stats)
        : 'no date';

/**
 * The pair the pill opens: the drape that is on, against its authored partner (comparePartners.js), or null when no
 * drape is on. It used to open the first two drapes of the list when none was on, which turned on two coral layers a
 * visitor never asked for (first-visitor review 2026-12-04), and then the next drape of the layer's group, which put
 * a 2019 forest-biomass map beside 2025 land cover (critic 2026-12-07).
 */
export function defaultPair(drapes, isEnabled, partners = COMPARE_PARTNERS) {
  const left = drapes.find((d) => isEnabled(d.id))?.id;
  if (!left) return null;
  return { left, right: partners[left] };
}

/**
 * Where the divider is drawn: the screen's height less the chrome at its x, so the line runs over the globe and not
 * through the gaps between the buttons, the Layers and Species pills and the bottom stack (critic 2026-12-07). A box
 * whose top is in the upper half hangs from the top (the line starts below it), any other stands on the bottom.
 * @param {number} x the divider's center, viewport px
 * @param {number} vh viewport height
 * @param {Array<{left:number,right:number,top:number,bottom:number}>} rects the chrome's boxes
 */
export function dividerBand(x, vh, rects, gap = 8) {
  let top = 0;
  let bottom = vh;
  for (const r of rects) {
    if (!(r && r.right > r.left && r.bottom > r.top) || r.right <= x - 2 || r.left >= x + 2) continue;
    if (r.top < vh / 2) top = Math.max(top, r.bottom + gap);
    else bottom = Math.min(bottom, r.top - gap);
  }
  return { top, bottom: Math.max(top, bottom) };
}

// Below this width the two sides stack, one row each, so a picker gets the panel's width less its label and date
// instead of half of it (a 390 px phone cut "Land cover 10 m (Esri/Impact Observatory, yearly)" to "Land cover 10 m (E").
const NARROW_PX = 600;

const OFF_TITLE = 'Turn on a map layer to compare it with another';
const OFF_HINT = 'Turn on a map layer first (Layers), then Compare swipes between it and another.';
const HINT_MS = 6000;

export function installCompareUi({
  doc = globalThis.document,
  compare,
  dataManager,
  drapes,
  container,
  // the Layers panel's groups (layerGroups.js): the pickers list the drapes under them, in the panel's order
  groups = LAYER_GROUPS,
  // each drape's partner (comparePartners.js): what the pill opens beside it
  partners = COMPARE_PARTNERS,
  // the chrome the divider must not run through (its line stops short of each box at its x)
  clearOf = () => [],
  onRestack = () => () => {},
  // the shared time bar: a scrub reaches a side through setObservedTime, not the manager
  observedTime = null,
}) {
  if (!doc || !container)
    throw new Error(
      'installCompareUi: needs a document and the globe container',
    );
  if (!drapes?.length || drapes.length < 2)
    throw new Error('installCompareUi: needs at least two drapes');
  const drapeIds = new Set(drapes.map((d) => d.id));
  const unpaired = drapes.filter((d) => partners[d.id] === d.id || !drapeIds.has(partners[d.id])).map((d) => d.id);
  if (unpaired.length)
    throw new Error(`installCompareUi: no Compare partner among the drapes for ${unpaired.join(', ')} (src/data/comparePartners.js)`);
  // grouped as the Layers panel groups them; a drape in no group throws there
  const grouped = orderLayersForPanel(drapes, groups);
  const el = (tag, css, text) => {
    const e = doc.createElement(tag);
    if (css) e.style.cssText = css;
    if (text != null) e.textContent = text;
    return e;
  };
  const toggle = el(
    'button',
    `position:fixed;left:50%;bottom:72px;transform:translateX(-50%);z-index:30;${BTN};font-size:13px`,
    '⇆ Compare',
  );
  toggle.id = 'compare-toggle';
  toggle.title = 'Swipe between two map layers';
  // Centered by margins inside the whole width, never wider than the screen: centered by left:50% and a transform,
  // it ran off both edges of a phone, the left side's name cut to "y)" and ✕ unreachable (critic 2026-12-05).
  // Each side is its picker over its own date, and shrinks (the picker cuts its name short) before the panel overflows.
  const panel = el(
    'div',
    'position:fixed;left:0;right:0;margin:0 auto;width:max-content;max-width:calc(100vw - 16px);box-sizing:border-box;' +
      'bottom:72px;z-index:30;column-gap:8px;align-items:center;' +
      'padding:6px 10px;border-radius:6px;background:var(--paper);color:var(--text-primary);' +
      'font:12px/1.2 var(--font-sans);border:1px solid var(--glass-border)',
  );
  panel.id = 'compare-panel';
  const nameOf = new Map(drapes.map((d) => [d.id, d.name]));
  // A closed native select cuts its text at its edge and cannot wrap: on a 390 px phone the left side read
  // "Land cover 10 m (Esri/Impact Observatory, y" (critic 5). So the chosen name is drawn by a face that wraps, and the
  // select lies over it in the same grid cell, invisible, still the control a tap or a key reaches (and what a screen
  // reader announces; the face is hidden from it). The select stays in flow, so a side is as wide as before.
  const side = (cls) => {
    const cell = el('div', 'display:grid;grid-template-columns:minmax(0, 1fr);min-width:0');
    cell.className = `cmp-${cls}-pick`;
    const face = el('div', `${BTN};grid-area:1/1;display:flex;align-items:center;gap:4px;min-width:0;text-align:left;white-space:normal;overflow-wrap:anywhere;line-height:1.25`);
    face.className = `cmp-${cls}-face`;
    face.setAttribute('aria-hidden', 'true');
    const name = el('span', 'flex:1 1 auto;min-width:0');
    name.className = `cmp-${cls}-name`;
    face.appendChild(name);
    // the arrow is the app's drawn chevron (style.css .cmp-caret), not a "▾" glyph (critic 5 follow-up, 2026-12-08)
    const caret = el('span');
    caret.className = 'cmp-caret';
    face.appendChild(caret);
    const select = el('select', `${BTN};grid-area:1/1;align-self:stretch;justify-self:stretch;opacity:0;min-width:0;margin:0`);
    select.className = `cmp-${cls}`;
    select.setAttribute('aria-label', `${cls === 'left' ? 'Left' : 'Right'} side layer`);
    // the select is invisible, so a keyboard focus is shown on the face. `?.` is for the node test's stub element; every browser
    // the build targets (Vite's baseline-widely-available) parses :focus-visible, so matches() does not throw on it (review #239)
    select.addEventListener('focus', () => {
      face.style.outline = select.matches?.(':focus-visible') ? '2px solid var(--accent)' : '';
    });
    select.addEventListener('blur', () => {
      face.style.outline = '';
    });
    cell.appendChild(face);
    cell.appendChild(select);
    for (const { group, layers } of grouped) {
      const og = el('optgroup');
      og.label = group.label;
      for (const d of layers) {
        const o = el('option', null, d.name);
        o.value = d.id;
        og.appendChild(o);
      }
      select.appendChild(og);
    }
    const date = el('span', 'opacity:.8;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0');
    date.className = `cmp-${cls}-date`;
    // names the side where the two pickers stack (a narrow screen); beside each other, their place says it
    const label = el('span', 'font-size:11px;opacity:.8', cls === 'left' ? 'Left' : 'Right');
    label.className = `cmp-${cls}-label`;
    return { cell, select, name, date, label };
  };
  const L = side('left');
  const R = side('right');
  const sep = el('span', null, '⇆');
  const close = el('button', BTN, '✕');
  close.className = 'cmp-close';
  close.title = 'End compare';
  // Turning a layer on changes the Layers count ("2 on"): the panel says which and how to undo it (critic 2026-12-07).
  const note = el('div', 'font-size:11px;opacity:.8;min-width:0', 'Compare turned the right side on; ✕ turns it off.');
  note.className = 'cmp-note';
  for (const n of [L.label, L.cell, L.date, sep, R.label, R.cell, R.date, close, note]) panel.appendChild(n);
  // the drape the pill or a picker turned on, while it is the right side (✕ turns the right side off)
  let added = null;
  const at = (e, row, col, span = 1) => {
    e.style.gridRow = String(row);
    e.style.gridColumn = `${col} / span ${span}`;
  };
  const layout = () => {
    const narrow = (doc.defaultView?.innerWidth ?? Infinity) < NARROW_PX;
    panel.style.width = narrow ? 'calc(100vw - 16px)' : 'max-content';
    panel.style.rowGap = narrow ? '6px' : '2px';
    panel.style.gridTemplateColumns = narrow ? 'auto minmax(0, 1fr) auto' : 'minmax(0, auto) auto minmax(0, auto) auto';
    for (const e of [L.label, R.label]) e.style.display = narrow ? '' : 'none';
    sep.style.display = narrow ? 'none' : '';
    for (const e of [L.date, R.date]) e.style.maxWidth = narrow ? '30vw' : '';
    if (narrow) {
      at(L.label, 1, 1); at(L.cell, 1, 2); at(L.date, 1, 3);
      at(R.label, 2, 1); at(R.cell, 2, 2); at(R.date, 2, 3);
      at(note, 3, 1, 2); at(close, 3, 3);
    } else {
      at(L.cell, 1, 1); at(sep, 1, 2); at(R.cell, 1, 3); at(close, 1, 4);
      at(L.date, 2, 1); at(R.date, 2, 3);
      at(note, 3, 1, 4);
    }
  };
  const divider = el(
    'div',
    'position:absolute;top:0;bottom:0;width:4px;margin-left:-2px;background:#ffffff;' +
      'box-shadow:0 0 0 1px rgba(29,58,79,.6);cursor:ew-resize;touch-action:none;z-index:25',
  );
  divider.id = 'compare-divider';
  // Why the pill does nothing yet, shown on a click or tap: a hover title never reaches a phone (critic 2026-12-05).
  const hint = el(
    'div',
    'position:fixed;left:50%;bottom:104px;transform:translateX(-50%);z-index:31;width:max-content;max-width:min(420px, calc(100vw - 32px));' +
      'padding:6px 10px;border-radius:6px;background:var(--paper);color:var(--text-primary);text-align:center;' +
      'font:12px/1.3 var(--font-sans);border:1px solid var(--glass-border);box-shadow:0 2px 8px rgba(20,34,45,.18)',
    OFF_HINT,
  );
  hint.id = 'compare-hint';
  hint.style.display = 'none';
  hint.setAttribute('role', 'status');
  let hintTimer = null;
  const hideHint = () => {
    clearTimeout(hintTimer);
    hint.style.display = 'none';
  };
  doc.body.appendChild(toggle);
  doc.body.appendChild(hint);
  doc.body.appendChild(panel);
  container.appendChild(divider);

  // just above the pill wherever the layout has put it (the map stack moves it), 8 px clear; again on every render
  // while it shows, since a reflow can move the pill under it (review #197)
  const placeHint = () => {
    const r = toggle.getBoundingClientRect?.();
    const vh = doc.defaultView?.innerHeight;
    if (r && vh) hint.style.bottom = `${Math.round(vh - r.top + 8)}px`;
  };
  const statsOf = (id) => dataManager.getAll().find((l) => l.id === id)?.stats;
  const pairNow = () => defaultPair(drapes, (id) => dataManager.isEnabled(id), partners);
  const render = () => {
    const s = compare.getState();
    toggle.style.display = s ? 'none' : '';
    const ready = Boolean(pairNow());
    // aria-disabled, not disabled: a disabled button swallows the click that should explain itself
    toggle.setAttribute('aria-disabled', String(!ready));
    if (ready || s) hideHint();
    else if (hint.style.display !== 'none') placeHint();
    toggle.style.opacity = ready ? '' : '0.55';
    toggle.style.cursor = ready ? 'pointer' : 'not-allowed';
    toggle.title = ready ? 'Swipe between two map layers' : OFF_TITLE;
    panel.style.display = s ? 'grid' : 'none';
    divider.style.display = s ? 'block' : 'none';
    if (!s) {
      added = null;
      return;
    }
    layout();
    L.select.value = s.left;
    R.select.value = s.right;
    L.name.textContent = nameOf.get(s.left) ?? s.left;
    R.name.textContent = nameOf.get(s.right) ?? s.right;
    for (const [side, id] of [[L, s.left], [R, s.right]]) side.date.textContent = side.date.title = dateOf(statsOf(id));
    note.style.display = added === s.right ? '' : 'none';
    divider.style.left = `${Math.round(s.position * 1000) / 10}%`;
    scheduleBand();
  };
  // The band is measured a frame later: compare's own listeners (the bottom stack's place()) move the panel after this
  // render has run.
  const win = doc.defaultView;
  let bandFrame = 0;
  const placeDivider = () => {
    bandFrame = 0;
    const s = compare.getState();
    const vh = win?.innerHeight;
    if (!s || !vh) return;
    const c = container.getBoundingClientRect();
    const boxes = [...clearOf(), panel]
      .filter((e) => e && win.getComputedStyle?.(e)?.visibility !== 'hidden')
      .map((e) => e.getBoundingClientRect());
    const { top, bottom } = dividerBand(c.left + s.position * c.width, vh, boxes);
    divider.style.top = `${Math.round(top - c.top)}px`;
    divider.style.bottom = `${Math.round(c.top + c.height - bottom)}px`;
  };
  const scheduleBand = () => {
    if (bandFrame || !win?.requestAnimationFrame) return;
    bandFrame = win.requestAnimationFrame(placeDivider);
  };
  // a Layers or Species panel opening resizes it; the bottom stack moves the Compare panel through its inline bottom
  const ro = win?.ResizeObserver ? new win.ResizeObserver(scheduleBand) : null;
  for (const e of [...clearOf(), panel]) if (e) ro?.observe(e);
  const mo = win?.MutationObserver ? new win.MutationObserver(scheduleBand) : null;
  mo?.observe(panel, { attributes: true, attributeFilter: ['style'] });
  const fail = (e) => console.error('[compare]', e);

  toggle.addEventListener('click', () => {
    const pair = pairNow();
    if (!pair) {
      // nothing on: say why, and never turn layers on by itself
      placeHint();
      hint.style.display = 'block';
      clearTimeout(hintTimer);
      hintTimer = setTimeout(hideHint, HINT_MS);
      return;
    }
    added = dataManager.isEnabled(pair.right) ? null : pair.right;
    compare.set(pair.left, pair.right).catch(fail);
  });
  const pick = (which) => () => {
    const s = compare.getState();
    if (!s) return;
    const other = which === 'left' ? 'right' : 'left';
    const v = (which === 'left' ? L : R).select.value;
    const next = { ...s, [which]: v };
    if (v === s[other]) next[other] = s[which]; // picked the other side's drape: swap
    if (!dataManager.isEnabled(next.right)) added = next.right;
    compare.set(next.left, next.right).catch(fail);
  };
  L.select.addEventListener('change', pick('left'));
  R.select.addEventListener('change', pick('right'));
  close.addEventListener('click', () => compare.off().catch(fail));

  // The drag listens on the document, not the 4 px divider: pointer capture is a bonus, not the
  // mechanism, because setPointerCapture throws for a pointer the browser no longer counts as active.
  const drag = (e) => {
    const r = container.getBoundingClientRect();
    compare.move((e.clientX - r.left) / r.width);
  };
  const stop = () => {
    doc.removeEventListener?.('pointermove', drag);
    doc.removeEventListener?.('pointerup', stop);
    doc.removeEventListener?.('pointercancel', stop);
  };
  divider.addEventListener('pointerdown', (e) => {
    try {
      divider.setPointerCapture?.(e.pointerId);
    } catch {
      // no capture: the document listeners below still carry the drag
    }
    e.preventDefault?.();
    doc.addEventListener?.('pointermove', drag);
    doc.addEventListener?.('pointerup', stop);
    doc.addEventListener?.('pointercancel', stop);
  });

  const unsubs = [
    compare.subscribe(render),
    dataManager.subscribe(render),
    onRestack(render),
    // A microtask: the bridge's listener may run after this one, and a scrub into a gap only sets the
    // layer's error (no restack, no manager event), so render once its bookkeeping has landed.
    observedTime?.subscribe(() => queueMicrotask(render)),
  ];
  doc.defaultView?.addEventListener?.('resize', render);
  render();
  const destroy = () => {
    stop();
    clearTimeout(hintTimer);
    if (bandFrame) win?.cancelAnimationFrame?.(bandFrame);
    ro?.disconnect();
    mo?.disconnect();
    for (const u of unsubs) if (typeof u === 'function') u();
    doc.defaultView?.removeEventListener?.('resize', render);
    for (const n of [toggle, hint, panel, divider]) n.parentNode?.removeChild(n);
  };
  return { toggle, hint, panel, divider, render, destroy };
}
