/**
 * The "more ↓" scroll cue shared by the SPECIES panel body and the details card's Top datasets rows (B1, brief B S-1): a row or label of its
 * own that never covers content, laid out at all times, whose visibility alone says whether more of a scroll container is below its view.
 */

/**
 * I2: scrollHeight and clientHeight are whole pixels rounded from fractional layout, so a scroll range of up to 2 px is rounding, not content,
 * and the scroll cue stays hidden.
 */
export const MORE_SLACK_PX = 2;

/** Whether more of a scroll container's content is below its view: more than MORE_SLACK_PX of its scroll range is left. */
export function hasMoreBelow({ scrollTop, scrollHeight, clientHeight }) {
  return scrollHeight - clientHeight - scrollTop > MORE_SLACK_PX;
}

/**
 * hasMoreBelow, and the view still at the top of the content: the What lives here list's cue sits on its first group heading's line, over
 * the list, and once the list scrolls that line holds a row's count instead, so the cue goes (critic 2026-12-08).
 */
export function hasMoreBelowAtTop(view) {
  return view.scrollTop <= MORE_SLACK_PX && hasMoreBelow(view);
}

/**
 * Calls onChange whenever the end of `scroller`'s content crosses the line hasMoreBelow draws, however it moved: a scroll, the scroller or a
 * child resizing, a child shown or hidden, a margin or padding changing. Until 2026-09-28 a ResizeObserver over the scroller and its children
 * watched instead; it sees content-box sizes only, so an end that moved with no box resizing (a bottom margin) left a stale cue.
 * An empty marker appended after the last child sits where the content ends; its top margin cancels the flex gap in front of it, so it adds
 * nothing to scrollHeight. An IntersectionObserver rooted at the scroller reports it crossing the view's bottom edge moved by MORE_SLACK_PX
 * and back up by the scroller's bottom padding (scrollHeight counts that padding after the end). The gap and padding are read again whenever
 * the scroller's own box resizes, which a padding or gap change (a breakpoint) does to a scroller that scrolls, its height being capped; the
 * line is then redrawn if it moved and onChange called. Returns a function that stops watching and removes the marker. No
 * IntersectionObserver (node tests): nothing is watched or added.
 */
export function observeEndWithIntersectionObserver(scroller, onChange, {
  Observer = globalThis.IntersectionObserver, Resize = globalThis.ResizeObserver, computedStyle = (element) => globalThis.getComputedStyle(element),
} = {}) {
  if (typeof Observer !== 'function') return () => {};
  const px = (value) => Number.parseFloat(value) || 0;
  // An <ol> or <ul> holds list items only.
  const end = scroller.ownerDocument.createElement(/^(OL|UL)$/.test(scroller.tagName) ? 'li' : 'div');
  end.setAttribute('aria-hidden', 'true');
  Object.assign(end.style, { display: 'block', flex: 'none', height: '0px', margin: '0px', padding: '0px', listStyle: 'none', pointerEvents: 'none' });
  scroller.appendChild(end);
  let observer = null;
  let line = null;
  const sync = () => {
    const style = computedStyle(scroller);
    end.style.marginTop = `${-px(style.rowGap)}px`;
    const rootMargin = `0px 0px ${MORE_SLACK_PX - px(style.paddingBottom)}px 0px`;
    if (rootMargin === line) return;
    observer?.disconnect();
    observer = new Observer(onChange, { root: scroller, rootMargin });
    observer.observe(end);
    line = rootMargin;
  };
  sync();
  const resize = typeof Resize === 'function' ? new Resize(() => { sync(); onChange(); }) : null;
  resize?.observe(scroller);
  return () => { observer.disconnect(); resize?.disconnect(); end.remove(); };
}

/**
 * Keep `cue` visible while more of `scroller` is below its view and hidden otherwise: on scroll, and whenever the end of its content moves
 * across the view's edge (`observeEnd(scroller, onChange)`, which may return a stop function). Returns a function that stops both.
 * `shown` decides from the scroller's scroll state; hasMoreBelowAtTop is the rule for a cue drawn over the list's first line.
 */
export function watchMoreBelow(scroller, cue, observeEnd = observeEndWithIntersectionObserver, shown = hasMoreBelow) {
  const update = () => { cue.style.visibility = shown(scroller) ? 'visible' : 'hidden'; };
  scroller.addEventListener('scroll', update, { passive: true });
  const stopObserving = observeEnd(scroller, update);
  update();
  return () => {
    scroller.removeEventListener?.('scroll', update);
    if (typeof stopObserving === 'function') stopObserving();
  };
}

/**
 * How tall the fade at a scroller's bottom edge is: from the bottom of the last text line wholly in its view down to the view's bottom, so
 * it holds a line the edge cuts and no whole line (critic 11, 2026-12-09: a fixed 18 px fade over a 117 px view dimmed the second whole
 * row's scientific name at 375x667, which read as one and a half rows). `view` is the clip box {top, bottom}; `lines` the text lines'
 * boxes {top, bottom}; 0 when nothing more is below. A line wholly above or below the view is not in it.
 */
export function cutFadePx(view, lines, moreBelow) {
  if (!moreBelow) return 0;
  let wholeBottom = view.top;
  for (const line of lines) {
    if (line.top >= view.top - 0.5 && line.bottom <= view.bottom + 0.5) wholeBottom = Math.max(wholeBottom, line.bottom);
  }
  return Math.max(0, Math.round((view.bottom - wholeBottom) * 10) / 10);
}

/** Each line box of the text inside `scroller` (a Range per text node: one box per line it wraps to). */
export function textLines(scroller) {
  const doc = scroller.ownerDocument;
  const walker = doc.createTreeWalker(scroller, 4 /* NodeFilter.SHOW_TEXT */);
  const boxes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.height > 0) boxes.push(r);
  }
  return boxes;
}

/**
 * Keep `property` (a length the scroller's mask reads) at cutFadePx for `scroller`: on scroll and whenever its content's end crosses the
 * view's edge or the scroller resizes (`observeEnd`). Returns a function that stops watching and clears the property. A scroller with no
 * layout (no getBoundingClientRect) is not watched.
 */
export function watchCutFade(scroller, { property = '--bio-card-body-fade', observeEnd = observeEndWithIntersectionObserver, lines = textLines } = {}) {
  // No layout (node tests' fake DOM), like observeEndWithIntersectionObserver with no IntersectionObserver: nothing is watched.
  if (typeof scroller.getBoundingClientRect !== 'function') return () => {};
  const update = () => {
    const r = scroller.getBoundingClientRect();
    const top = r.top + scroller.clientTop;
    const px = cutFadePx({ top, bottom: top + scroller.clientHeight }, lines(scroller), hasMoreBelow(scroller));
    scroller.style.setProperty(property, `${px}px`);
  };
  scroller.addEventListener('scroll', update, { passive: true });
  const stopObserving = observeEnd(scroller, update);
  update();
  return () => {
    scroller.removeEventListener?.('scroll', update);
    if (typeof stopObserving === 'function') stopObserving();
    scroller.style.removeProperty(property);
  };
}
