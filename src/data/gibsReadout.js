/**
 * Reading a NASA GIBS layer's value at a point (grill A13/A14, stage 3). GIBS tiles are palette PNGs:
 * every opaque pixel is exactly one colour-map entry and no two entries share a colour (probe
 * 2026-09-23), so a value is an exact lookup of one pixel of the raw tile — never of the rendered
 * globe, which is alpha-blended and filtered. An unknown colour is named, never snapped to a neighbour.
 */
import { decodePng } from "./pngDecode.js";
import { TILE_RETRIES, TILE_RETRY_MS, worthRetrying } from "./tileRetry.js";

// atan(sinh(π)), not a truncated decimal: 85.0511287798 called a sliver of the map "outside"
export const MERCATOR_LIMIT = (Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI;
const WIDE = 10; // a bin wider than 10× the median is shown as a bound or a range, not a midpoint

/** Web-mercator tile and pixel under a point (`TILE`-px tiles: 256 for GIBS, 512 for GFW); null beyond the mercator limit. */
export function tilePixel(lat, lon, z, TILE = 256) {
  if (!(Math.abs(lat) <= MERCATOR_LIMIT)) return null;
  const n = 2 ** z;
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  const fx = ((wrapped + 180) / 360) * n;
  const fy =
    ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
  // A point on the map's south edge has fy = n exactly: it belongs to the last row and pixel, as in
  // Cesium's WebMercatorTilingScheme, not to a row that does not exist.
  const gx = Math.min(Math.floor(fx * TILE), n * TILE - 1),
    gy = Math.min(Math.floor(fy * TILE), n * TILE - 1);
  const x = Math.floor(gx / TILE),
    y = Math.floor(gy / TILE);
  return { x, y, px: gx - x * TILE, py: gy - y * TILE };
}

/** The tile URL (a `{z}/{y}/{x}` template) and pixel for a point at zoom `z`. */
export function gibsTileRequest(template, z, lat, lon, tileSize = 256) {
  const t = tilePixel(lat, lon, z, tileSize);
  if (!t) return null;
  const url = template
    .replace("{z}", String(z))
    .replace("{y}", String(t.y))
    .replace("{x}", String(t.x));
  return { url, px: t.px, py: t.py };
}

const tables = new WeakMap();
function tableOf(entry) {
  let t = tables.get(entry);
  if (t) return t;
  const classes = new Map(
    (entry.classes || []).map((c) => [c.rgb.join(","), c.label]),
  );
  const decode = entry.decode || [];
  const values = new Map(decode.map((e, i) => [e.slice(0, 3).join(","), i]));
  // an exact value ([v], lo = hi) has no width: it sets no precision and is printed as itself
  const widths = decode
    .filter((e) => e[3] !== null && e[4] !== null && e[4] > e[3])
    .map((e) => e[4] - e[3])
    .sort((a, b) => a - b);
  const median = widths.length ? widths[Math.floor(widths.length / 2)] : 1;
  t = {
    classes,
    values,
    // colours the colour map only ever declares transparent (pipeline/gibs.py): no data even when a tile is opaque
    noData: new Set((entry.noData || []).map((c) => c.join(","))),
    median,
    // from the half-width, so the midpoint of every bin prints inside it (review I1: [12,13) printed as 13)
    decimals: Math.max(0, Math.ceil(-Math.log10(median / 2))),
  };
  tables.set(entry, t);
  return t;
}

const isKelvin = (entry) => entry.ramp?.unit?.trim() === "K";

/** A value interval as text: the midpoint at the table's precision; a wide or open bin as a bound. */
export function formatValue(entry, lo, hi) {
  const t = tableOf(entry);
  const k = isKelvin(entry);
  const show = (v) => (k ? v - 273.15 : v).toFixed(t.decimals);
  const unit = k ? " °C" : entry.ramp?.unit || "";
  const decode = entry.decode || [];
  const first = decode[0],
    last = decode[decode.length - 1];
  const wide = hi === null || lo === null || hi - lo > WIDE * t.median;
  let text;
  if (lo !== null && lo === hi) text = String(k ? lo - 273.15 : lo);
  else if (!wide) text = show((lo + hi) / 2);
  else if (hi === null || (last && last[3] === lo)) text = `≥ ${show(lo)}`;
  else if (lo === null || (first && first[4] === hi)) text = `< ${show(hi)}`;
  else text = `${show(lo)} – ${show(hi)}`;
  return `${text}${unit}`;
}

/** One RGBA pixel of a GIBS tile → class, value, no data, or an unknown colour (named, never snapped). */
export function decodePixel(entry, [r, g, b, a]) {
  if (a === 0) return { kind: "nodata" };
  const key = `${r},${g},${b}`;
  const t = tableOf(entry);
  if (t.classes.has(key)) return { kind: "class", label: t.classes.get(key) };
  if (t.values.has(key)) {
    const [, , , lo, hi] = entry.decode[t.values.get(key)];
    return { kind: "value", lo, hi, text: formatValue(entry, lo, hi) };
  }
  if (t.noData.has(key)) return { kind: "nodata" };
  return { kind: "unknown", rgb: [r, g, b] };
}

/** Default: the PNG's own bytes, decoded exactly (a 2D canvas rounds every semi-transparent pixel's colour). */
async function decodeImageDefault(blob) {
  return decodePng(new Uint8Array(await blob.arrayBuffer()));
}

/**
 * `read(url, px, py, {reject}) → {rgba, timeActual}`: one fetch per tile URL (LRU of `cacheSize`); a failed fetch
 * is not cached, so the next click retries. `timeActual` is GIBS's `layer-time-actual` date, if sent.
 * `reject(image)` returns why a decoded tile is not to be trusted (or null): that tile fails like a fetch does.
 * A failure `worth(status)` calls worth retrying (a 5xx by default) is asked again up to TILE_RETRIES times, `wait(ms)`
 * apart (tileRetry.js). A fetch that throws is a failure with no status, asked again the same way: GIBS sends some 500s
 * without a CORS header, which the browser reports only as "Failed to fetch" (seen 2026-12-04). It ends in that error.
 */
export function createTilePixelReader({
  fetchImpl = (u) => fetch(u),
  decodeImage = decodeImageDefault,
  cacheSize = 32,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  worth = worthRetrying,
} = {}) {
  const cache = new Map();
  const get = (url) =>
    Promise.resolve()
      .then(() => fetchImpl(url))
      .catch((error) => {
      if (error?.name === "AbortError") throw error; // a caller's abort is an answer, not a failure
      return { ok: false, status: undefined, thrown: error };
    });
  const load = async (url, reject) => {
    let res = await get(url);
    for (let tries = 0; !res.ok && worth(res.status) && tries < TILE_RETRIES; tries += 1) {
      await wait(TILE_RETRY_MS);
      res = await get(url);
    }
    if (res.thrown) throw res.thrown;
    if (!res.ok) throw Object.assign(new Error(`GIBS tile HTTP ${res.status}`), { status: res.status });
    const image = await decodeImage(await res.blob());
    const why = reject?.(image);
    if (why) throw new Error(why);
    const actual = res.headers.get("layer-time-actual");
    return { image, timeActual: actual ? String(actual).slice(0, 10) : null };
  };
  return async function read(url, px, py, { reject } = {}) {
    let p = cache.get(url);
    if (p) cache.delete(url);
    else p = load(url, reject);
    cache.set(url, p);
    while (cache.size > cacheSize) cache.delete(cache.keys().next().value);
    let tile;
    try {
      tile = await p;
    } catch (error) {
      if (cache.get(url) === p) cache.delete(url);
      throw error;
    }
    const i = (py * tile.image.width + px) * 4;
    return {
      rgba: Array.from(tile.image.data.slice(i, i + 4)),
      timeActual: tile.timeActual,
    };
  };
}
