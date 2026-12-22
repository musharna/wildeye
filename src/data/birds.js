import * as Cesium from 'cesium';
import { holdContinuousRender, releaseContinuousRender } from '../renderGovernor.js';
import { buildSpawnCdf, sampleCell, idwVelocity, stepParticle, seededRandom, frameSeed } from './birdsField.js';

/**
 * Nocturnal bird migration density per NEXRAD radar, produced by
 * pipeline/build_birds.py (vol2bird on Level II volumes). One column per
 * radar: height ∝ density, hue = heading. Static geometry between polls.
 */
const DATA_URL = 'data/birds.geojson';
const NIGHTS_URL = 'data/birds_nights.json';
const SEASONS_URL = 'data/birds_seasons.json';
const SEASONS_REFETCH_MS = 3_600_000;   // the archive gains nights once a day
const FIELD_URL = 'data/birds_field.json';
const MANIFEST_URL = 'data/birds_archive/manifest.json';
const SEEK_DEBOUNCE_MS = 150;

/** Newest archive frame id ('YYYY-MM-DDTHH') at or before an ISO instant (pure); null when none. */
export function frameIdAtOrBefore(ids, iso) {
  const t = Date.parse(iso);
  if (!Array.isArray(ids) || !Number.isFinite(t)) return null;
  let best = null;
  for (const id of ids) { const ft = Date.parse(`${id}:00:00Z`); if (Number.isFinite(ft) && ft <= t && (best === null || ft > Date.parse(`${best}:00:00Z`))) best = id; }
  return best;
}
const PARTICLE_COUNT = 1500;
const PARTICLE_LIFE_S = 90;
const PARTICLE_ALT_M = 600;
const PARTICLE_PX = 2;
const DRAPE_ALPHA = 0.35;
// Camera-height ramp for the drape: fully visible below FADE_NEAR_M, gone above FADE_FAR_M.
const FADE_NEAR_M = 800_000;
const FADE_FAR_M = 2_000_000;
const MAX_COLUMN_M = 120000;
const BASE_RADIUS_M = 12000;

export function birdColumn(density) {
  const d = Number(density);
  if (!Number.isFinite(d) || d <= 0) return 0;
  return Math.min(MAX_COLUMN_M, 5000 * Math.log1p(d));
}

/** Drape opacity multiplier for a camera height in metres: 1 near, 0 far, linear between. */
export function drapeFade(heightM) {
  const h = Number(heightM);
  if (!Number.isFinite(h) || h <= FADE_NEAR_M) return 1;
  if (h >= FADE_FAR_M) return 0;
  return 1 - (h - FADE_NEAR_M) / (FADE_FAR_M - FADE_NEAR_M);
}

// A scan whose bio_gate_share (share of the reflective gates vol2bird kept as birds) is below this is mostly
// rain or clutter, and its bird numbers rest on the few gates left. 0.55 was chosen on 10 nights against airport
// rain gauges and held 0.90 balanced accuracy on 10 more (docs/analysis/bird-rain.md, bird_rain.json). On a night's
// time-weighted share (birds_nights.json) the same 0.55 was tested separately: 0.83 (bird_rain_nights.json).
export const RAIN_SHARE = 0.55;

/** True when the scan's echo was mostly not birds; false with no share (no echo, or a source without it). */
export function mostlyNotBirds(p) {
  const s = p?.bio_gate_share;
  return Number.isFinite(s) && s < RAIN_SHARE;
}

const DEFAULT_PARAMS = Object.freeze({ columns: false, drape: true, particles: true });

export function headingColor(deg) {
  const h = Number(deg);
  if (!Number.isFinite(h)) return Cesium.Color.GRAY;
  return Cesium.Color.fromHsl((((h % 360) + 360) % 360) / 360, 0.9, 0.55);
}

/** On-map legend: colour = heading (hue wheel, shared by columns and flow), height = log density. */
export function birdsLegend(params = DEFAULT_PARAMS) {
  const items = [];
  if (params.columns || params.particles) {
    for (const [label, deg] of [['→ N', 0], ['→ E', 90], ['→ S', 180], ['→ W', 270]]) {
      items.push({ label, color: headingColor(deg).toCssColorString(), count: null });
    }
  }
  if (params.columns) items.push({ label: 'column height = log(birds/km³), 5 km per e-fold; compare nights at one radar, not radars; faded = stale or mostly rain', color: 'transparent', count: null });
  if (params.drape) items.push({ label: 'radar: probable biological echo (rain masked)', color: 'transparent', count: null });
  return items;
}

export function mapBirdRecord(raw, index = 0) {
  const num = (v) => (Number.isFinite(v) ? v : null);
  const text = (v) => { const t = String(v ?? '').trim(); return t || null; };
  return {
    id: text(raw?.site) || `RADAR-${String(index).padStart(4, '0')}`,
    name: text(raw?.name),
    densityBirdsKm3: num(raw?.density_birds_km3),
    headingDeg: num(raw?.heading_deg),
    speedMs: num(raw?.speed_ms),
    peakAltitudeM: num(raw?.peak_altitude_m),
    scanTime: text(raw?.scan_time),
    stale: Boolean(raw?.stale),
    lat: num(raw?.lat),
    lon: num(raw?.lon),
  };
}

/** Build the Cesium entity options for one radar column (shared with the Aloft layer). */
export function columnEntity(f, idPrefix = 'birds', describeFn = describe) {
  const [lon, lat] = f.geometry.coordinates;
  const p = f.properties || {};
  const h = birdColumn(p.density_birds_km3);
  const color = headingColor(p.heading_deg).withAlpha(p.stale || mostlyNotBirds(p) ? 0.25 : 0.6);
  return {
    id: `${idPrefix}:${p.site}`,
    position: Cesium.Cartesian3.fromDegrees(lon, lat, Math.max(h, 500) / 2),
    cylinder: {
      length: Math.max(h, 500),
      topRadius: BASE_RADIUS_M,
      bottomRadius: BASE_RADIUS_M,
      material: new Cesium.ColorMaterialProperty(color),
      outline: true,
      outlineColor: color.withAlpha(0.9),
    },
    description: describeFn(p, h),
    properties: { ...p, lat, lon },
  };
}

const NIGHT_COVERAGE_MIN = 0.5;
// A night's total comes from one scan per 10 minutes. Against every scan the radar made, |error| was <= 8.4% on
// 90% of 57 nights at 6 radars, and held on 93% of 57 later nights (docs/analysis/bird-sampling.md,
// bird_sampling.json). Sampling only: it says nothing about how many birds the radar misses or invents.
export const SAMPLING_ERROR = 0.084;
const fmtCount = (v) => new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 }).format(v);
// The popup wraps its lines: a plain space or a hyphen inside "± 8%" or "10-16" let the line break inside them.
const NBSP = '\u00a0';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A night's date (YYYY-MM-DD) as "Oct 17", joined by a no-break space so it stays on one line. */
export function nightDate(night) {
  const [, m, d] = String(night).split('-').map(Number);
  return `${MONTHS[m - 1]}${NBSP}${d}`;
}

/** A scan time (ISO, UTC) as "Oct 19 08:38 UTC" that cannot wrap; anything else is shown as given. */
export function scanTime(v) {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(v ?? ''));
  return m ? `${nightDate(m[1])}${NBSP}${m[2]}${NBSP}UTC` : String(v ?? 'n/a');
}

/** One night of birds_nights.json as popup text: bioRad migration traffic and what limits it. */
export function nightText(n) {
  if (!Number.isFinite(n?.mt_birds_km)) return 'no scans';
  let t = `${fmtCount(n.mt_birds_km)} birds crossed each km`;
  // the error was measured on finished nights; on a mostly-rain night the total is flagged unreliable instead
  if (n.complete && !mostlyNotBirds(n)) t += ` (±${NBSP}${Math.round(100 * SAMPLING_ERROR)}% from 10-minute sampling)`;
  if (Number.isFinite(n.peak_mtr_birds_km_h) && n.peak_time) {
    t += `, peak ${fmtCount(n.peak_mtr_birds_km_h)}/km/h at ${String(n.peak_time).slice(11, 16)} UTC`;
  }
  // the night's share is a time-weighted mean, not a scan; 0.55 was checked on it too (bird_rain_nights.json)
  if (mostlyNotBirds(n)) t += '; mostly rain or clutter, unreliable';
  // coverage is the share of the whole night; until sunrise it only says how far the night has got
  if (n.complete && Number.isFinite(n.coverage) && n.coverage < NIGHT_COVERAGE_MIN) t += `; scans cover ${Math.round(100 * n.coverage)}% of the night`;
  return t;
}

// "250–850 m" must not break at the dash: word joiners on both sides, a no-break space before the unit.
const WJ = '\u2060';
const fmtHeight = (m) => fmtCount(50 * Math.round(m / 50));
// vol2bird's HGHT and the VPTS "height" are the bottom of a height bin in m above sea level (pipeline/vol2bird.py
// integrate_profile; vpts-csv "Lower bound of the altitude bin"); the pinned vol2bird and Aloft both use 200 m bins.
export const BIN_M = 200;
/** ", densest 400–600 m above sea level": the profile's densest height bin, or '' when it has none. */
export const densestText = (bottomM) => (bottomM === null || bottomM === undefined || !Number.isFinite(Number(bottomM)) ? ''
  : `, densest ${fmtCount(Number(bottomM))}${WJ}–${WJ}${fmtCount(Number(bottomM) + BIN_M)}${NBSP}m above sea level`);

/**
 * Where a finished night's birds flew: the middle half of the night's density by height (bioRad's height quantile,
 * pooled over the night's profiles), in m above sea level beside the radar's own height. Not on a mostly-rain night,
 * where the density rests on the few gates the rain filter left.
 */
export function heightLine(n) {
  const q = n?.height_quartiles_m;
  if (!n?.complete || mostlyNotBirds(n) || !Array.isArray(q) || q.length !== 3 || !q.every(Number.isFinite)) return null;
  // the antenna height is measured (Level II header), so it is shown as is; the quartiles come from 200 m bins
  const radar = Number.isFinite(n.antenna_m) ? `; radar at ${fmtCount(Math.round(n.antenna_m))}${NBSP}m` : '';
  return `Half of last night's birds flew ${fmtHeight(q[0])}${WJ}–${WJ}${fmtHeight(q[2])}${NBSP}m above sea level ` +
    `(median ${fmtHeight(q[1])}${NBSP}m${radar})`;
}

/** Popup lines for a radar's nights (pipeline/bird_nights.py): tonight once the sun has set, and the last complete night. */
export function nightLines(nights, nowMs = Date.now()) {
  if (!Array.isArray(nights)) return [];
  const tonight = nights.filter((n) => !n.complete && Date.parse(n.sunset) <= nowMs).at(-1);
  const last = nights.filter((n) => n.complete).at(-1);
  const out = [];
  if (tonight) out.push(`Tonight so far: ${nightText(tonight)}`);
  if (last) out.push(`Last night (${nightDate(last.night)}): ${nightText(last)}`);
  const height = heightLine(last);
  if (height) out.push(height);
  return out;
}

const SPARK = '▁▂▃▄▅▆▇█';
const SPARK_NIGHTS = 14;
const SPARK_DECADES = 3;

/**
 * The radar's last complete nights as a text sparkline, oldest first: bar height = log10(mt) over the radar's own
 * highest night shown, the bottom bar SPARK_DECADES below it; '·' = no scans, '×' = mostly rain or clutter.
 * Null with fewer than 3 complete nights. Per radar only: radars are not comparable with each other.
 */
export function nightSpark(nights) {
  if (!Array.isArray(nights)) return null;
  const done = nights.filter((n) => n.complete).slice(-SPARK_NIGHTS);
  if (done.length < 3) return null;
  const good = done.filter((n) => Number.isFinite(n.mt_birds_km) && n.mt_birds_km > 0 && !mostlyNotBirds(n));
  if (!good.length) return null;
  const top = good.reduce((a, n) => (n.mt_birds_km > a.mt_birds_km ? n : a));
  const hi = Math.log10(top.mt_birds_km);
  const bars = done.map((n) => {
    if (!Number.isFinite(n.mt_birds_km)) return '·';
    if (mostlyNotBirds(n)) return '×';
    if (n.mt_birds_km <= 0) return SPARK[0];
    const f = 1 - (hi - Math.log10(n.mt_birds_km)) / SPARK_DECADES;
    return SPARK[Math.max(0, Math.min(SPARK.length - 1, Math.round(f * (SPARK.length - 1))))];
  }).join('');
  return `Last ${done.length} nights: ${bars} (high ${fmtCount(top.mt_birds_km)} on ${nightDate(top.night)}; log scale; × rain)`;
}

// The drape is each radar's scan out to pipeline/ppi.py RANGE_MAX_M (birds.test.mjs reads it there); a click on the
// drape belongs to the radar whose scan it is.
export const DRAPE_RANGE_KM = 150;

const gcKm = (lon1, lat1, lon2, lat2) => {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(a)));
};

/** The radar whose drape covers (lon, lat): the nearest of `sites` ({site, lon, lat}) within rangeKm, else null. */
export function radarAt(lon, lat, sites, rangeKm = DRAPE_RANGE_KM) {
  let best = null;
  for (const s of sites ?? []) {
    if (!Number.isFinite(s?.lon) || !Number.isFinite(s?.lat)) continue;
    const d = gcKm(lon, lat, s.lon, s.lat);
    if (d <= rangeKm && (best === null || d < best.d)) best = { site: s.site, d };
  }
  return best?.site ?? null;
}

/** Popup for a clicked flow particle: its local density, velocity and the radar it was drawn from. */
export function particleText(dens, heading, speed, nearest) {
  return `<b>Ensemble contact</b> (illustrative)<br>` +
    `probable biological echo · local density ≈ ${dens.toFixed(1)} birds/km³ at the radar profile scale<br>` +
    `heading ${Math.round(heading)}° · ground speed ${speed.toFixed(0)} m/s<br>` +
    `nearest radar ${nearest ? `${nearest.site} (${nearest.name})` : 'n/a'} · scan ${scanTime(nearest?.scan_time)}<br>` +
    `<i>Weather radar resolves crowds, not individuals. Dots are drawn in proportion to echo strength and move at the radar-measured velocity; the count of birds per dot is not calibrated.</i>`;
}

// A radar's fall against its last fall: shown only while season_check finds adjacent radars agree on the change
// between years (docs/analysis/bird-season.md, bird_season.json; rule fixed before either season was in the archive).
// Fall 2026 through Oct 19 against fall 2025: median disagreement 1.14 over 11 pairs (limit 1.5 over >= 6).
export const SEASON_COMPARE = true;

const seasonOrder = (doc, key) => {
  const [name, year] = key.split('-');
  return `${year}-${doc.windows?.[name]?.[0] ?? '99-99'}`;
};

/**
 * A radar's season from birds_seasons.json (pipeline/bird_seasons.py): the latest season's total so far, with the
 * nights it rests on, and (compare) last year's same season on the nights both have a total for.
 */
export function seasonLines(doc, site, compare = SEASON_COMPARE) {
  const keys = Object.keys(doc?.seasons ?? {}).filter((k) => doc.seasons[k]?.[site]);
  if (!keys.length) return [];
  const key = keys.sort((a, b) => seasonOrder(doc, a).localeCompare(seasonOrder(doc, b))).at(-1);
  const [name, year] = key.split('-');
  const window = doc.windows?.[name];
  if (!window) return [];
  const nights = doc.seasons[key][site];
  const have = (n) => Number.isFinite(n?.mt_birds_km);
  const dates = Object.keys(nights).sort();
  const first = `${year}-${window[0]}`;
  const through = dates.at(-1);
  const expected = Math.round((Date.parse(through) - Date.parse(first)) / 86_400_000) + 1;
  const counted = dates.filter((d) => have(nights[d]));
  const total = counted.reduce((a, d) => a + nights[d].mt_birds_km, 0);
  const rain = counted.filter((d) => mostlyNotBirds(nights[d])).length;
  const label = `${name[0].toUpperCase()}${name.slice(1)} ${year}`;
  const over = through >= `${year}-${window[1]}`;
  const out = [`${label}${over ? '' : ' so far'}: ${fmtCount(total)} birds crossed each km (${nightDate(first)} – ` +
    `${nightDate(through)}: ${counted.length} of ${expected} nights${rain ? `, ${rain} mostly rain` : ''})`];
  const last = doc.seasons[`${name}-${Number(year) - 1}`]?.[site];
  if (compare && last) {
    const both = counted.filter((d) => have(last[`${Number(year) - 1}${d.slice(4)}`]));
    if (both.length) {
      const a = both.reduce((s, d) => s + nights[d].mt_birds_km, 0);
      const b = both.reduce((s, d) => s + last[`${Number(year) - 1}${d.slice(4)}`].mt_birds_km, 0);
      out.push(`Last ${name} on the same ${both.length} nights: ${fmtCount(b)} (this ${name} ${fmtCount(a)})`);
    }
  }
  return out;
}

// The airspeed check (docs/analysis/bird-insects.md; `popup` and `rules` in bird_insects.json, which a test binds
// these to): speed through the air = vol2bird's ground velocity minus NOAA RAP model wind. Below 5 m/s a height
// bin moves like drifting insects (Shi et al. 2025). One-off for the nights asked about and any night that read
// insects (27 Sep - 20 Oct 2026; mostly quiet nights, see bird-insects.md); "unclear" where the check's
// controls could not vouch for it. Counts are never changed.
export const AIRSPEED_CUTOFF_MS = 5;
// Generated from bird_insects.json `popup` (birds.test.mjs checks they are equal); regenerate, don't hand-edit.
export const AIRSPEED_NIGHTS = Object.freeze({
  'KAKQ 2026-09-27': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.91 },
  'KAKQ 2026-09-28': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.79 },
  'KAKQ 2026-09-29': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.57 },
  'KAKQ 2026-09-30': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.85 },
  'KAKQ 2026-10-01': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.6 },
  'KAKQ 2026-10-03': { verdict: 'insects', airspeed_ms: 2.0, insect_share: 0.91 },
  'KAKQ 2026-10-04': { verdict: 'insects', airspeed_ms: 3.8, insect_share: 0.71 },
  'KAKQ 2026-10-07': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.66 },
  'KAKQ 2026-10-08': { verdict: 'insects', airspeed_ms: 5.1, insect_share: 0.57 },
  'KAKQ 2026-10-10': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.83 },
  'KAKQ 2026-10-11': { verdict: 'insects', airspeed_ms: 1.9, insect_share: 0.99 },
  'KAKQ 2026-10-13': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.95 },
  'KAKQ 2026-10-14': { verdict: 'insects', airspeed_ms: 5.2, insect_share: 0.54 },
  'KAKQ 2026-10-15': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 1.0 },
  'KBOX 2026-09-27': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.94 },
  'KBOX 2026-09-29': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.69 },
  'KBOX 2026-09-30': { verdict: 'insects', airspeed_ms: 4.1, insect_share: 0.79 },
  'KBOX 2026-10-01': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.92 },
  'KBOX 2026-10-04': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.71 },
  'KBOX 2026-10-06': { verdict: 'insects', airspeed_ms: 5.1, insect_share: 0.55 },
  'KBOX 2026-10-07': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.99 },
  'KBOX 2026-10-08': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.83 },
  'KBOX 2026-10-09': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.74 },
  'KBOX 2026-10-11': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.94 },
  'KBOX 2026-10-13': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 0.98 },
  'KBOX 2026-10-16': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.84 },
  'KBOX 2026-10-18': { verdict: 'insects', airspeed_ms: 4.1, insect_share: 0.62 },
  'KBUF 2026-09-27': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.88 },
  'KBUF 2026-09-29': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.65 },
  'KBUF 2026-09-30': { verdict: 'insects', airspeed_ms: 1.7, insect_share: 0.98 },
  'KBUF 2026-10-01': { verdict: 'insects', airspeed_ms: 2.3, insect_share: 0.98 },
  'KBUF 2026-10-04': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.86 },
  'KBUF 2026-10-06': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.87 },
  'KBUF 2026-10-07': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.69 },
  'KBUF 2026-10-11': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.73 },
  'KBUF 2026-10-12': { verdict: 'insects', airspeed_ms: 1.9, insect_share: 0.96 },
  'KBUF 2026-10-18': { verdict: 'insects', airspeed_ms: 2.9, insect_share: 0.89 },
  'KCLE 2026-09-29': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.82 },
  'KCLE 2026-09-30': { verdict: 'insects', airspeed_ms: 2.0, insect_share: 1.0 },
  'KCLE 2026-10-04': { verdict: 'insects', airspeed_ms: 4.1, insect_share: 0.82 },
  'KCLE 2026-10-06': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 1.0 },
  'KCLE 2026-10-10': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.94 },
  'KCLE 2026-10-11': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.94 },
  'KCLE 2026-10-12': { verdict: 'insects', airspeed_ms: 2.0, insect_share: 1.0 },
  'KCLE 2026-10-15': { verdict: 'insects', airspeed_ms: 2.2, insect_share: 0.99 },
  'KCLE 2026-10-18': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.96 },
  'KCLX 2026-09-27': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.69 },
  'KCLX 2026-09-28': { verdict: 'insects', airspeed_ms: 4.3, insect_share: 0.56 },
  'KCLX 2026-10-02': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 1.0 },
  'KCLX 2026-10-03': { verdict: 'insects', airspeed_ms: 3.2, insect_share: 0.92 },
  'KCLX 2026-10-04': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.99 },
  'KCLX 2026-10-07': { verdict: 'insects', airspeed_ms: 4.8, insect_share: 0.6 },
  'KCLX 2026-10-10': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.79 },
  'KCLX 2026-10-13': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.71 },
  'KCLX 2026-10-14': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.74 },
  'KCLX 2026-10-15': { verdict: 'insects', airspeed_ms: 4.5, insect_share: 0.62 },
  'KCLX 2026-10-16': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.58 },
  'KDIX 2026-09-27': { verdict: 'insects', airspeed_ms: 3.0, insect_share: 1.0 },
  'KDIX 2026-09-28': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.76 },
  'KDIX 2026-09-30': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.71 },
  'KDIX 2026-10-01': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 1.0 },
  'KDIX 2026-10-02': { verdict: 'insects', airspeed_ms: 4.9, insect_share: 0.56 },
  'KDIX 2026-10-04': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.86 },
  'KDIX 2026-10-11': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.97 },
  'KDIX 2026-10-13': { verdict: 'insects', airspeed_ms: 2.2, insect_share: 1.0 },
  'KDIX 2026-10-16': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.71 },
  'KFFC 2026-09-30': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.9 },
  'KFFC 2026-10-01': { verdict: 'insects', airspeed_ms: 2.3, insect_share: 1.0 },
  'KFFC 2026-10-02': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.73 },
  'KFFC 2026-10-04': { verdict: 'insects', airspeed_ms: 4.6, insect_share: 0.57 },
  'KFFC 2026-10-09': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.84 },
  'KFFC 2026-10-10': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.96 },
  'KFFC 2026-10-11': { verdict: 'birds', airspeed_ms: 6.2, insect_share: 0.29 },
  'KFFC 2026-10-12': { verdict: 'birds', airspeed_ms: 5.9, insect_share: 0.37 },
  'KFFC 2026-10-13': { verdict: 'insects', airspeed_ms: 2.9, insect_share: 0.9 },
  'KFFC 2026-10-14': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.65 },
  'KFFC 2026-10-15': { verdict: 'insects', airspeed_ms: 4.5, insect_share: 0.77 },
  'KFFC 2026-10-16': { verdict: 'birds', airspeed_ms: 6.4, insect_share: 0.23 },
  'KFFC 2026-10-17': { verdict: 'birds', airspeed_ms: 8.6, insect_share: 0.02 },
  'KGRR 2026-09-29': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.94 },
  'KGRR 2026-09-30': { verdict: 'insects', airspeed_ms: 1.8, insect_share: 0.98 },
  'KGRR 2026-10-01': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.7 },
  'KGRR 2026-10-03': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.82 },
  'KGRR 2026-10-06': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.85 },
  'KGRR 2026-10-12': { verdict: 'insects', airspeed_ms: 2.2, insect_share: 0.97 },
  'KGRR 2026-10-15': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.96 },
  'KGRR 2026-10-17': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.81 },
  'KGRR 2026-10-18': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.91 },
  'KILN 2026-09-28': { verdict: 'insects', airspeed_ms: 5.2, insect_share: 0.6 },
  'KILN 2026-09-30': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.61 },
  'KILN 2026-10-01': { verdict: 'insects', airspeed_ms: 4.9, insect_share: 0.59 },
  'KILN 2026-10-08': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.54 },
  'KILN 2026-10-09': { verdict: 'insects', airspeed_ms: 4.1, insect_share: 0.8 },
  'KILN 2026-10-10': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.99 },
  'KILN 2026-10-11': { verdict: 'insects', airspeed_ms: 2.9, insect_share: 0.91 },
  'KILN 2026-10-12': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.96 },
  'KILN 2026-10-13': { verdict: 'insects', airspeed_ms: 5.5, insect_share: 0.54 },
  'KILN 2026-10-14': { verdict: 'insects', airspeed_ms: 4.6, insect_share: 0.68 },
  'KJAX 2026-09-29': { verdict: 'insects', airspeed_ms: 5.2, insect_share: 0.61 },
  'KJAX 2026-10-03': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.86 },
  'KJAX 2026-10-05': { verdict: 'insects', airspeed_ms: 4.8, insect_share: 0.6 },
  'KJAX 2026-10-08': { verdict: 'insects', airspeed_ms: 4.5, insect_share: 0.58 },
  'KJAX 2026-10-09': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.97 },
  'KJAX 2026-10-10': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.91 },
  'KLOT 2026-09-30': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.94 },
  'KLOT 2026-10-03': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.83 },
  'KLOT 2026-10-06': { verdict: 'insects', airspeed_ms: 4.6, insect_share: 0.6 },
  'KLOT 2026-10-09': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.75 },
  'KLOT 2026-10-10': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.75 },
  'KLOT 2026-10-11': { verdict: 'insects', airspeed_ms: 2.3, insect_share: 0.89 },
  'KLOT 2026-10-14': { verdict: 'insects', airspeed_ms: 5.0, insect_share: 0.55 },
  'KLOT 2026-10-15': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.98 },
  'KLOT 2026-10-17': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.88 },
  'KLTX 2026-09-27': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.78 },
  'KLTX 2026-09-28': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.74 },
  'KLTX 2026-09-29': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.81 },
  'KLTX 2026-10-01': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.81 },
  'KLTX 2026-10-02': { verdict: 'insects', airspeed_ms: 3.8, insect_share: 0.9 },
  'KLTX 2026-10-03': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.73 },
  'KLTX 2026-10-04': { verdict: 'insects', airspeed_ms: 3.0, insect_share: 0.97 },
  'KLTX 2026-10-07': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.75 },
  'KLTX 2026-10-08': { verdict: 'insects', airspeed_ms: 4.4, insect_share: 0.56 },
  'KLTX 2026-10-09': { verdict: 'insects', airspeed_ms: 5.1, insect_share: 0.51 },
  'KLTX 2026-10-10': { verdict: 'insects', airspeed_ms: 2.9, insect_share: 0.87 },
  'KLTX 2026-10-11': { verdict: 'insects', airspeed_ms: 1.8, insect_share: 0.99 },
  'KLTX 2026-10-13': { verdict: 'insects', airspeed_ms: 4.8, insect_share: 0.52 },
  'KLTX 2026-10-14': { verdict: 'insects', airspeed_ms: 2.9, insect_share: 0.88 },
  'KLTX 2026-10-15': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.78 },
  'KLTX 2026-10-16': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.71 },
  'KLTX 2026-10-18': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.87 },
  'KLTX 2026-10-19': { verdict: 'insects', airspeed_ms: 4.6, insect_share: 0.52 },
  'KLWX 2026-09-27': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.8 },
  'KLWX 2026-09-28': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.74 },
  'KLWX 2026-09-29': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.79 },
  'KLWX 2026-09-30': { verdict: 'insects', airspeed_ms: 4.1, insect_share: 0.74 },
  'KLWX 2026-10-01': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.85 },
  'KLWX 2026-10-02': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.86 },
  'KLWX 2026-10-07': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.77 },
  'KLWX 2026-10-10': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.67 },
  'KLWX 2026-10-11': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.86 },
  'KLWX 2026-10-13': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.96 },
  'KLWX 2026-10-14': { verdict: 'insects', airspeed_ms: 4.4, insect_share: 0.79 },
  'KLWX 2026-10-15': { verdict: 'insects', airspeed_ms: 3.8, insect_share: 0.9 },
  'KMHX 2026-09-27': { verdict: 'insects', airspeed_ms: 4.1, insect_share: 0.73 },
  'KMHX 2026-09-28': { verdict: 'insects', airspeed_ms: 2.3, insect_share: 0.94 },
  'KMHX 2026-09-29': { verdict: 'insects', airspeed_ms: 2.2, insect_share: 1.0 },
  'KMHX 2026-09-30': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.88 },
  'KMHX 2026-10-01': { verdict: 'insects', airspeed_ms: 2.2, insect_share: 0.91 },
  'KMHX 2026-10-02': { verdict: 'insects', airspeed_ms: 5.6, insect_share: 0.57 },
  'KMHX 2026-10-04': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.88 },
  'KMHX 2026-10-07': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 0.96 },
  'KMHX 2026-10-09': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.97 },
  'KMHX 2026-10-10': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.88 },
  'KMHX 2026-10-11': { verdict: 'insects', airspeed_ms: 2.3, insect_share: 0.98 },
  'KMHX 2026-10-14': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.85 },
  'KMHX 2026-10-15': { verdict: 'insects', airspeed_ms: 4.9, insect_share: 0.54 },
  'KMHX 2026-10-16': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.84 },
  'KMLB 2026-09-29': { verdict: 'insects', airspeed_ms: 4.3, insect_share: 0.63 },
  'KMLB 2026-09-30': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.95 },
  'KMLB 2026-10-01': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 0.96 },
  'KMLB 2026-10-02': { verdict: 'insects', airspeed_ms: 2.0, insect_share: 1.0 },
  'KMLB 2026-10-03': { verdict: 'insects', airspeed_ms: 1.7, insect_share: 1.0 },
  'KMLB 2026-10-04': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.99 },
  'KMLB 2026-10-06': { verdict: 'insects', airspeed_ms: 5.0, insect_share: 0.52 },
  'KMLB 2026-10-07': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.93 },
  'KMLB 2026-10-09': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 1.0 },
  'KMLB 2026-10-10': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.8 },
  'KMLB 2026-10-14': { verdict: 'insects', airspeed_ms: 3.8, insect_share: 0.81 },
  'KMLB 2026-10-15': { verdict: 'insects', airspeed_ms: 2.1, insect_share: 0.93 },
  'KMLB 2026-10-16': { verdict: 'insects', airspeed_ms: 3.0, insect_share: 0.95 },
  'KMLB 2026-10-17': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.72 },
  'KMLB 2026-10-19': { verdict: 'insects', airspeed_ms: 5.1, insect_share: 0.55 },
  'KOHX 2026-09-29': { verdict: 'insects', airspeed_ms: 4.5, insect_share: 0.58 },
  'KOHX 2026-09-30': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.87 },
  'KOHX 2026-10-01': { verdict: 'insects', airspeed_ms: 3.0, insect_share: 0.99 },
  'KOHX 2026-10-06': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.86 },
  'KOHX 2026-10-09': { verdict: 'insects', airspeed_ms: 3.8, insect_share: 0.76 },
  'KOHX 2026-10-10': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.91 },
  'KOHX 2026-10-12': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 1.0 },
  'KOHX 2026-10-13': { verdict: 'insects', airspeed_ms: 2.3, insect_share: 0.96 },
  'KOHX 2026-10-14': { verdict: 'insects', airspeed_ms: 3.0, insect_share: 0.97 },
  'KOHX 2026-10-15': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.79 },
  'KOHX 2026-10-16': { verdict: 'birds', airspeed_ms: 7.4, insect_share: 0.11 },
  'KOKX 2026-09-28': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.82 },
  'KOKX 2026-09-30': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.91 },
  'KOKX 2026-10-01': { verdict: 'insects', airspeed_ms: 3.2, insect_share: 0.98 },
  'KOKX 2026-10-04': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 1.0 },
  'KOKX 2026-10-07': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 1.0 },
  'KOKX 2026-10-11': { verdict: 'insects', airspeed_ms: 1.9, insect_share: 1.0 },
  'KOKX 2026-10-13': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 0.99 },
  'KOKX 2026-10-16': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.86 },
  'KPBZ 2026-09-30': { verdict: 'insects', airspeed_ms: 3.7, insect_share: 0.94 },
  'KPBZ 2026-10-01': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.92 },
  'KPBZ 2026-10-07': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.77 },
  'KPBZ 2026-10-10': { verdict: 'insects', airspeed_ms: 4.8, insect_share: 0.61 },
  'KPBZ 2026-10-11': { verdict: 'insects', airspeed_ms: 4.2, insect_share: 0.77 },
  'KPBZ 2026-10-12': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 0.98 },
  'KPBZ 2026-10-15': { verdict: 'insects', airspeed_ms: 2.9, insect_share: 0.97 },
  'KPBZ 2026-10-18': { verdict: 'insects', airspeed_ms: 4.3, insect_share: 0.7 },
  'KRAX 2026-09-27': { verdict: 'insects', airspeed_ms: 3.1, insect_share: 0.88 },
  'KRAX 2026-09-28': { verdict: 'insects', airspeed_ms: 1.9, insect_share: 1.0 },
  'KRAX 2026-09-29': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.94 },
  'KRAX 2026-09-30': { verdict: 'insects', airspeed_ms: 2.6, insect_share: 0.86 },
  'KRAX 2026-10-01': { verdict: 'insects', airspeed_ms: 2.8, insect_share: 0.96 },
  'KRAX 2026-10-02': { verdict: 'insects', airspeed_ms: 4.9, insect_share: 0.6 },
  'KRAX 2026-10-03': { verdict: 'insects', airspeed_ms: 1.4, insect_share: 0.99 },
  'KRAX 2026-10-04': { verdict: 'insects', airspeed_ms: 3.9, insect_share: 0.64 },
  'KRAX 2026-10-07': { verdict: 'insects', airspeed_ms: 3.4, insect_share: 0.87 },
  'KRAX 2026-10-08': { verdict: 'insects', airspeed_ms: 4.6, insect_share: 0.59 },
  'KRAX 2026-10-09': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.99 },
  'KRAX 2026-10-10': { verdict: 'insects', airspeed_ms: 1.1, insect_share: 1.0 },
  'KRAX 2026-10-11': { verdict: 'insects', airspeed_ms: 1.8, insect_share: 1.0 },
  'KRAX 2026-10-13': { verdict: 'insects', airspeed_ms: 3.6, insect_share: 0.85 },
  'KRAX 2026-10-14': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.8 },
  'KRAX 2026-10-15': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.99 },
  'KRAX 2026-10-16': { verdict: 'insects', airspeed_ms: 4.9, insect_share: 0.56 },
  'KTBW 2026-09-30': { verdict: 'insects', airspeed_ms: 2.7, insect_share: 0.97 },
  'KTBW 2026-10-01': { verdict: 'insects', airspeed_ms: 1.5, insect_share: 1.0 },
  'KTBW 2026-10-02': { verdict: 'insects', airspeed_ms: 1.7, insect_share: 1.0 },
  'KTBW 2026-10-03': { verdict: 'insects', airspeed_ms: 1.5, insect_share: 0.98 },
  'KTBW 2026-10-04': { verdict: 'insects', airspeed_ms: 3.5, insect_share: 0.74 },
  'KTBW 2026-10-05': { verdict: 'insects', airspeed_ms: 3.3, insect_share: 0.88 },
  'KTBW 2026-10-06': { verdict: 'insects', airspeed_ms: 4.0, insect_share: 0.7 },
  'KTBW 2026-10-07': { verdict: 'insects', airspeed_ms: 4.3, insect_share: 0.59 },
  'KTBW 2026-10-08': { verdict: 'insects', airspeed_ms: 4.4, insect_share: 0.64 },
  'KTBW 2026-10-09': { verdict: 'insects', airspeed_ms: 2.5, insect_share: 0.95 },
  'KTBW 2026-10-10': { verdict: 'insects', airspeed_ms: 2.4, insect_share: 0.95 },
  'KTBW 2026-10-14': { verdict: 'insects', airspeed_ms: 3.0, insect_share: 0.81 },
  'KTBW 2026-10-15': { verdict: 'insects', airspeed_ms: 2.2, insect_share: 0.97 },
  'KTBW 2026-10-16': { verdict: 'insects', airspeed_ms: 4.7, insect_share: 0.54 },
  'KTBW 2026-10-20': { verdict: 'insects', airspeed_ms: 4.6, insect_share: 0.57 },
});

// All judged radar nights of that check (bird_insects.json `nights`; birds.test.mjs recomputes both numbers). The rest of the
// archive was never checked, so any popup with night or season counts says what they can hold.
export const INSECT_NIGHTS = Object.freeze({ insects: 226, judged: 468, countShare: 0.1446 });
const INSECT_NOTE = `Counts can include insects: in a check of ${INSECT_NIGHTS.judged} radar nights (Sep${NBSP}27 – Oct${NBSP}20, 2026), ` +
  `${INSECT_NIGHTS.insects} looked like mostly insects, holding ${Math.round(100 * INSECT_NIGHTS.countShare)}% of the total count. Other nights are unchecked.`;

const AIRSPEED_SAYS = { birds: 'looks like birds', insects: 'likely insects, so the count is too high', unclear: 'unclear' };

/** Popup lines from the airspeed check for one radar: one line per verdict, its nights and airspeeds. */
export function airspeedLines(site, table = AIRSPEED_NIGHTS) {
  const rows = Object.entries(table).filter(([k]) => k.split(' ')[0] === site)
    .map(([k, r]) => ({ night: k.split(' ')[1], ...r })).sort((a, b) => a.night.localeCompare(b.night));
  const out = [];
  for (const verdict of ['insects', 'unclear', 'birds']) {
    const rs = rows.filter((r) => r.verdict === verdict);
    if (!rs.length) continue;
    const speeds = rs.map((r) => r.airspeed_ms).filter(Number.isFinite);
    const lo = Math.min(...speeds), hi = Math.max(...speeds);
    const speed = !speeds.length ? '' : lo === hi ? `${lo.toFixed(1)}${NBSP}m/s` : `${lo.toFixed(1)}${WJ}–${WJ}${hi.toFixed(1)}${NBSP}m/s`;
    const air = speed ? ` (${speed} through the air; insects drift under ${AIRSPEED_CUTOFF_MS}${NBSP}m/s)` : '';
    out.push(`Airspeed check, ${nightDates(rs.map((r) => r.night))}: ${AIRSPEED_SAYS[verdict]}${air}`);
  }
  return out;
}

/** Sorted nights as "Sep 27, 30, Oct 1": the month only where it changes. */
export function nightDates(nights) {
  let month = null;
  return nights.map((n) => {
    const m = String(n).slice(0, 7);
    const s = m === month ? String(Number(String(n).slice(8, 10))) : nightDate(n);
    month = m;
    return s;
  }).join(', ');
}

export function describe(p, h, nights = null, nowMs = Date.now(), seasons = null) {
  const head = `<b>${p.name ?? p.site}</b> (${p.site})<br>`;
  const body = h > 0
    ? `${Number(p.density_birds_km3).toFixed(1)} birds/km³, heading ${Math.round(p.heading_deg)}°, ` +
      `${Number(p.speed_ms ?? 0).toFixed(0)} m/s${densestText(p.peak_altitude_m)}`
    : 'Quiet — no biological echo (daytime or clear)';
  const warn = mostlyNotBirds(p)
    ? `Mostly rain or clutter: only ${Math.round(100 * p.bio_gate_share)}% of the echo passed the bird filter, so this count is unreliable<br>`
    : '';
  const note = h > 0 ? '<br>Compare nights at this radar, not radars with each other (neighbors differ by a median 1.7×).' : '';
  const spark = nightSpark(nights);
  const counts = [...nightLines(nights, nowMs), ...(spark ? [spark] : []), ...seasonLines(seasons, p.site)];
  const lines = [...counts, ...airspeedLines(p.site), ...(counts.length ? [INSECT_NOTE] : [])];
  const night = lines.length ? `<br>${lines.join('<br>')}` : '';
  return `${head}${warn}${body}<br>scan ${scanTime(p.scan_time)}${p.stale ? ' (stale, last good)' : ''}${night}${note}`;
}

export function createBirdsLayer() {
  let _dataSource = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _generatedAt = null;
  let _nights = null;          // birds_nights.json, last good; live only (replay frames have no night totals)
  let _nightsError = null;
  let _seasons = null;         // birds_seasons.json, last good; live only
  let _seasonsAt = 0;
  let _seasonsError = null;
  let _viewer = null;
  let _imagery = [];          // Cesium.ImageryLayer per radar (drape)
  let _points = null;         // PointPrimitiveCollection (particles)
  let _particles = [];        // {lon,lat,u,v,age,dead,cell}
  let _field = null;          // {cdf,total,w,h,bounds,sites,cellDeg}
  let _tickRemover = null;
  let _clickHandler = null;
  let _columnSites = [];       // {site, lon, lat} of the columns shown: whose drape a ground click is on
  let _groundClickBlocked = () => false;
  let _enabled = false;
  let _params = { ...DEFAULT_PARAMS };
  let _preRenderRemover = null;
  let _fade = 1;
  let _lastWallMs = null;
  let _rowControlsListener = null;
  let _mode = 'live';            // 'live' | 'replay'
  let _rng = Math.random;        // seeded per frame in replay
  let _gen = 0;                  // generation token: stale async loads are dropped
  let _manifest = null;          // {frames: {id: {...}}, ids: [sorted]}
  let _replay = null;            // {index, frameId} while in replay
  let _seekTimer = null;

  function applyVisibility() {
    if (_dataSource) _dataSource.show = _enabled && _params.columns;
    for (const il of _imagery) il.show = _enabled && _params.drape;
    if (_points) _points.show = _enabled && _params.particles;
  }

  function onPreRender() {
    if (!_viewer || !_params.drape || !_imagery.length) return;
    const h = _viewer.camera?.positionCartographic?.height;
    const f = drapeFade(h);
    if (Math.abs(f - _fade) < 0.01) return;
    _fade = f;
    for (const il of _imagery) il.alpha = DRAPE_ALPHA * f;
  }

  function removeImagery() {
    if (!_viewer) return;
    for (const il of _imagery) _viewer.imageryLayers.remove(il, true);
    _imagery = [];
  }

  /**
   * Replace the drape set. New providers are fully loaded BEFORE the old
   * layers are removed (no flicker), and a generation token drops any load
   * that finished after a newer request started (no stale overwrite).
   * @param {Array<{url:string,bounds:object,bust?:boolean}>} items
   */
  async function setDrapes(items, gen) {
    const layers = await Promise.all(items.filter((s) => s.url && s.bounds).map(async (s) => {
      const b = s.bounds;
      const url = s.bust ? `${s.url}?t=${Date.now()}` : s.url;
      const provider = await Cesium.SingleTileImageryProvider.fromUrl(url, {
        rectangle: Cesium.Rectangle.fromDegrees(b.west, b.south, b.east, b.north),
      });
      const il = new Cesium.ImageryLayer(provider, { alpha: DRAPE_ALPHA * _fade });
      il.show = _enabled && _params.drape;
      return il;
    }));
    if (gen !== _gen || !_viewer) return; // superseded while loading
    removeImagery();
    for (const il of layers) { _viewer.imageryLayers.add(il); _imagery.push(il); }
  }

  function loadFieldImage(url, bust = true) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        resolve({ rgba: ctx.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height });
      };
      img.onerror = () => reject(new Error(`field image failed: ${url}`));
      img.src = bust ? `${url}?t=${Date.now()}` : url;
    });
  }

  function spawn(i) {
    const f = _field;
    const cell = sampleCell(f.cdf, _rng());
    const row = Math.floor(cell / f.w), col = cell % f.w;
    const lon = f.bounds.west + (col + _rng()) * f.cellLon;
    const lat = f.bounds.north - (row + _rng()) * f.cellLat;
    const { u, v } = idwVelocity(f.sites, lon, lat);
    const p = { lon, lat, u, v, age: _rng() * PARTICLE_LIFE_S * 0.5, dead: false, cell };
    _particles[i] = p;
    const pt = _points.get(i);
    pt.position = Cesium.Cartesian3.fromDegrees(lon, lat, PARTICLE_ALT_M);
    pt.color = headingColor((Math.atan2(u, v) * 180) / Math.PI).withAlpha(0.85);
    pt.show = true;
  }

  function reseed() {
    if (!_points || !_field || _field.total <= 0) return;
    while (_points.length < PARTICLE_COUNT) {
      _points.add({ id: `birds-particle:${_points.length}`, pixelSize: PARTICLE_PX, show: false,
        disableDepthTestDistance: 50_000 });
    }
    for (let i = 0; i < PARTICLE_COUNT; i++) spawn(i);
  }

  function onTick() {
    // Wall-clock dt: the animation is illustrative and must not follow the
    // Cesium clock (a replay slider or rewind would otherwise advect forward).
    if (!_enabled || !_params.particles || !_field || !_points || _field.total <= 0) return;
    const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dt = _lastWallMs === null ? 0 : Math.min(2, (nowMs - _lastWallMs) / 1000);
    _lastWallMs = nowMs;
    if (dt <= 0) return;
    for (let i = 0; i < _particles.length; i++) {
      const p = stepParticle(_particles[i], dt, _field.bounds, PARTICLE_LIFE_S);
      if (p.dead) { spawn(i); continue; }
      _particles[i] = p;
      _points.get(i).position = Cesium.Cartesian3.fromDegrees(p.lon, p.lat, PARTICLE_ALT_M);
    }
  }

  function describeParticle(i) {
    const p = _particles[i]; const f = _field;
    const weight = f.cdf[p.cell] - (p.cell > 0 ? f.cdf[p.cell - 1] : 0);
    const nearest = f.sites.filter((s) => Number.isFinite(s.density_birds_km3))
      .sort((a, b) => Math.hypot(a.lon - p.lon, a.lat - p.lat) - Math.hypot(b.lon - p.lon, b.lat - p.lat))[0];
    const dens = nearest ? nearest.density_birds_km3 * (weight / 255) : 0;
    const speed = Math.hypot(p.u, p.v);
    const heading = ((Math.atan2(p.u, p.v) * 180) / Math.PI + 360) % 360;
    return particleText(dens, heading, speed, nearest);
  }

  function installClick(viewer) {
    if (_clickHandler) return;
    _clickHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    _clickHandler.setInputAction((click) => {
      if (!_enabled) return;
      const picked = viewer.scene.pick(click.position);
      const id = picked && (typeof picked.id === 'string' ? picked.id : picked.primitive?.id);
      if (picked === undefined) { selectRadarUnder(viewer, click.position); return; }
      if (typeof id !== 'string' || !id.startsWith('birds-particle:')) return;
      const i = Number(id.slice('birds-particle:'.length));
      const p = _particles[i]; if (!p) return;
      const eid = 'birds:contact';
      _dataSource.entities.removeById(eid);
      const ent = _dataSource.entities.add({
        id: eid, name: 'Ensemble contact',
        position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, PARTICLE_ALT_M),
        point: { pixelSize: 8, color: Cesium.Color.WHITE.withAlpha(0.9) },
        description: describeParticle(i),
      });
      viewer.selectedEntity = ent;
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  }

  /**
   * A click on bare globe inside a radar's drape opens that radar's popup (its column entity, shown or not): with
   * columns off by default the drape is the only thing there to click. Not while another tool owns ground clicks.
   */
  function selectRadarUnder(viewer, position) {
    if (_groundClickBlocked()) return;
    const ent = radarEntityUnder(viewer, position);
    if (ent) viewer.selectedEntity = ent;
  }

  /** The popup entity of the radar whose drape is under a window position, or null (layer off, no drape, outside every range). */
  function radarEntityUnder(viewer, position) {
    if (!_enabled || !_params.drape || !_columnSites.length) return null;
    const ground = viewer.camera.pickEllipsoid(position, viewer.scene.globe.ellipsoid);
    if (!ground) return null;
    const c = Cesium.Cartographic.fromCartesian(ground);
    const site = radarAt(Cesium.Math.toDegrees(c.longitude), Cesium.Math.toDegrees(c.latitude), _columnSites);
    return (site && _dataSource?.entities.getById(`birds:${site}`)) || null;
  }

  const layer = {
    id: 'birds',
    name: 'Bird migration (radar)',
    icon: '🐦',
    source: 'NEXRAD via vol2bird',
    updateInterval: 600000,

    init(viewer) {
      _viewer = viewer;
      _dataSource = new Cesium.CustomDataSource('birds');
      _dataSource.show = false;
      viewer.dataSources.add(_dataSource);
      if (viewer.scene?.primitives) {
        _points = new Cesium.PointPrimitiveCollection();
        _points.show = false;
        viewer.scene.primitives.add(_points);
      }
      if (viewer.scene?.canvas) installClick(viewer);
      _count = 0; _lastUpdate = null; _lastError = null; _generatedAt = null;
      console.log('[Data:Birds] Initialized');
    },
    enable(viewer) {
      _enabled = true;
      applyVisibility();
      if (viewer?.clock && !_tickRemover) {
        _lastWallMs = null;
        _tickRemover = viewer.clock.onTick.addEventListener(onTick);
        holdContinuousRender('birds'); // per-frame particle animator
      }
      if (viewer?.scene?.preRender && !_preRenderRemover) {
        _preRenderRemover = viewer.scene.preRender.addEventListener(onPreRender);
      }
      if (_manifest === null && typeof document !== 'undefined') this._loadManifest();
    },
    disable() {
      _enabled = false;
      applyVisibility();
      if (_mode === 'replay') { _mode = 'live'; _rng = Math.random; ++_gen; _replay = null; }
      if (_tickRemover) { _tickRemover(); _tickRemover = null; }
      if (_preRenderRemover) { _preRenderRemover(); _preRenderRemover = null; }
      releaseContinuousRender('birds');
    },

    /** Component toggles (columns / drape / particles); share-link persisted via layerState options. */
    setParams(params = {}) {
      let changed = false;
      for (const k of Object.keys(DEFAULT_PARAMS)) {
        if (typeof params[k] === 'boolean' && params[k] !== _params[k]) { _params[k] = params[k]; changed = true; }
      }
      if (changed) { applyVisibility(); _rowControlsListener?.(); }
      return changed;
    },
    getParams() { return { ..._params }; },
    getRowControls() {
      const chip = (id, label, title) => ({ id, label, active: _params[id], state: _params[id] ? 'active' : 'idle',
        title: `${_params[id] ? 'Hide' : 'Show'} ${title}`, params: { [id]: !_params[id] } });
      return {
        chips: [
          chip('columns', 'Columns', 'per-radar density columns'),
          chip('drape', 'Radar', 'the probable-biological-echo radar image'),
          chip('particles', 'Flow', 'the illustrative migration flow particles'),
        ],
        legend: birdsLegend(_params),
      };
    },
    setRowControlsListener(listener) { _rowControlsListener = typeof listener === 'function' ? listener : null; },
    /** blocked() true = a ground click belongs to another tool (What lives here, armed) and must not open a radar. */
    setGroundClickGuard(blocked) { _groundClickBlocked = typeof blocked === 'function' ? blocked : () => false; },
    /**
     * True when a bare-globe click at this window position opens a radar's popup (review #211): an unarmed What lives here
     * then leaves the click to the radar instead of reading the value layers over it.
     */
    claimsGroundClick(position) { return Boolean(_viewer && radarEntityUnder(_viewer, position)); },

    /** Rebuild the per-radar columns from a FeatureCollection. Returns the count. */
    _renderColumns(gj, nights = null, seasons = null) {
        _dataSource.entities.removeAll();
        _columnSites = gj.features.map((f) => ({ site: f.properties?.site, lon: f.geometry?.coordinates?.[0], lat: f.geometry?.coordinates?.[1] }));
        let count = 0;
        for (const f of gj.features) {
          count++;
          _dataSource.entities.add(columnEntity(f, 'birds', (p, h) => describe(p, h, nights?.sites?.[p.site] ?? null, Date.now(), seasons)));
        }
        return count;
    },

    async update() {
      if (_mode === 'replay') return true; // the 10-min poll must not overwrite a selected frame
      try {
        const res = await fetch(`${DATA_URL}?t=${Date.now()}`);
        if (!res.ok) { _lastError = `birds.geojson HTTP ${res.status}`; return false; }
        const gj = await res.json();
        if (!gj || !Array.isArray(gj.features)) { _lastError = 'Malformed birds.geojson'; return false; }
        await this._loadNights();
        await this._loadSeasons();
        _count = this._renderColumns(gj, _nights, _seasons);
        _generatedAt = gj.generated_at ?? null;
        await this._updateField();
        if (_manifest !== null) await this._loadManifest(true); // pick up frames the cron added since load
        _lastUpdate = Date.now();
        _lastError = null;
        console.log(`[Data:Birds] Updated: ${_count} radars, generated ${_generatedAt}`);
        return true;
      } catch (e) {
        console.warn('[Data:Birds] Fetch error:', e);
        _lastError = 'birds.geojson network error';
        return false;
      }
    },

    /** Night totals for the popups. A failed fetch keeps the last good file and is reported in getStats(). */
    async _loadNights() {
      try {
        const res = await fetch(`${NIGHTS_URL}?t=${Date.now()}`);
        if (!res.ok) { _nightsError = `birds_nights.json HTTP ${res.status}`; return; }
        const doc = await res.json();
        if (!doc || typeof doc.sites !== 'object' || doc.sites === null) { _nightsError = 'Malformed birds_nights.json'; return; }
        _nights = doc; _nightsError = null;
      } catch (e) {
        console.warn('[Data:Birds] Nights fetch error:', e);
        _nightsError = 'birds_nights.json network error';
      }
    },

    /** Season totals for the popups, refetched at most hourly. A failed fetch keeps the last good file. */
    async _loadSeasons() {
      if (_seasons && Date.now() - _seasonsAt < SEASONS_REFETCH_MS) return;
      try {
        const res = await fetch(`${SEASONS_URL}?t=${Date.now()}`);
        if (!res.ok) { _seasonsError = `birds_seasons.json HTTP ${res.status}`; return; }
        const doc = await res.json();
        if (!doc || typeof doc.seasons !== 'object' || doc.seasons === null) { _seasonsError = 'Malformed birds_seasons.json'; return; }
        _seasons = doc; _seasonsAt = Date.now(); _seasonsError = null;
      } catch (e) {
        console.warn('[Data:Birds] Seasons fetch error:', e);
        _seasonsError = 'birds_seasons.json network error';
      }
    },

    /** Replay: show one archived hourly frame. Deterministic particle seed per frame. */
    async _showFrame(id) {
      if (!_manifest || !_manifest.frames[id] || !_viewer) return;
      const gen = ++_gen;
      const m = _manifest.frames[id];
      const [gjRes, fjRes] = await Promise.all([fetch(`${m.dir}/birds.geojson`), fetch(`${m.dir}/field.json`)]);
      if (gen !== _gen) return;
      if (!gjRes.ok || !fjRes.ok) { _lastError = `frame ${id} missing`; return; }
      const gj = await gjRes.json(); const fj = await fjRes.json();
      if (gen !== _gen) return;
      _count = this._renderColumns(gj);
      _generatedAt = id;
      const drapes = fj.drape && fj.bounds ? [{ url: fj.drape, bounds: fj.bounds }] : [];
      await setDrapes(drapes, gen);
      if (gen !== _gen) return;
      if (fj.png) {
        const img = await loadFieldImage(fj.png, false);
        if (gen !== _gen) return;
        _rng = seededRandom(frameSeed(id));
        this._applyField(fj, img);
      } else {
        _field = null;
        if (_points) for (let i = 0; i < _points.length; i++) _points.get(i).show = false;
      }
      _lastUpdate = Date.now(); _lastError = null;
    },

    _applyField(fj, img) {
      const { cdf, total } = buildSpawnCdf(img.rgba, img.w, img.h);
      if (total <= 0 && _points) { for (let i = 0; i < _points.length; i++) _points.get(i).show = false; }
      const b = fj.bounds;
      _field = { cdf, total, w: img.w, h: img.h, bounds: b, sites: fj.sites || [],
        cellLon: (b.east - b.west) / img.w, cellLat: (b.north - b.south) / img.h,
        cellDeg: (b.north - b.south) / img.h };
      _particles = new Array(PARTICLE_COUNT);
      reseed();
    },

    /**
     * Fetch the archive manifest. `refresh=true` re-reads it, so frames added
     * while the page is open widen the slider instead of a memoised manifest
     * freezing it for the page's life (panel audit 2026-09-11). New frames sort
     * after existing ones, so replay indices stay valid.
     *
     * The archive is written by pipeline/build_archive.py. Since 2026-09-22 a
     * daily cron (pipeline/run_archive.sh, 08:35 local) appends the previous
     * night's 00-12 UTC frames in one batch and prunes to 14 nights, so a
     * refresh during the day usually returns the same span. This comment once
     * claimed a cron appended a frame every hour when none existed, which is
     * the belief the stale-archive defect rested on. getObservedExtent() below
     * reports the real span either way, so the bar never advertises hours the
     * archive does not hold.
     */
    async _loadManifest(refresh = false) {
      if (_manifest !== null && !refresh) return _manifest;
      try {
        const res = await fetch(`${MANIFEST_URL}?t=${Date.now()}`);
        if (!res.ok) { if (_manifest === null) _manifest = false; return _manifest; }
        const m = await res.json();
        m.ids = Object.keys(m.frames || {}).sort();
        if (!m.ids.length) { if (_manifest === null) _manifest = false; return _manifest; }
        _manifest = m;
      } catch { if (_manifest === null) _manifest = false; }
      return _manifest;
    },

    /** Enter replay at a frame index; leave with setMode('live'). */
    async seek(index) {
      if (!_manifest || !_manifest.ids.length) return;
      const i = Math.max(0, Math.min(_manifest.ids.length - 1, Math.floor(index)));
      _mode = 'replay';
      _replay = { ..._replay, index: i, frameId: _manifest.ids[i] };
      clearTimeout(_seekTimer);
      _seekTimer = setTimeout(() => { this._showFrame(_manifest.ids[i]); }, SEEK_DEBOUNCE_MS);
    },

    async setMode(mode) {
      if (mode === 'live' && _mode !== 'live') {
        _mode = 'live'; _rng = Math.random; ++_gen; _replay = null;
        await this.update();
      }
    },
    getMode() { return _mode; },
    getReplayInfo() { return _manifest ? { frames: _manifest.ids.length, index: _replay?.index ?? null, frameId: _replay?.frameId ?? null } : null; },

    /**
     * Shared observed-time hook (src/observedTime.js): show the newest archived
     * hourly frame at or before `iso`; null returns to live. An instant before
     * the archive start has nothing to show and returns false.
     */
    async setObservedTime(iso) {
      if (!iso) { await this.setMode('live'); return true; }
      const m = await this._loadManifest();
      if (!m) return false;
      const id = frameIdAtOrBefore(m.ids, iso);
      if (!id) return false;
      if (_mode === 'replay' && _replay?.frameId === id) return true;
      _mode = 'replay';
      _replay = { index: m.ids.indexOf(id), frameId: id };
      clearTimeout(_seekTimer);
      await this._showFrame(id);
      return true;
    },

    /**
     * Shared observed-time hook: the span this layer can actually serve, read off
     * the archive manifest (frame ids are UTC hours, 'YYYY-MM-DDTHH'). The bar's
     * domain is the union of these across enabled layers, so it stops where the
     * frames stop rather than at a 30-day constant nothing checked.
     */
    async getObservedExtent() {
      const m = await this._loadManifest(true);
      if (!m || !m.ids.length) return null;
      const ms = (id) => Date.parse(`${id}:00:00Z`);
      const startMs = ms(m.ids[0]);
      const endMs = ms(m.ids[m.ids.length - 1]);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return null;
      return { startMs, endMs };
    },

    /** Field JSON → drapes + particle seed. Absent field file is not an error (M1 data only). */
    async _updateField() {
      if (!_viewer || typeof document === 'undefined') return;
      const res = await fetch(`${FIELD_URL}?t=${Date.now()}`);
      if (res.status === 404) { _field = null; removeImagery(); return; }
      if (!res.ok) throw new Error(`birds_field.json HTTP ${res.status}`);
      const fj = await res.json();
      const gen = ++_gen;
      await setDrapes((fj.sites || []).map((s) => ({ url: s.png, bounds: s.bounds, bust: true })), gen);
      if (gen !== _gen) return;
      const img = await loadFieldImage(fj.png, true);
      if (gen !== _gen) return;
      this._applyField(fj, img);
      console.log(`[Data:Birds] Field: ${_imagery.length} drapes, ${_field.total > 0 ? PARTICLE_COUNT : 0} particles`);
    },

    destroy(viewer) {
      this.disable();
      removeImagery();
      _replay = null; _manifest = null; _mode = 'live';
      _params = { ...DEFAULT_PARAMS }; _fade = 1;
      if (_clickHandler) { _clickHandler.destroy(); _clickHandler = null; }
      if (_points && viewer.scene?.primitives) { viewer.scene.primitives.remove(_points); }
      _points = null; _particles = []; _field = null;
      if (_dataSource) { viewer.dataSources.remove(_dataSource, true); _dataSource = null; }
      _viewer = null;
      _count = 0; _lastUpdate = null; _lastError = null; _generatedAt = null;
      _nights = null; _nightsError = null;
      _seasons = null; _seasonsAt = 0; _seasonsError = null;
    },

    getAnalystRecords(maxCount = 2000) {
      if (!_dataSource || !_dataSource.show) return [];
      const now = Cesium.JulianDate.now();
      return _dataSource.entities.values.slice(0, maxCount).map((e, i) => {
        const p = e.properties;
        const get = (k) => p?.[k]?.getValue(now);
        return mapBirdRecord({
          site: get('site'), name: get('name'), density_birds_km3: get('density_birds_km3'),
          heading_deg: get('heading_deg'), speed_ms: get('speed_ms'), peak_altitude_m: get('peak_altitude_m'),
          scan_time: get('scan_time'), stale: get('stale'), lat: get('lat'), lon: get('lon'),
        }, i);
      });
    },

    getStats() {
      return { count: _count, lastUpdate: _lastUpdate, error: _lastError, generatedAt: _generatedAt,
        drapes: _imagery.length, particles: _field && _field.total > 0 ? PARTICLE_COUNT : 0, mode: _mode,
        nightsError: _nightsError, seasonsError: _seasonsError };
    },
  };
  return layer;
}

const birdsLayer = createBirdsLayer();
export default birdsLayer;
