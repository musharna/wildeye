import * as Cesium from "cesium";
import { setStackedImagery } from "./rasterDrape.js";
import { createTilePixelReader, tilePixel } from "./gibsReadout.js";
import { decodePng } from "./pngDecode.js";

/**
 * Land cover at 10 m, one map a year 2017–2025 (Impact Observatory, Microsoft and Esri; Karra et al. 2021, IGARSS
 * 4704–4707, doi:10.1109/IGARSS47720.2021.9553499), drawn live from Esri's image service: it has no tile cache, so
 * each tile is an exportImage of the tile's web-mercator box for the year, in the service's own nine colours, and
 * nothing is re-hosted (grill_wildeye_esri_lulc_2026-10-26). On the time bar: the year shown is the year scrubbed
 * to, the newest year when live or later. Below MAJORITY_BELOW_LEVEL each tile pixel is the service's majority class
 * under it, drawn only where the nearest 10 m cell has data (see lulcTileUrl, lulcMaskUrl); from there in, one nearest
 * 10 m cell. A point readout decodes the pixel of the finest
 * tile, the same request the drape made, against the published palette (both resamplings return a class code, so
 * every opaque pixel is one class); the service's getSamples is not used because a point with no data and a bad
 * request both answer 400.
 */
export const FIRST_YEAR = 2017;
export const LAST_YEAR = 2025;
export const TILE_SIZE = 256;
export const MAX_LEVEL = 14; // 256 px at z14 ≈ 9.6 m at the equator, the data's 10 m
export const TILE_FAILURE_LIMIT = 8;
// z13 is 19 m a pixel at the equator, under two 10 m cells across: from here in, majority and nearest agreed on 99.6% (z13) and
// 100% (z14) of a Des Moines tile's pixels (2026-12-08), so the close view and the readout stay one 10 m cell each
export const MAJORITY_BELOW_LEVEL = 13;
export const SERVICE =
  "https://ic.imagery1.arcgis.com/arcgis/rest/services/Sentinel2_10m_LandCover/ImageServer";
const SOURCE = "Impact Observatory, Microsoft and Esri";
// The service's legend for its Cartographic Renderer, read 2026-10-26 (value = the class code in the raster)
export const CLASSES = Object.freeze([
  { value: 1, label: "Water", rgb: [26, 91, 171] },
  { value: 2, label: "Trees", rgb: [53, 130, 33] },
  { value: 4, label: "Flooded vegetation", rgb: [135, 209, 158] },
  { value: 5, label: "Crops", rgb: [255, 219, 92] },
  { value: 7, label: "Built area", rgb: [237, 2, 42] },
  { value: 8, label: "Bare ground", rgb: [237, 233, 228] },
  { value: 9, label: "Snow or ice", rgb: [242, 250, 255] },
  { value: 10, label: "Clouds (no clear view that year)", rgb: [200, 200, 200] },
  { value: 11, label: "Rangeland", rgb: [239, 207, 168] },
]);
export const NONE_TEXT = "No land cover here (sea, or no data)";
/**
 * The source's own error, said where the layer is described, not hidden: from 2023 the service classes a straight-edged block of
 * the Ross Ice Shelf, 180° to 177° W from the shelf front to 80° S, as water (getSamples at 79° S 178.5° W: raw value 1 in 2023
 * and 2025, 9 (snow or ice) in 2017, 2019 and 2021, and 9 at 176.8° W in all five; exportImage shows the block in 2023–2025 and
 * not 2017–2022). Checked 2026-12-08, after a first-visitor critic read it as an app artifact.
 */
const ROSS_NOTE = "Source error: the 2023–2025 maps show a strip of the Ross Ice Shelf at 180° as water.";
const BY_RGB = new Map(CLASSES.map((c) => [c.rgb.join(","), c]));
const HALF = Math.PI * 6378137; // web-mercator half-width, m

/** The year drawn for a time-bar instant: null before 2017 (nothing to draw), the newest year when live or later. */
export function yearFor(iso) {
  if (!iso) return LAST_YEAR;
  const y = new Date(iso).getUTCFullYear();
  if (!Number.isFinite(y)) throw new Error(`land cover: not a date: ${iso}`);
  if (y < FIRST_YEAR) return null;
  return Math.min(y, LAST_YEAR);
}

/** The tile's web-mercator box [west, south, east, north] in metres (EPSG:3857), as Cesium's WebMercatorTilingScheme cuts it. */
export function tileBox(z, x, y) {
  const size = (2 * HALF) / 2 ** z;
  return [-HALF + x * size, HALF - (y + 1) * size, -HALF + (x + 1) * size, HALF - y * size];
}

export function lulcTileUrl(z, x, y, year) {
  return exportUrl(z, x, y, year, z < MAJORITY_BELOW_LEVEL);
}

function exportUrl(z, x, y, year, majority) {
  const time = Date.UTC(year, 6, 1); // mid-year: inside the one raster tagged with that Year
  // No renderingRule: the service's default draws its Cartographic Renderer pixel for pixel (checked 2026-10-26 on
  // 192 sampled level-14 tiles and at zooms 1, 5, 9 and 14 in docs/analysis/esri_lulc_drawn_vs_source.md), and a JSON rule cannot get through Cesium, whose
  // Resource turns %7B/%7D back into braces that the service refuses with a 400 and no CORS header. A changed
  // default would read as an unrecognised colour, never as a wrong class: decodeLulcPixel does not snap.
  // Zoomed out, the service's default nearest resampling drew one 10 m cell per tile pixel, a speckle (z1: 42% of land pixels
  // differ from the one beside them). RSP_Majority returns the most common class among the cells with data under each pixel,
  // still a class code in the same palette (z1: 12% differ; checked 2026-12-08). Cells with no data do not count, so alone it
  // drew a whole pixel of water over open sea wherever an island or reef had a little sea classed water: see lulcMaskUrl.
  return (
    `${SERVICE}/exportImage?bbox=${tileBox(z, x, y).join(",")}&bboxSR=3857&imageSR=3857` +
    `&size=${TILE_SIZE},${TILE_SIZE}&format=png32&time=${time}${majority ? "&interpolation=RSP_Majority" : ""}&f=image`
  );
}

/**
 * The tile's footprint where it is drawn by majority: the same box, nearest, whose clear pixels (no data under the pixel's
 * center) clear the majority tile's (loadLulcTile). Majority skips cells with no data, so over open sea a pixel with any
 * island or reef cell drew Water: blue squares tens of km wide off Somalia, Baja and the Seychelles (critic 2026-12-08). Masked,
 * the drawn footprint is nearest's, as before majority, and each drawn pixel keeps its majority class. Measured 2026-12-08 on
 * three z3-size boxes (Indian Ocean, Hudson Bay, Baja): majority drew 1228, 2147 and 1395 pixels nearest left clear, all but 2
 * of them Water; nearest drew no pixel majority left clear. Null from MAJORITY_BELOW_LEVEL in, where the tile is nearest already.
 */
export function lulcMaskUrl(z, x, y, year) {
  if (z >= MAJORITY_BELOW_LEVEL) return null;
  return exportUrl(z, x, y, year, false);
}

/** One tile pixel → a class, none (transparent) or an unrecognised colour (named, never snapped). */
export function decodeLulcPixel(rgba) {
  if (rgba[3] === 0) return { kind: "none" };
  const c = rgba[3] === 255 ? BY_RGB.get(rgba.slice(0, 3).join(",")) : undefined;
  return c ? { kind: "class", ...c } : { kind: "unknown", rgba };
}

/**
 * Nearest-pixel drawing: the classes are categories, and a filtered blend of a class and the transparent pixels around it is
 * neither. Blended, the snow edge at 80° S (the data's UTM grid ends there) drew a dark ring round the South Pole and every coast
 * a dark outline (critic 2026-12-05; the same halo gibsLayer.js avoids for OPERA, 2026-10-24). Nearest alone left a fainter ring:
 * Cesium reprojects imagery for the globe tiles that reach past 85.05° with its own linear sampler, so the tiles are also bled
 * (bleedEdges) before they are drawn.
 */
export const LULC_LAYER_OPTIONS = Object.freeze({
  minificationFilter: Cesium.TextureMinificationFilter.NEAREST,
  magnificationFilter: Cesium.TextureMagnificationFilter.NEAREST,
});

/**
 * Each transparent pixel beside a class takes that class's colour, keeping alpha 0, so any filtered blend at the edge mixes the class
 * with a clear copy of itself, never with black. Alpha is untouched: what is drawn, and what the readout reads, stay the same. In place.
 */
export function bleedEdges(data, width, height) {
  const opaque = (x, y) => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] !== 0;
  const fill = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (opaque(x, y)) continue;
      for (const [dx, dy] of [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        if (!opaque(x + dx, y + dy)) continue;
        fill.push([(y * width + x) * 4, ((y + dy) * width + x + dx) * 4]);
        break;
      }
    }
  }
  for (const [to, from] of fill) { data[to] = data[from]; data[to + 1] = data[from + 1]; data[to + 2] = data[from + 2]; }
  return data;
}

/** Clears each pixel of `data` (RGBA, in place) where `mask` (RGBA, same size) is clear: the majority tile cut to nearest's footprint. */
export function clearWhereMaskClear(data, mask) {
  if (data.length !== mask.length) throw new Error(`land cover: mask is ${mask.length} bytes, tile ${data.length}`);
  for (let i = 3; i < data.length; i += 4) {
    if (mask[i] === 0) data[i - 3] = data[i - 2] = data[i - 1] = data[i] = 0;
  }
  return data;
}

/**
 * A tile as Cesium's raw-texture image ({ internalFormat, width, height, bufferView }): decoded here, so its colours are not
 * premultiplied, cut to the mask tile's footprint when there is one (lulcMaskUrl), and bled.
 */
export async function loadLulcTile(url, maskUrl = null, fetchBytes = (u) => Cesium.Resource.createIfNeeded(u).fetchArrayBuffer()) {
  const decode = async (u) => decodePng(new Uint8Array(await fetchBytes(u)));
  const [{ width, height, data }, mask] = await Promise.all([decode(url), maskUrl ? decode(maskUrl) : null]);
  if (mask) clearWhereMaskClear(data, mask.data);
  return { internalFormat: Cesium.PixelFormat.RGBA, width, height, bufferView: bleedEdges(data, width, height) };
}

export function createEsriLulcLayer({
  id = "esri-lulc",
  name = "Land cover 10 m (Esri/Impact Observatory, yearly)",
  icon = "🧭",
  providerFor = (requestImage) => {
    const provider = new Cesium.UrlTemplateImageryProvider({
      url: `${SERVICE}/exportImage`,
      tileWidth: TILE_SIZE,
      tileHeight: TILE_SIZE,
      maximumLevel: MAX_LEVEL,
      credit: SOURCE,
    });
    provider.requestImage = requestImage;
    return provider;
  },
  loadImage = (provider, url, maskUrl) => loadLulcTile(url, maskUrl),
  imageryLayerFor = (provider, options) => new Cesium.ImageryLayer(provider, options),
  stack = setStackedImagery,
  readTilePixel = createTilePixelReader(),
  zrank = 14,
} = {}) {
  let _viewer = null,
    _imagery = null,
    _drawnYear = null,
    _enabled = false,
    _observed = null,
    _lastUpdate = null,
    _lastError = null,
    _tileFailures = 0,
    _generation = 0;

  const drop = () => {
    if (!_imagery || !_viewer) return;
    stack(_viewer.imageryLayers, id, null);
    _viewer.imageryLayers.remove(_imagery, true);
    _imagery = null;
    _drawnYear = null;
  };

  const draw = (year) => {
    if (year === _drawnYear && _imagery) {
      _imagery.show = _enabled;
      return;
    }
    drop();
    _generation += 1;
    _tileFailures = 0;
    if (_lastError === "map tiles failing") _lastError = null;
    const generation = _generation;
    const provider = providerFor((x, y, level) => loadImage(provider, lulcTileUrl(level, x, y, year), lulcMaskUrl(level, x, y, year)));
    provider.errorEvent.addEventListener((tileError) => {
      if (generation !== _generation) return;
      _tileFailures += 1;
      if (_tileFailures === TILE_FAILURE_LIMIT) {
        _lastError = "map tiles failing";
        console.error(`[Data:${id}] Esri land cover tiles failing`, { year, error: tileError?.error ?? tileError });
      }
    });
    _imagery = imageryLayerFor(provider, LULC_LAYER_OPTIONS);
    _imagery.show = _enabled;
    _viewer.imageryLayers.add(_imagery);
    stack(_viewer.imageryLayers, id, _imagery, zrank);
    _drawnYear = year;
  };

  const apply = () => {
    const year = yearFor(_observed);
    if (year === null) {
      if (_imagery) _imagery.show = false;
      _lastError = `no land cover is mapped before ${FIRST_YEAR} (shown: ${String(_observed).slice(0, 10)})`;
      return;
    }
    if (_lastError?.startsWith("no land cover")) _lastError = null;
    draw(year);
  };

  return {
    id,
    name,
    icon,
    source: `${SOURCE} via Esri · data CC BY 4.0`,
    updateInterval: 24 * 3600000,
    init(viewer) {
      _viewer = viewer;
    },
    enable() {
      _enabled = true;
      if (_imagery) _imagery.show = yearFor(_observed) !== null;
    },
    disable() {
      _enabled = false;
      if (_imagery) _imagery.show = false;
    },
    async update() {
      if (!_viewer) return false;
      // Cesium never re-requests a failed tile; a fresh provider is the retry
      if (_lastError === "map tiles failing") drop();
      apply();
      _lastUpdate = Date.now();
      return true;
    },
    async setObservedTime(iso) {
      _observed = iso || null;
      if (_viewer) apply();
      return true;
    },
    /** Yearly: the time bar names a year, not an hour (observedTime.js labelUnit). */
    timeUnit: "year",
    getObservedExtent() {
      return { startMs: Date.UTC(FIRST_YEAR, 0, 1), endMs: Date.UTC(LAST_YEAR, 11, 31, 23) };
    },
    destroy() {
      drop();
      _viewer = null;
      _enabled = false;
      _observed = null;
    },
    getRowControls() {
      const legend = CLASSES.map((c) => ({ label: c.label, color: `rgb(${c.rgb.join(",")})`, count: null }));
      legend.push({
        label: `One map a year, ${FIRST_YEAR}–${LAST_YEAR}; none south of 80° S. Zoomed out, each pixel shows the most common class under it. ${ROSS_NOTE} · Impact Observatory, Microsoft, Esri; data CC BY 4.0`,
        color: "transparent",
        count: null,
      });
      return { chips: [], legend };
    },
    /** The class at a point, from the finest tile of the year shown; null when off. */
    async readoutAt(lat, lon) {
      if (!_enabled) return null;
      const row = (status, extra = {}) => ({ id, name, icon, status, text: null, date: null, ...extra });
      const year = yearFor(_observed);
      if (year === null) return row("outside");
      const t = tilePixel(lat, lon, MAX_LEVEL, TILE_SIZE);
      if (!t) return row("outside");
      const url = lulcTileUrl(MAX_LEVEL, t.x, t.y, year);
      let pixel;
      try {
        pixel = await readTilePixel(url, t.px, t.py);
      } catch (e) {
        console.error(`[Data:${id}] readout failed`, { lat, lon, url, error: e });
        return row("error", { error: e?.message || String(e) });
      }
      const v = decodeLulcPixel(pixel.rgba);
      if (v.kind === "none") return row("class", { text: NONE_TEXT, date: String(year) });
      if (v.kind === "unknown") return row("error", { error: `unrecognised pixel ${v.rgba.join(",")}` });
      return row("class", { text: v.label, date: String(year) });
    },
    getStats() {
      const year = yearFor(_observed);
      return { count: 1, lastUpdate: _lastUpdate, error: _lastError, time: year === null ? null : String(year), observed: _observed };
    },
  };
}

export const esriLulcLayer = createEsriLulcLayer();
