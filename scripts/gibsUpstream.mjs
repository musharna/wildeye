/**
 * gibsUpstream.mjs — which qa-gibs failures are NASA's, not the site's (#174, #185).
 * GIBS answers the same tile inconsistently (probe 2026-11-21, open-Atlantic empty tile: 17 of 26 right, 5 HTTP 500,
 * 4 a different image the decoder cannot read), in bursts longer than the layer's own retries (tileRetry.js). The site
 * already shows such a tile as an error, never as a wrong value. The check reads again; only a 5xx that outlasts every
 * read, or a few 5xx tiles, is NASA's. A wrong value, any other error that every read meets (a corrupt or unreadable
 * tile may be the site's own decoder or discard rule) or any other tile status still fails. Every readout error is
 * re-read but "not loaded": the others all come from the bytes GIBS sent (gibsReadout.js, pngDecode.js, gibsLayer.js).
 */

const HTTP_5XX = /^GIBS tile HTTP 5\d\d$/;
// readoutAt's only error that no answer from GIBS can cause (the layer has no manifest entry or date yet)
const NOT_LOADED = / not loaded$/;
export const READ_TRIES = 4;
export const REREAD_MS = 10000;
export const UPSTREAM_TILE_SHARE = 0.1;

/** A readout row (gibsLayer.js readoutAt) worth reading again: any error but "not loaded" comes from what GIBS sent. */
export const shouldReread = (r) => r?.status === "error" && !NOT_LOADED.test(r.error ?? "");

const matches = (want, r) =>
  r?.status === want.status && (want.text === undefined || r.text === want.text) && (want.date === undefined || r.date === want.date);

const is5xx = (r) => r?.status === "error" && HTTP_5XX.test(r.error ?? "");

/**
 * `reads`: every readout of one point, in order. ok when the last is right, or when every read was a GIBS 5xx.
 * `upstream` names NASA only where NASA said so: every failed read a 5xx. A read that failed some other way and then
 * came right passes unnamed, since a flaky runner or page fails like that too (review #187).
 */
export function judgeReadout(want, reads) {
  const last = reads.at(-1);
  const earlier = reads.slice(0, -1);
  if (matches(want, last)) return { ok: true, upstream: earlier.length > 0 && earlier.every(is5xx) };
  const all5xx = reads.length > 0 && reads.every(is5xx);
  return { ok: all5xx, upstream: all5xx };
}

/** `last`: tile URL → its last HTTP status. 5xx tiles up to UPSTREAM_TILE_SHARE of them are NASA's; anything else fails. */
export function judgeTiles(last) {
  const bad = [...last].filter(([, s]) => s !== 200);
  const upstream = bad.filter(([, s]) => s >= 500 && s <= 599);
  const ok = last.size > 0 && bad.length === upstream.length && upstream.length <= UPSTREAM_TILE_SHARE * last.size;
  return { ok, bad, upstream };
}
