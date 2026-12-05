import { isExplicitLayerStateOrigin } from './layerState.js';

/**
 * One raster drape at a time. Seven drapes stack on the globe and, past two,
 * the result is unreadable (panel audit 2026-09-11, W0-3 second half). Any
 * request that turns a drape ON — user click, voice, share-URL restore —
 * turns the other enabled drapes OFF. The most recent request wins; a share
 * link naming several drapes ends with the last one restored.
 *
 * Off-requests never cascade, so the disables issued here cannot re-enter.
 * While compare is on, its two sides are exempt from each other (`exempt`), never from a third drape.
 *
 * A disable carries the origin of the request that caused it: an explicit
 * click turns the old drape off explicitly, so it leaves the saved state and
 * the share link; a passive restore stays passive and writes neither.
 *
 * A visitor's own request (a click, voice or tool: isExplicitLayerStateOrigin) that turned others off is reported to `onReplaced({ on, off })`, so the
 * page can say so: silently, three clicks left one layer on and "1 on" (critic 2026-12-05). A restore says nothing.
 */
export function installDrapeExclusivity(dataManager, drapeIds, { exempt = () => null, onReplaced = () => {} } = {}) {
  const ids = new Set(drapeIds);
  if (typeof dataManager?.subscribeVisibilityRequests !== 'function') {
    throw new Error('installDrapeExclusivity: dataManager lacks subscribeVisibilityRequests');
  }
  return dataManager.subscribeVisibilityRequests((change) => {
    if (change?.type !== 'visibility-requested' || !change.enabled || !ids.has(change.layerId)) return;
    const pair = exempt();
    const keep = pair && pair.includes(change.layerId) ? new Set(pair) : null;
    const off = [];
    for (const other of ids) {
      if (other === change.layerId || keep?.has(other)) continue;
      if (dataManager.isEffectivelyEnabled?.(other) ?? dataManager.isEnabled(other)) {
        dataManager.setEnabled(other, false, { origin: change.origin });
        off.push(other);
      }
    }
    // A request for a compare side is compare's own doing (a share link's cmp= restore enables with origin 'user' so
    // it persists; choosing a side retires the old one): nothing to explain (review #209). A third drape that ends
    // compare is the visitor's, and is reported.
    if (off.length && !keep && isExplicitLayerStateOrigin(change.origin)) onReplaced({ on: change.layerId, off });
  });
}

/** The sentence for `onReplaced`: what went off, why, and the way to see two at once. */
export function replacedNotice(offNames) {
  const names = offNames.filter(Boolean);
  if (!names.length) throw new Error('replacedNotice: no layer names');
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${list} ${names.length === 1 ? 'is' : 'are'} off now: map layers show one at a time. Compare puts two side by side.`;
}
