/**
 * A portrait phone folds the SPECIES panel when what comes next is on the globe: open, it covered the top half of it, red maple's records
 * and the spot WHAT LIVES HERE waits for included (critic 2026-12-05). A short landscape viewport has its own turn-taking (shortViewport.js);
 * wider screens have room.
 * - 'mapped' (a species put on the map): the panel folds; focus that was inside it goes to the panel's own open button. So does focus the
 *   page lost: a tapped suggestion is removed before the choice lands, which leaves focus on the body (review #201).
 * - 'armed' (WHAT LIVES HERE waits for a spot): the panel folds; focus goes to the prompt card's ×. A cancel gives the panel back with focus
 *   where it was, as on a short viewport; a pick leaves it folded, since the results card is what comes next.
 */
export function createPhoneFold({ isPhone, panel, setPanelCollapsed, cardClose = () => null, doc = document }) {
  let folded = null; // { focus }: folded for an armed pick, and the element that had focus then
  const fold = (kind) => {
    if (!isPhone() || panel.classList.contains('collapsed')) return;
    const focus = doc.activeElement;
    const focusInside = Boolean(focus && panel.contains(focus));
    const focusLost = !focus || focus === doc.body;
    setPanelCollapsed(true);
    folded = kind === 'armed' ? { focus: focusInside ? focus : null } : null;
    if (!focusInside && !focusLost) return;
    const next = kind === 'armed' ? cardClose() : panel.querySelector('.panel-collapse-btn');
    next?.focus();
  };
  const onArmedChange = (armed, reason) => {
    if (armed) return;
    const was = folded;
    folded = null;
    if (!was || reason !== 'cancel') return;
    if (panel.classList.contains('collapsed')) setPanelCollapsed(false);
    if (was.focus?.isConnected) was.focus.focus();
  };
  return { fold, onArmedChange };
}
