import * as Cesium from "cesium";
import { MERCATOR_LIMIT } from "./gibsReadout.js";

/**
 * Web Mercator tiles end at 85.05° N and S, so an opaque class drape (MODIS land cover paints the sea as its water class) stops short
 * of the poles, and the basemap's smeared polar pixels showed through as a dark disk over the Arctic (critic 2026-12-05). A drape that
 * is opaque at its top or bottom edge gets a cap there, filled with the colour its own level-0 tile has along that edge, drawn with the
 * drape and on the drape's side of a Compare split (rasterDrape.js restacks a `${id}#cap-…` entry with its drape's split).
 */
// the exact limit, atan(sinh(π)), not a truncated decimal (LESSONS: a truncated one called a sliver of the map outside)
export const MERCATOR_MAX_LAT = MERCATOR_LIMIT;
const RECTS = { n: [-180, MERCATOR_MAX_LAT, 180, 90], s: [-180, -90, 180, -MERCATOR_MAX_LAT] };

/** The colour a row of RGBA samples is: the most common opaque one, when at least 3/4 are opaque and it is half of them; else null. */
export function rowColour(samples) {
  const opaque = samples.filter((p) => p[3] === 255);
  if (opaque.length * 4 < samples.length * 3) return null;
  const counts = new Map();
  for (const p of opaque) {
    const k = p.slice(0, 3).join(",");
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const [k, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return n * 2 >= samples.length ? [...k.split(",").map(Number), 255] : null;
}

/** The colours along the top and bottom rows of a level-0 tile: `{ n, s }`, each an RGBA array or null (a transparent edge needs no cap). */
export async function edgeColours(readPixel, z0Url, { size = 256, samples = 16 } = {}) {
  const xs = Array.from({ length: samples }, (_, i) => Math.floor(((i + 0.5) * size) / samples));
  const row = (y) => Promise.all(xs.map(async (x) => (await readPixel(z0Url, x, y)).rgba));
  const [top, bottom] = await Promise.all([row(0), row(size - 1)]);
  return { n: rowColour(top), s: rowColour(bottom) };
}

function capLayerDefault(rgba, [w, s, e, n]) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = `rgb(${rgba[0]},${rgba[1]},${rgba[2]})`;
  ctx.fillRect(0, 0, 1, 1);
  const provider = new Cesium.SingleTileImageryProvider({
    url: canvas.toDataURL(),
    rectangle: Cesium.Rectangle.fromDegrees(w, s, e, n),
    tileWidth: 1,
    tileHeight: 1,
  });
  return new Cesium.ImageryLayer(provider, { alpha: 1 });
}

/** The caps of drape `id`: `set({n, s})` draws them (replacing any), `setShow(v)` follows the drape, `drop()` removes them. */
export function createPolarCaps({ imageryLayers, stack, id, zrank, layerFor = capLayerDefault }) {
  let caps = [];
  let shown = false;
  const drop = () => {
    for (const c of caps) {
      stack(imageryLayers, c.stackId, null);
      imageryLayers.remove(c.layer, true);
    }
    caps = [];
  };
  return {
    set(colours) {
      drop();
      for (const key of ["n", "s"]) {
        if (!colours?.[key]) continue;
        const layer = layerFor(colours[key], RECTS[key]);
        layer.show = shown;
        imageryLayers.add(layer);
        const stackId = `${id}#cap-${key}`;
        stack(imageryLayers, stackId, layer, zrank);
        caps.push({ stackId, layer });
      }
    },
    setShow(v) {
      shown = v;
      for (const c of caps) c.layer.show = v;
    },
    drop,
    count: () => caps.length,
  };
}
