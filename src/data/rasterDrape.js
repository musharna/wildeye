import * as Cesium from 'cesium';
import { extentFromTimes } from './observedExtent.js';
import { decodePng } from './pngDecode.js';

/**
 * Generic single-image drape layer driven by public/data/rasters.json
 * (written by pipeline/raster.py). One ImageryLayer per product; the new
 * image is fully loaded before the old one is removed.
 */
const MANIFEST_URL = 'data/rasters.json';

/**
 * Deterministic stacking for drapes. Every drape ImageryLayer is appended on top
 * of whatever was there, so the order used to depend on which fetch finished
 * last (panel audit 2026-09-11). Registered drapes are re-added in `zrank`
 * order after each change: continuous fields (SST, chlorophyll) low, class
 * overlays (bleaching alerts) high, ties broken by id.
 */
const _stack = new Map(); // id → { layer, zrank }
// id → Cesium.SplitDirection (-1 left, 1 right). Kept apart from the layer because every drape
// rebuilds its ImageryLayer on a new date or frame; restack re-applies it to whatever layer is current.
const _split = new Map();
const _restackListeners = new Set();
export function restackDrapes(imageryLayers) {
  const order = [..._stack.entries()].sort(([ia, a], [ib, b]) => (a.zrank - b.zrank) || (ia < ib ? -1 : 1));
  for (const [, e] of order) if (imageryLayers.contains?.(e.layer) ?? true) imageryLayers.remove(e.layer, false);
  for (const [id, e] of order) {
    // a drape's polar cap (`${id}#cap-n`, polarCaps.js) takes its drape's side of the split
    e.layer.splitDirection = _split.get(id) ?? _split.get(id.split('#')[0]) ?? Cesium.SplitDirection.NONE;
    imageryLayers.add(e.layer);
  }
  // A microtask, not now: both callers record what they are showing (date, frame) just after this returns.
  if (_restackListeners.size) queueMicrotask(() => { for (const fn of _restackListeners) fn(); });
  return order.map(([id]) => id);
}
export function _drapeStackForTest() { return _stack; }
/** Put a non-drape ImageryLayer into the shared stack at `zrank` (or take it out with null), then restack. */
export function setStackedImagery(imageryLayers, id, layer, zrank = 50) {
  if (layer) _stack.set(id, { layer, zrank });
  else _stack.delete(id);
  return restackDrapes(imageryLayers);
}
/** Draw drape `id` on one side of the split only (Cesium.SplitDirection; 0 = whole globe). */
export function setDrapeSplit(imageryLayers, id, direction) {
  if (direction) _split.set(id, direction);
  else _split.delete(id);
  return restackDrapes(imageryLayers);
}
/** What the globe is drawing, per stacked drape: the split and opacity read off the live ImageryLayer. */
export function drapeStackState(imageryLayers) {
  return [..._stack.entries()].map(([id, e]) => ({
    id,
    splitDirection: e.layer.splitDirection ?? 0,
    alpha: e.layer.alpha ?? 1,
    onGlobe: Boolean(imageryLayers.contains?.(e.layer)),
  }));
}
/** Run `fn` after every restack (a drape changed image, split or order). Returns unsubscribe. */
export function onDrapeRestack(fn) {
  _restackListeners.add(fn);
  return () => _restackListeners.delete(fn);
}

const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;
/** A value at two significant figures, as text ("0.54", "1.3", "5"). */
const sig2 = (v) => String(Number(v.toPrecision(2)));

/**
 * The value at position `t` (0..1) along a manifest ramp: linear between min and max, or evenly spaced in
 * log10 when `ramp.log` (pipeline/raster.py ramp_rgba draws the same mapping).
 */
export function rampValue(t, ramp) {
  if (ramp.log) return ramp.min * (ramp.max / ramp.min) ** t;
  return ramp.min + t * (ramp.max - ramp.min);
}

/**
 * Where an RGB colour lies along a ramp's stops, as `t` in 0..1: the closest point on the polyline through the
 * stops. A pixel rendered by ramp_rgba is that point rounded to 8 bits, so it is within one level per channel;
 * a colour further off is not a ramp colour and gives null rather than the nearest value.
 */
export function rampPosition(c, stops, tolerance = 1) {
  const n = stops.length;
  let best = null;
  for (let i = 0; i < n - 1; i++) {
    const a = stops[i], b = stops[i + 1];
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const f = dd ? Math.min(1, Math.max(0, ((c[0] - a[0]) * d[0] + (c[1] - a[1]) * d[1] + (c[2] - a[2]) * d[2]) / dd)) : 0;
    const off = Math.max(...[0, 1, 2].map((k) => Math.abs(c[k] - (a[k] + f * d[k]))));
    if (!best || off < best.off) best = { off, t: (i + f) / (n - 1) };
  }
  return best && best.off <= tolerance ? best.t : null;
}

/**
 * The top of a ramp's bottom colour step: ramp_rgba rounds each channel, so a value draws as the first stop itself
 * until the steepest channel of the first segment has moved half a level.
 */
function bottomStepTop(ramp) {
  const [a, b] = ramp.stops;
  const steep = Math.max(...[0, 1, 2].map((k) => Math.abs(b[k] - a[k])));
  if (!steep) throw new Error(`ramp's first two stops are both ${a.join(',')}: the bottom step has no top`);
  return rampValue(0.5 / steep / (ramp.stops.length - 1), ramp);
}

/**
 * A drape pixel's value as readout text through the manifest ramp; the clamped ends read as bounds. A ramp whose
 * `clear_at_or_below` hides min draws only values above it, so its first stop reads as under the step's top.
 */
export function rampReadoutText(c, ramp) {
  const t = rampPosition(c, ramp.stops);
  if (t === null) return { kind: 'unknown', rgb: [c[0], c[1], c[2]] };
  const unit = ramp.unit || '';
  if (t <= 0 && ramp.clear_at_or_below >= ramp.min) return { kind: 'value', text: `< ${sig2(bottomStepTop(ramp))}${unit}` };
  if (t <= 0) return { kind: 'value', text: `≤ ${ramp.min}${unit}` };
  if (t >= 1) return { kind: 'value', text: `≥ ${ramp.max}${unit}` };
  return { kind: 'value', text: `${sig2(rampValue(t, ramp))}${unit}` };
}

/**
 * The pixel a drape draws at a point: the image spans `bounds` edge to edge, west to east and north to south
 * (the Cesium rectangle the drape is given). Longitude wraps; a point off the image is null.
 */
export function drapePixel(lat, lon, b, width, height) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < b.south || lat > b.north) return null;
  const span = b.east - b.west;
  let x = lon;
  if (span >= 360) x = ((((lon - b.west) % 360) + 360) % 360) + b.west;
  if (x < b.west || x > b.east) return null;
  return {
    px: Math.min(width - 1, Math.floor(((x - b.west) / span) * width)),
    py: Math.min(height - 1, Math.floor(((b.north - lat) / (b.north - b.south)) * height)),
  };
}
/**
 * A drape pixel's class as readout text: the class whose colour it is, exactly. pipeline/raster.py classes_rgba draws
 * code k in classes[k]'s colour, and a hidden class keeps its colour at alpha 0, so `clear` (alpha 0) is matched only
 * against hidden classes and a visible pixel only against visible ones; anything else is not a class colour.
 */
export function classReadoutText(c, classes, clear = false) {
  const hit = classes.find((k) => Boolean(k.hidden) === clear && k.rgb[0] === c[0] && k.rgb[1] === c[1] && k.rgb[2] === c[2]);
  return hit ? { kind: 'value', text: hit.label } : { kind: 'unknown', rgb: [c[0], c[1], c[2]] };
}

/** Legend items (label + colour) from the manifest entry: discrete classes or a continuous ramp. */
export function legendItems(entry) {
  if (!entry) return [];
  if (Array.isArray(entry.classes)) {
    return entry.classes.filter((c) => !c.hidden).map((c) => ({ label: c.label, color: rgb(c.rgb), count: null }));
  }
  if (entry.ramp && Array.isArray(entry.ramp.stops) && entry.ramp.stops.length) {
    const st = entry.ramp.stops, n = st.length, unit = entry.ramp.unit || '';
    const at = (i) => rgb(st[Math.min(n - 1, Math.max(0, i))]);
    const fmt = (v) => `${v}${unit}`;
    const mid = (entry.ramp.min + entry.ramp.max) / 2;
    return [
      { label: fmt(entry.ramp.min), color: at(0), count: null },
      { label: entry.ramp.log ? `${sig2(rampValue(0.5, entry.ramp))}${unit}` : fmt(mid), color: at(Math.floor(n / 2)), count: null },
      { label: fmt(entry.ramp.max), color: at(n - 1), count: null },
    ];
  }
  return entry.legend ? [{ label: entry.legend, color: 'transparent', count: null }] : [];
}

/** Nearest archived frame at or before `isoTime` (pure); null when no history or all frames are later. */
export function frameAtOrBefore(history, isoTime) {
  if (!Array.isArray(history) || !history.length) return null;
  const t = Date.parse(isoTime);
  if (!Number.isFinite(t)) return null;
  let best = null;
  for (const h of history) { const ht = Date.parse(h.time); if (Number.isFinite(ht) && ht <= t && (!best || ht > Date.parse(best.time))) best = h; }
  return best;
}

/** Pick this layer's manifest entry (pure). */
export function pickProduct(manifest, id) {
  const list = manifest?.products;
  if (!Array.isArray(list)) return null;
  return list.find((p) => p && p.id === id) || null;
}

// Every product here is a ramp or a class map: the colour is the datum, so it is drawn opaque where it has data (each PNG is
// alpha 0 where it has none). Drawn at 0.5 over the dark-blue ocean, sea surface temperature's 26 °C orange read as olive
// and matched nothing in its legend (critic 2026-12-05). No alpha option, so a translucent value layer cannot come back.
export function createRasterDrapeLayer({ id, name, icon, source, updateInterval = 3600000, zrank = 50,
  // test seams: node has no WebGL, so tests substitute the provider/layer constructors
  providerFor = (url, rectangle) => Cesium.SingleTileImageryProvider.fromUrl(url, { rectangle }),
  imageryLayerFor = (provider, opts) => new Cesium.ImageryLayer(provider, opts),
  // readout: true adds readoutAt, which inverts the shown frame's pixels through the manifest ramp, or names the class
  // of a classes product. Only for a PNG that pipeline/raster.py drew with ramp_rgba from that ramp (cmems and
  // erddap_grid products) or with classes_rgba from those classes (mhw), not one ERDDAP coloured.
  readout = false,
  decodeImage = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url.split('?')[0]} HTTP ${res.status}`);
    return decodePng(new Uint8Array(await res.arrayBuffer()));
  } }) {
  let _viewer = null;
  let _layer = null;
  let _entry = null;
  let _enabled = false;
  let _lastUpdate = null;
  let _lastError = null;
  let _gen = 0;
  let _observed = null;   // ISO time selected by the shared observed-time selector, or null = latest
  let _shown = null;      // { time, png } currently on the globe
  let _loading = null;    // time of the frame being fetched, until it lands (the label names both)

  const layer = {
    id, name, icon, source, updateInterval,

    init(viewer) { _viewer = viewer; console.log(`[Data:${id}] Initialized`); },
    enable() { _enabled = true; if (_layer) _layer.show = !(_observed && !this._target(_entry || {})); },
    disable() { _enabled = false; if (_layer) _layer.show = false; },

    /** Swap the image on the globe. Resolves false when superseded by a newer call. */
    async _show(frame, entry) {
      const gen = ++_gen;
      const b = entry.bounds;
      _loading = frame.time ?? null;
      let provider;
      try {
        provider = await providerFor(`${frame.png}?t=${frame.time || Date.now()}`,
          Cesium.Rectangle.fromDegrees(b.west, b.south, b.east, b.north));
      } finally {
        if (gen === _gen) _loading = null; // a newer fetch owns the field once it has started
      }
      if (gen !== _gen || !_viewer) return false;
      const il = imageryLayerFor(provider, { alpha: 1 });
      il.show = _enabled;
      if (_layer) { _viewer.imageryLayers.remove(_layer, true); _stack.delete(id); }
      _stack.set(id, { layer: il, zrank: Number.isFinite(entry.zrank) ? entry.zrank : zrank });
      restackDrapes(_viewer.imageryLayers);
      _layer = il; _shown = { time: frame.time, png: frame.png };
      return true;
    },

    /**
     * Which frame to show for the current selection: an archived acquisition, the latest
     * when live, or null when the selected instant precedes every archived acquisition —
     * the drape is then hidden rather than showing newer data under an older time.
     */
    _target(entry) {
      if (_observed) return frameAtOrBefore(entry.history, _observed);
      return { time: entry.time, png: entry.png };
    },

    _applyGap(f) {
      const gap = _observed && !f;
      if (_layer) _layer.show = _enabled && !gap;
      _lastError = gap ? `no ${id} acquisition at or before ${_observed}` : null;
      return gap;
    },

    /** Observed-time hook: null = live/latest. Re-renders only when the target frame changes. */
    /**
     * Shared observed-time hook: the span this layer can serve, read off the acquisitions in its archive history.
     * The bar's domain is the union of these across enabled layers (src/observedTime.js).
     */
    getObservedExtent() {
      return extentFromTimes((_entry?.history || []).map((h) => h.time));
    },

    async setObservedTime(isoTime) {
      _observed = isoTime || null;
      if (!_entry || !_viewer) return false;
      const f = this._target(_entry);
      if (this._applyGap(f)) return true;
      if (_shown && _shown.png === f.png) return true;
      return this._show(f, _entry);
    },
    getHistory() { return _entry?.history ?? []; },
    /** The manifest entry on show (read-only use: product-specific fields such as an outlook's dates). */
    getEntry() { return _entry; },

    async update() {
      if (!_viewer) return false;
      try {
        const res = await fetch(`${MANIFEST_URL}?t=${Date.now()}`);
        if (!res.ok) { _lastError = `rasters.json HTTP ${res.status}`; return false; }
        const entry = pickProduct(await res.json(), id);
        if (!entry || !entry.png || !entry.bounds) { _lastError = `no product ${id} in rasters.json`; return false; }
        _entry = entry;
        const f = this._target(entry);
        if (this._applyGap(f)) { _lastUpdate = Date.now(); return true; }
        if (_shown && _shown.png === f.png && _shown.time === f.time && _layer) {
          _lastUpdate = Date.now(); _lastError = null; return true; // unchanged
        }
        if (!(await this._show(f, entry))) return false;
        _lastUpdate = Date.now(); _lastError = null;
        console.log(`[Data:${id}] Updated: ${f.time}${entry.stale ? ' (stale)' : ''}${_observed ? ' (observed)' : ''}`);
        return true;
      } catch (e) {
        console.warn(`[Data:${id}] update error:`, e);
        _lastError = `${id} load error: ${e?.message || e}`;
        return false;
      }
    },

    destroy(viewer) {
      if (_layer && viewer?.imageryLayers) viewer.imageryLayers.remove(_layer, true);
      _stack.delete(id);
      _layer = null; _entry = null; _viewer = null; _enabled = false; _shown = null; _observed = null; _loading = null;
    },

    getRowControls() {
      const legend = legendItems(_entry);
      if (_entry?.legend && (_entry.classes || _entry.ramp)) legend.push({ label: _entry.legend, color: 'transparent', count: null });
      return { chips: [], legend };
    },

    getStats() {
      return { count: _entry ? 1 : 0, lastUpdate: _lastUpdate, error: _lastError,
        time: _shown?.time ?? _entry?.time ?? null, loadingTime: _loading, latest: _entry?.time ?? null, frames: _entry?.history?.length ?? 0,
        observed: _observed, stale: Boolean(_entry?.stale) };
    },
  };
  if (readout) {
    let image = null; // { key, image } for the frame last read; a failed read is not kept, so the next click retries
    /** The ramp value under a point in the frame the selection shows (WHAT LIVES HERE); null when the layer is off. */
    layer.readoutAt = async (lat, lon) => {
      if (!_enabled) return null;
      const row = (status, extra = {}) => ({ id, name, icon, status, text: null, date: null, ...extra });
      if (!_entry) return row('error', { error: `${id} not loaded` });
      const f = layer._target(_entry);
      if (!f) return row('gap', { observed: _observed });
      const date = String(f.time ?? '').slice(0, 10) || null;
      const at = drapePixel(lat, lon, _entry.bounds, _entry.width, _entry.height);
      if (!at) return row('outside', { date });
      const key = `${f.png}?t=${f.time}`;
      try {
        if (image?.key !== key) image = { key, image: await decodeImage(key) };
        const { width, height, data } = image.image;
        if (width !== _entry.width || height !== _entry.height) {
          const bad = image; image = null;
          throw new Error(`${id} image is ${bad.image.width}×${bad.image.height}, the manifest says ${_entry.width}×${_entry.height}`);
        }
        const i = (at.py * width + at.px) * 4;
        const rgb = [data[i], data[i + 1], data[i + 2]];
        if (Array.isArray(_entry.classes)) {
          const v = classReadoutText(rgb, _entry.classes, data[i + 3] === 0);
          if (v.kind === 'value') return row('value', { date, text: v.text });
          // a clear pixel that is no hidden class is a cell with no value (land); a shown one off the classes is a bug
          if (data[i + 3] === 0) return row('nodata', { date });
          return row('error', { date, error: `colour ${v.rgb.join(',')} is not a class colour` });
        }
        if (data[i + 3] === 0) return row('nodata', { date });
        const v = rampReadoutText(rgb, _entry.ramp);
        if (v.kind === 'unknown') return row('error', { date, error: `colour ${v.rgb.join(',')} is not on the ramp` });
        return row('value', { date, text: v.text });
      } catch (e) {
        console.error(`[Data:${id}] readout failed`, { lat, lon, png: f.png, error: e });
        return row('error', { date, error: e?.message || String(e) });
      }
    };
  }
  return layer;
}

export const crwBleachingLayer = createRasterDrapeLayer({
  id: 'crw-bleaching', name: 'Coral bleaching alert (legacy 0–4 scale)', icon: '🪸', source: 'NOAA Coral Reef Watch', zrank: 90,
});
export const oisstLayer = createRasterDrapeLayer({
  id: 'oisst', name: 'Sea surface temperature', icon: '🌡️', source: 'NOAA OISST v2.1', zrank: 10,
  readout: true,
});
export const chlorALayer = createRasterDrapeLayer({
  id: 'chlor-a', name: 'Chlorophyll-a / algal blooms', icon: '🦠', source: 'Copernicus-GlobColour', zrank: 20,
  readout: true,
});
export const crwDhwLayer = createRasterDrapeLayer({
  id: 'crw-dhw', name: 'Coral heat stress: degree heating weeks', icon: '🪸', source: 'NOAA Coral Reef Watch', zrank: 30,
  readout: true,
});
export const crwHotspotLayer = createRasterDrapeLayer({
  id: 'crw-hotspot', name: 'Coral heat stress: HotSpot', icon: '🔥', source: 'NOAA Coral Reef Watch', zrank: 40,
  readout: true,
});
export const crwSeaIceLayer = createRasterDrapeLayer({
  id: 'crw-seaice', name: 'Sea ice fraction', icon: '🧊', source: 'NOAA Coral Reef Watch', zrank: 25,
  readout: true,
});
export const ndviLayer = createRasterDrapeLayer({
  id: 'ndvi', name: 'Vegetation greenness (NDVI)', icon: '🌿', source: 'NOAA NDVI CDR via NCEI', zrank: 15,
  readout: true,
});
export const soilMoistureLayer = createRasterDrapeLayer({
  id: 'soil-moisture', name: 'Soil moisture anomaly', icon: '💧', source: 'Copernicus GDO (JRC)', zrank: 17,
  readout: true,
});
export const mhwLayer = createRasterDrapeLayer({
  id: 'mhw', name: 'Marine heatwaves', icon: '🌊', source: 'NOAA Coral Reef Watch', zrank: 35,
  readout: true,
});
export const cmemsO2Layer = createRasterDrapeLayer({
  id: 'cmems-o2', name: 'Surface dissolved oxygen (model)', icon: '🫧', source: 'E.U. Copernicus Marine Service', zrank: 12,
});
export const cmemsPhLayer = createRasterDrapeLayer({
  id: 'cmems-ph', name: 'Surface ocean pH (model)', icon: '🧪', source: 'E.U. Copernicus Marine Service', zrank: 13,
});
export const cmemsZoocLayer = createRasterDrapeLayer({
  id: 'cmems-zooc', name: 'Surface zooplankton carbon (model)', icon: '🦐', source: 'E.U. Copernicus Marine Service', zrank: 14,
  readout: true,
});
