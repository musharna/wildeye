/**
 * gibsUpstream.mjs — which qa-gibs failures are NASA's, not the site's (#174, #185).
 * GIBS answers the same tile inconsistently (probe 2026-11-21, open-Atlantic empty tile: 17 of 26 right, 5 HTTP 500,
 * 4 a different image the decoder cannot read), in bursts longer than the layer's own retries (tileRetry.js). The site
 * already shows such a tile as an error, never as a wrong value. The check reads again; only a 5xx that outlasts every
 * read, or a few 5xx tiles, is NASA's. A wrong value, a persistent decode error or any other status still fails.
 */

const HTTP_5XX = /^GIBS tile HTTP 5\d\d$/;
const UNREADABLE = /^PNG colour type \d+ with a tRNS colour key is not supported$/;
// Chrome's word for a fetch that threw: GIBS sends some 500s with no CORS header (probe 2026-10-24), and the reader
// (gibsReadout.js) does not retry a thrown fetch. Re-read, never NASA's at the end: the runner's own network says it too.
const FETCH_THREW = /^Failed to fetch$/;
export const READ_TRIES = 4;
export const REREAD_MS = 10000;
export const UPSTREAM_TILE_SHARE = 0.1;

/** A readout row (gibsLayer.js readoutAt) worth reading again: an error NASA's answer can cause. */
export const shouldReread = (r) => r?.status === "error" && [HTTP_5XX, UNREADABLE, FETCH_THREW].some((re) => re.test(r.error ?? ""));

const matches = (want, r) =>
  r?.status === want.status && (want.text === undefined || r.text === want.text) && (want.date === undefined || r.date === want.date);

/** `reads`: every readout of one point, in order. ok when the last is right, or when every read was a GIBS 5xx. */
export function judgeReadout(want, reads) {
  const last = reads.at(-1);
  if (matches(want, last)) return { ok: true, upstream: reads.length > 1 };
  const all5xx = reads.length > 0 && reads.every((r) => r?.status === "error" && HTTP_5XX.test(r.error ?? ""));
  return { ok: all5xx, upstream: all5xx };
}

/** `last`: tile URL → its last HTTP status. 5xx tiles up to UPSTREAM_TILE_SHARE of them are NASA's; anything else fails. */
export function judgeTiles(last) {
  const bad = [...last].filter(([, s]) => s !== 200);
  const upstream = bad.filter(([, s]) => s >= 500 && s <= 599);
  const ok = last.size > 0 && bad.length === upstream.length && upstream.length <= UPSTREAM_TILE_SHARE * last.size;
  return { ok, bad, upstream };
}
