/**
 * The Compare panel (grill Q5): a '⇆ Compare' pill above the observed-time bar opens two drape
 * pickers, each labelled with ITS OWN date (A7), and a draggable divider over the globe. All state
 * lives in the compare controller (compare.js); this only draws it and forwards input.
 */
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
 * The pair the pill opens: the drape that is on, against the next drape of its own Layers-panel group (vegetation
 * against vegetation, sea against sea), or null when no drape is on. It used to open the first two drapes of the list
 * when none was on, which turned on two coral layers a visitor never asked for (first-visitor review 2026-12-04).
 */
export function defaultPair(drapes, isEnabled, groups = []) {
  const left = drapes.find((d) => isEnabled(d.id))?.id;
  if (!left) return null;
  const drapeIds = new Set(drapes.map((d) => d.id));
  const mates = (groups.find((g) => g.layers.includes(left))?.layers ?? []).filter((id) => drapeIds.has(id));
  if (mates.length > 1) return { left, right: mates[(mates.indexOf(left) + 1) % mates.length] };
  return { left, right: drapes.find((d) => d.id !== left).id };
}

const OFF_TITLE = 'Turn on a map layer to compare it with another';
const OFF_HINT = 'Turn on a map layer first (Layers), then Compare swipes between it and another.';
const HINT_MS = 6000;

export function installCompareUi({
  doc = globalThis.document,
  compare,
  dataManager,
  drapes,
  container,
  // the Layers panel's groups (layerGroups.js): the pill pairs a drape with one of its own group
  groups = [],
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
      'bottom:72px;z-index:30;gap:8px;align-items:center;' +
      'padding:6px 10px;border-radius:6px;background:var(--paper);color:var(--text-primary);' +
      'font:12px/1.2 var(--font-sans);border:1px solid var(--glass-border)',
  );
  panel.id = 'compare-panel';
  const side = (cls) => {
    const select = el('select', `${BTN};max-width:100%;min-width:0`);
    select.className = `cmp-${cls}`;
    for (const d of drapes) {
      const o = el('option', null, d.name);
      o.value = d.id;
      select.appendChild(o);
    }
    const date = el('span', 'opacity:.8;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis');
    date.className = `cmp-${cls}-date`;
    const box = el('div', 'display:flex;flex-direction:column;gap:2px;min-width:0;flex:0 1 auto');
    box.appendChild(select);
    box.appendChild(date);
    return { select, date, box };
  };
  const L = side('left');
  const R = side('right');
  const close = el('button', `${BTN};flex:none`, '✕');
  close.className = 'cmp-close';
  close.title = 'End compare';
  for (const n of [L.box, el('span', 'flex:none', '⇆'), R.box, close]) panel.appendChild(n);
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
  const pairNow = () => defaultPair(drapes, (id) => dataManager.isEnabled(id), groups);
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
    panel.style.display = s ? 'flex' : 'none';
    divider.style.display = s ? 'block' : 'none';
    if (!s) return;
    L.select.value = s.left;
    R.select.value = s.right;
    L.date.textContent = dateOf(statsOf(s.left));
    R.date.textContent = dateOf(statsOf(s.right));
    divider.style.left = `${Math.round(s.position * 1000) / 10}%`;
  };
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
    compare.set(pair.left, pair.right).catch(fail);
  });
  const pick = (which) => () => {
    const s = compare.getState();
    if (!s) return;
    const other = which === 'left' ? 'right' : 'left';
    const v = (which === 'left' ? L : R).select.value;
    const next = { ...s, [which]: v };
    if (v === s[other]) next[other] = s[which]; // picked the other side's drape: swap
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
    for (const u of unsubs) if (typeof u === 'function') u();
    doc.defaultView?.removeEventListener?.('resize', render);
    for (const n of [toggle, hint, panel, divider]) n.parentNode?.removeChild(n);
  };
  return { toggle, hint, panel, divider, render, destroy };
}
