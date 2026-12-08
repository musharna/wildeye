// src/bio/gbif.test.mjs — GBIF / iNaturalist request builders, parsers and client behaviour (no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LICENSES, yearRange, yearLabel, densityTileTemplate, effortTileTemplate, speciesNearUrl, gbifPortalUrl, parseSpeciesNear,
  LIFE_GROUPS, NEAR_GROUP_SPECIES_LIMIT, nearGroupUrl, vernacularNamesUrl, commonEnglishName, QUALIFIED_NAME,
  inatSuggestUrl, parseInatSuggest, gbifSuggestUrl, parseGbifSuggest, gbifMatchUrl, parseGbifMatch,
  speciesUrl, parseSpeciesName, createRateLimiter, createPool, fetchJson, RequestError, createBioClient, circlePolygonWkt, RADII_KM,
  polygonRefusal, gbifPortalAnyLocationUrl, SPECIES_MAP_LEGEND, SPECIES_TILE_SIZE_PX,
  RATE_LIMIT_RETRIES, RATE_LIMIT_DEFAULT_WAIT_MS, datasetUrl, parseDataset, datasetHref, taxonDatasetsUrl, parseTaxonDatasets, gbifPortalTaxonUrl, GBIF_BACKBONE_CHECKLIST_KEY, SEARCH_POLYGON_VERTICES,
} from './gbif.js';

const NOW = new Date('2026-09-13T12:00:00Z');
const ok = (body) => ({ ok: true, status: 200, json: async () => body });
const httpError = (status) => ({ ok: false, status, json: async () => ({}) });
const INAT_RG = '50c9509d-22c7-4a22-a47d-8c48425ef4a7'; // iNaturalist Research-grade Observations
const EBIRD_EOD = '4fa7b334-ce0d-4e88-aaae-2e0c138d049e';
// R-7u: one what-lives-here search lists the top 20 species and the top 5 datasets, each facet with its own limit (live 2026-09-14:
// SPECIES_KEY 20 counts and DATASET_KEY 5 counts from one request with the polygon).
// The area search counts the records and names the datasets; the species come from one search per life group (nearGroupUrl).
const assertNearFacets = (url, where) => {
  assert.deepEqual(url.searchParams.getAll('facet'), ['datasetKey'], where);
  assert.equal(url.searchParams.get('datasetKey.facetLimit'), '5', where);
  assert.equal(url.searchParams.has('facetLimit'), false, `${where}: the dataset facet's own limit`);
};

test('years: recent is the last 10 calendar years including this one; all has no filter', () => {
  assert.deepEqual(yearRange('recent', NOW), { from: 2017, to: 2026 });
  assert.equal(yearRange('all', NOW), null);
  assert.equal(yearLabel('recent', NOW), '2017–2026');
  assert.equal(yearLabel('all', NOW), 'all years');
  assert.throws(() => yearRange('decade', NOW), /unknown years/);
});

test('density tiles use the adhoc endpoint with both licence filters and the year range', () => {
  // GBIF's density endpoint ignores license= (byte-identical tiles with and without it, 2026-09-13).
  const tile = (years) => new URL(densityTileTemplate({ taxonKey: 5133088, years, now: NOW }).replace('{z}/{x}/{y}', '0/0/0'));
  const recent = tile('recent');
  assert.equal(recent.origin + recent.pathname, 'https://api.gbif.org/v2/map/occurrence/adhoc/0/0/0@1x.png');
  assert.deepEqual(LICENSES, ['CC0_1_0', 'CC_BY_4_0']);
  assert.deepEqual(recent.searchParams.getAll('license'), LICENSES);
  assert.equal(recent.searchParams.get('taxonKey'), '5133088');
  assert.equal(recent.searchParams.get('year'), '2017,2026');
  assert.equal(recent.searchParams.get('srs'), 'EPSG:3857', 'Web Mercator tiles, the default tiling scheme of Cesium UrlTemplateImageryProvider');
  // R-7t, the user's choice 2026-09-14: GBIF's unbinned scaled circles. Binned hexagons drew record-bearing cells empty at fine sizes
  // and painted ocean at coarse ones; unbinned, every record-bearing cell is a circle (spec: Implementation notes).
  assert.equal(recent.searchParams.get('style'), 'scaled.circles');
  for (const key of ['bin', 'hexPerTile', 'squareSize']) assert.equal(recent.searchParams.has(key), false, `${key}: unbinned cells take no bin parameter`);
  assert.equal(tile('all').searchParams.has('year'), false);
  const template = densityTileTemplate({ taxonKey: 1, years: 'all', now: NOW });
  assert.ok(template.includes('/{z}/{x}/{y}@1x.png?'), `Cesium placeholders stay unencoded: ${template}`);
  assert.equal(template.includes('{hexPerTile}'), false, template);
  // GBIF serves @1x PNG tiles 512 px square (techdocs maps v2: "normally 512px wide squares"; 512x512 measured 2026-09-14), and the
  // species provider declares that size: at Cesium's default of 256 every GBIF pixel was drawn at about half size.
  assert.equal(SPECIES_TILE_SIZE_PX, 512);
  assert.throws(() => densityTileTemplate({ taxonKey: 0, years: 'all', now: NOW }), /taxonKey/);
});

test('effort tiles: adhoc vector tiles of every CC0 / CC BY record of one class, in the species map\'s years, unbinned', () => {
  const tile = (years) => new URL(effortTileTemplate({ classKey: 367, years, now: NOW }).replace('{z}/{x}/{y}', '2/1/1'));
  const recent = tile('recent');
  // adhoc: the precomputed density tiles ignore license= and came back empty with no taxon (probed 2026-09-30). A vector tile carries each
  // feature's record count, so the veil counts records rather than reading colours; GBIF's hexagons (bin=hex) left recorded places empty.
  assert.equal(recent.origin + recent.pathname, 'https://api.gbif.org/v2/map/occurrence/adhoc/2/1/1.mvt');
  assert.equal(recent.searchParams.get('taxonKey'), '367');
  assert.equal(recent.searchParams.get('checklistKey'), GBIF_BACKBONE_CHECKLIST_KEY);
  assert.deepEqual(recent.searchParams.getAll('license'), ['CC0_1_0', 'CC_BY_4_0']);
  assert.equal(recent.searchParams.get('year'), '2017,2026');
  assert.equal(recent.searchParams.get('srs'), 'EPSG:3857');
  for (const key of ['bin', 'hexPerTile', 'squareSize', 'style']) assert.equal(recent.searchParams.has(key), false, key);
  // differs from the species map only where the spec says: the taxon and the format (no style: nothing is drawn by GBIF)
  const species = new URL(densityTileTemplate({ taxonKey: 367, years: 'recent', now: NOW }).replace('{z}/{x}/{y}', '2/1/1'));
  for (const [key, value] of species.searchParams) if (!['style'].includes(key)) assert.deepEqual(recent.searchParams.getAll(key), species.searchParams.getAll(key), key);
  assert.equal(tile('all').searchParams.has('year'), false);
  assert.ok(effortTileTemplate({ classKey: 212, years: 'all', now: NOW }).includes('/{z}/{x}/{y}.mvt?'));
  for (const bad of [0, null, undefined, 3.5, '367']) assert.throws(() => effortTileTemplate({ classKey: bad, years: 'all', now: NOW }), /classKey/);
});

// R-7t: GBIF draws each unbinned cell as a circle whose size, fill, opacity and line are set by its record count, in the classes of the
// tile style (github.com/gbif/maps mapnik-server/src/main/node/cartocss/scaled-circles.mss, last changed in 9dd3dba827d1, read
// 2026-09-14). The legend is those classes, so the style the tiles use must have an entry here and the legend must match it: changing
// the style without the legend fails. Row: [upper bound, marker-width px, marker-fill, marker-opacity, marker-line-color, marker-line-width px].
const STYLE_CLASSES = {
  'scaled.circles': [
    [10, 6, '#fed976', 1.0, '#fe9724', 1],
    [100, 7, '#fd8d3c', 0.8, '#fd5b24', 0],
    [1000, 10, '#fd8d3c', 0.7, '#fd471d', 0],
    [10000, 16, '#f03b20', 0.6, '#f01129', 0],
    [null, 30, '#bd0026', 0.6, '#bd0047', 0],
  ],
};

test('the species map legend is the record-count classes of the style the tiles use, each swatch in the colour the globe draws it', () => {
  const style = new URL(densityTileTemplate({ taxonKey: 5133088, years: 'all', now: NOW }).replace('{z}/{x}/{y}', '0/0/0')).searchParams.get('style');
  assert.equal(SPECIES_MAP_LEGEND.style, style, 'the legend describes the style the tiles are drawn with');
  assert.ok(Object.hasOwn(STYLE_CLASSES, style), `no class table for ${style}: read its .mss in github.com/gbif/maps`);
  assert.deepEqual(SPECIES_MAP_LEGEND.classes.map((c) => [c.upTo, c.widthPx, c.fill, c.opacity, c.lineColor, c.lineWidthPx]), STYLE_CLASSES[style]);
  // B2 / S4: each swatch is its class's circles as the globe draws them at the default 12,000 km view (camera straight down over lon -90,
  // lat 30, 1400x900, Esri World Imagery), measured with scripts/species-legend-probe.mjs and species-legend-colours.py, each circle's class
  // read from its tile's own record count: the three lowest classes in the default Last 10 years map ('centre' sampling, 3 runs), and the two
  // highest, which have no circle there, in the All years map ('single' sampling: the pixels no other circle covers, 2 runs). `years` names
  // the map each colour was measured in; no colour is predicted any more.
  assert.deepEqual(SPECIES_MAP_LEGEND.classes.map((c) => [c.color, c.years]), [
    ['#e4d9ac', 'recent'], ['#d5aa78', 'recent'], ['#cea878', 'recent'], ['#be7861', 'all'], ['#ad5466', 'all'],
  ]);
  assert.ok(SPECIES_MAP_LEGEND.classes.every((c) => !Object.hasOwn(c, 'predicted')), 'no swatch is predicted');
  // Swatch sizes keep the style's order. I3: the caption says what was measured: the colours are as seen from far out, and closer up the
  // circles look stronger, not brighter (at the 1,700 km Upper Midwest view the <=100 and <=1k circles are about 10 L* darker and twice as
  // saturated as their swatches).
  assert.ok(SPECIES_MAP_LEGEND.classes.every((c, i, all) => i === 0 || c.widthPx > all[i - 1].widthPx), 'sizes grow with the class');
  assert.equal(SPECIES_MAP_LEGEND.caption, 'Records per circle · colors as seen from far out; closer up they look stronger');
  assert.ok(Object.isFrozen(SPECIES_MAP_LEGEND) && Object.isFrozen(SPECIES_MAP_LEGEND.classes) && SPECIES_MAP_LEGEND.classes.every(Object.isFrozen));
});

test('species near a point: a polygon around it, both licences, years, clean coordinates, the dataset facet', () => {
  const url = new URL(speciesNearUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'recent', now: NOW }));
  assert.equal(url.origin + url.pathname, 'https://api.gbif.org/v1/occurrence/search');
  // gbif.org has no distance filter (its location filter is `geometry`), so the search uses the polygon the gbif.org link uses (R-7b).
  assert.match(url.searchParams.get('geometry') ?? '', /^POLYGON\(\(-110\.\d+ 44\.\d+(,-?\d+(\.\d+)? -?\d+(\.\d+)?)+\)\)$/);
  assert.equal(url.searchParams.has('geoDistance'), false);
  assert.deepEqual(url.searchParams.getAll('license'), LICENSES);
  assert.equal(url.searchParams.get('year'), '2017,2026');
  for (const [key, value] of [['hasCoordinate', 'true'], ['hasGeospatialIssue', 'false'], ['limit', '0']]) {
    assert.equal(url.searchParams.get(key), value, key);
  }
  assertNearFacets(url, 'polygon search');
  assert.throws(() => speciesNearUrl({ lat: 44, lon: -110, radiusKm: 5, years: 'all', now: NOW }), /radius/);
  assert.throws(() => speciesNearUrl({ lat: Number.NaN, lon: -110, radiusKm: 10, years: 'all', now: NOW }), /lat/);
});

test('the gbif.org link carries the search geometry byte for byte, its geospatial-issue filter, both licences and the years, and no geo_distance', () => {
  // gbif.org (gbif-web) keeps only its config fields; `geo_distance` is not one, so a link with it opens with no location filter.
  const rawGeometry = (href) => (href.match(/[?&]geometry=([^&]*)/) || [])[1] ?? null;
  // a rounded point and an unrounded one, as a Cesium click gives
  for (const args of [{ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'recent', now: NOW }, { lat: 44.463728192, lon: -110.829104417, radiusKm: 50, years: 'recent', now: NOW }]) {
    const searchHref = speciesNearUrl(args);
    const portalHref = gbifPortalUrl(args);
    const search = new URL(searchHref);
    const portal = new URL(portalHref);
    assert.equal(portal.origin + portal.pathname, 'https://www.gbif.org/occurrence/search');
    assert.ok(search.searchParams.get('geometry'), 'the search sends a geometry');
    assert.equal(portal.searchParams.get('geometry'), search.searchParams.get('geometry'));
    assert.equal(rawGeometry(portalHref), rawGeometry(searchHref), 'encoded geometry values are byte-identical');
    for (const key of ['geo_distance', 'geoDistance']) assert.equal(portal.searchParams.has(key), false, key);
    assert.deepEqual(portal.searchParams.getAll('license'), LICENSES);
    assert.equal(portal.searchParams.get('year'), '2017,2026');
    // The card shows the search's count, so the link carries the search's geospatial-issue filter too (gbif-web lists hasGeospatialIssue among
    // its occurrence search fields): on 2026-09-14 a 50 km link without it counted 222,689 records where the card said 217,508.
    assert.equal(portal.searchParams.get('hasGeospatialIssue'), 'false');
    assert.equal(portal.searchParams.get('hasGeospatialIssue'), search.searchParams.get('hasGeospatialIssue'));
  }
  assert.equal(new URL(gbifPortalUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'all', now: NOW })).searchParams.has('year'), false);
});

test('circlePolygonWkt: a closed counter-clockwise ring of SEARCH_POLYGON_VERTICES (32) vertices on the circle, 5 decimals; no pole, no antimeridian', () => {
  // One vertex count for the search, its gbif.org link and the outline: gbif.org failed a 64-vertex link in a real browser (next test).
  assert.equal(SEARCH_POLYGON_VERTICES, 32);
  const R = 6371.0088;
  const rad = Math.PI / 180;
  const haversineKm = ([lon1, lat1], [lon2, lat2]) => {
    const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const ring = (wkt) => {
    const body = wkt.match(/^POLYGON\(\((.*)\)\)$/)?.[1];
    assert.ok(body, `not a WKT polygon: ${wkt.slice(0, 60)}`);
    return body.split(',').map((pair) => {
      const parts = pair.split(' ');
      assert.equal(parts.length, 2, pair);
      for (const part of parts) assert.match(part, /^-?\d+(\.\d{1,5})?$/, 'a plain decimal with at most 5 decimals');
      return parts.map(Number);
    });
  };
  // Yellowstone (the probe point), an unrounded click, the equator, the southern hemisphere, and the 85° limit both ways
  for (const [lat, lon] of [[44.46, -110.83], [44.463728192, -110.829104417], [0, 0], [-33.92, 18.42], [85, 20], [-85, -20]]) {
    for (const radiusKm of RADII_KM) {
      const where = `${lat},${lon} ${radiusKm} km`;
      const points = ring(circlePolygonWkt({ lat, lon, radiusKm }));
      assert.equal(points.length, SEARCH_POLYGON_VERTICES + 1, where);
      assert.deepEqual(points[SEARCH_POLYGON_VERTICES], points[0], `${where}: closed`);
      const worst = Math.max(...points.slice(0, SEARCH_POLYGON_VERTICES).map((p) => Math.abs(haversineKm([lon, lat], p) / radiusKm - 1)));
      assert.ok(worst <= 0.005, `${where}: a vertex is ${(worst * 100).toFixed(3)}% off the radius`);
      let twiceArea = 0; // shoelace in lon/lat, centred on the point
      for (let i = 0; i < SEARCH_POLYGON_VERTICES; i += 1) twiceArea += (points[i][0] - lon) * (points[i + 1][1] - lat) - (points[i + 1][0] - lon) * (points[i][1] - lat);
      assert.ok(twiceArea > 0, `${where}: counter-clockwise`);
    }
  }
  assert.equal(ring(circlePolygonWkt({ lat: 10, lon: 10, radiusKm: 10, vertices: 16 })).length, 17);
  assert.equal(new URL(speciesNearUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'all', now: NOW })).searchParams.get('geometry'), circlePolygonWkt({ lat: 44.46, lon: -110.83, radiusKm: 10 }));

  // Polygons are built only within ±85° latitude, a fixed safety margin for every radius (a ring reaches past a pole only within
  // one radius of it, 0.45° for 50 km), and away from ±180°, where a ring cannot be one GBIF polygon. circlePolygonWkt and the
  // gbif.org polygon link refuse such a circle, polygonRefusal says why, and the search falls back to geoDistance (next test).
  for (const lat of [85.001, -85.001, 89.9]) {
    assert.throws(() => circlePolygonWkt({ lat, lon: 0, radiusKm: 10 }), /85/);
    assert.match(polygonRefusal({ lat, lon: 0, radiusKm: 10 }) ?? '', /85/);
  }
  assert.throws(() => gbifPortalUrl({ lat: -86, lon: 0, radiusKm: 10, years: 'all', now: NOW }), /85/);
  // A ring with a longitude past ±180° would be a wrong polygon, so it throws; the same circle just inside is fine.
  assert.throws(() => circlePolygonWkt({ lat: 0, lon: 179.9, radiusKm: 50 }), /antimeridian/);
  assert.throws(() => circlePolygonWkt({ lat: 60, lon: -179.5, radiusKm: 50 }), /antimeridian/);
  assert.match(polygonRefusal({ lat: 60, lon: -179.5, radiusKm: 50 }) ?? '', /antimeridian/);
  assert.equal(ring(circlePolygonWkt({ lat: 0, lon: 179.5, radiusKm: 50 })).length, SEARCH_POLYGON_VERTICES + 1);
  assert.equal(polygonRefusal({ lat: 0, lon: 179.5, radiusKm: 50 }), null);
  assert.equal(polygonRefusal({ lat: 85, lon: 20, radiusKm: 50 }), null);
  for (const bad of [{ radiusKm: 0 }, { radiusKm: Number.NaN }, { vertices: 2 }, { vertices: 6.5 }, { lon: 181 }]) {
    assert.throws(() => circlePolygonWkt({ lat: 0, lon: 0, radiusKm: 10, ...bad }), /circlePolygonWkt/, JSON.stringify(bad));
  }
});

// 1,000 characters is a margin under a real-browser failure, not a documented GBIF limit. On 2026-09-14 gbif.org opened a 1,508-character
// link (10 km, 64 vertices) to 0 results or an error, and links of 464 to 1,253 characters to records; the cause is unknown upstream. The
// longest links have the longest coordinates: every vertex with a 3-digit negative longitude and a 2-digit negative latitude, which a ring
// just inside the ±85° and ±180° refusal limits gives.
test('gbif.org area links stay at most 1,000 characters at every radius, for the longest coordinates a polygon can have', () => {
  const lengths = [];
  for (const radiusKm of RADII_KM) {
    const lat = -84.9;
    let lon = -180;
    while (polygonRefusal({ lat, lon, radiusKm }) !== null) lon = Number((lon + 0.01).toFixed(2));
    assert.match(polygonRefusal({ lat, lon: lon - 0.05, radiusKm }) ?? '', /antimeridian/, `${radiusKm} km: the ring sits at the antimeridian limit`);
    const href = gbifPortalUrl({ lat, lon, radiusKm, years: 'recent', now: NOW });
    const pairs = new URL(href).searchParams.get('geometry').match(/^POLYGON\(\((.*)\)\)$/)[1].split(',');
    assert.equal(pairs.length, SEARCH_POLYGON_VERTICES + 1);
    for (const pair of pairs) assert.match(pair, /^-1\d\d\.\d+ -8\d\.\d+$/, `${radiusKm} km: the longest coordinates`);
    assert.ok(href.length <= 1000, `${radiusKm} km at ${lat},${lon}: the gbif.org link is ${href.length} characters`);
    lengths.push(href.length);
  }
  // R9-M2: the cases above reach 869–875 characters, and nearby centres 889. The bound over every polygon puts each of the ring's
  // SEARCH_POLYGON_VERTICES + 1 vertices at the longest a vertex can be, a 3-digit negative longitude and a 2-digit negative latitude with
  // 5 decimals, in the link with the most filters (the recent years).
  const longestVertex = '-179.99999 -84.99999';
  assert.match(longestVertex, /^-1\d\d\.\d{5} -8\d\.\d{5}$/);
  const bound = new URL(gbifPortalUrl({ lat: 0, lon: 0, radiusKm: 50, years: 'recent', now: NOW }));
  bound.searchParams.set('geometry', `POLYGON((${Array(SEARCH_POLYGON_VERTICES + 1).fill(longestVertex).join(',')}))`);
  assert.ok(Math.max(...lengths) <= bound.href.length, `the bound (${bound.href.length}) is at least every case (${lengths.join(', ')})`);
  assert.ok(bound.href.length <= 1000, `every ${SEARCH_POLYGON_VERTICES}-vertex gbif.org area link is at most ${bound.href.length} characters`);
  console.log(`longest possible gbif.org area link at ${SEARCH_POLYGON_VERTICES} vertices: ${bound.href.length} characters; cases: ${lengths.join(', ')}`);
});

// F9: a circle that cannot be a polygon was searched with geoDistance before the polygon change, and still is.
test('a circle that cannot be a polygon (beyond 85° or across ±180°) is searched with geoDistance; an ordinary one with the polygon', () => {
  for (const args of [{ lat: 86, lon: 0, radiusKm: 10 }, { lat: -89.9, lon: 45, radiusKm: 50 }, { lat: 0, lon: 180, radiusKm: 1 }, { lat: 60, lon: -179.5, radiusKm: 50 }]) {
    const where = JSON.stringify(args);
    const url = new URL(speciesNearUrl({ ...args, years: 'recent', now: NOW }));
    assert.equal(url.origin + url.pathname, 'https://api.gbif.org/v1/occurrence/search', where);
    assert.equal(url.searchParams.has('geometry'), false, where);
    assert.equal(url.searchParams.get('geoDistance'), `${args.lat.toFixed(4)},${args.lon.toFixed(4)},${args.radiusKm}km`, where);
    assert.deepEqual(url.searchParams.getAll('license'), LICENSES, where);
    assert.equal(url.searchParams.get('year'), '2017,2026', where);
    for (const [key, value] of [['hasCoordinate', 'true'], ['hasGeospatialIssue', 'false'], ['limit', '0']]) {
      assert.equal(url.searchParams.get(key), value, `${where} ${key}`);
    }
    assertNearFacets(url, where);
  }
  const ordinary = new URL(speciesNearUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'recent', now: NOW }));
  assert.equal(ordinary.searchParams.has('geoDistance'), false, 'positive control: an ordinary point sends no geoDistance');
  assert.match(ordinary.searchParams.get('geometry') ?? '', /^POLYGON\(\(/, 'positive control: an ordinary point sends the polygon');
});

test('the gbif.org link with no location filter keeps the checklist, both licences and the years, and nothing else', () => {
  const recent = new URL(gbifPortalAnyLocationUrl({ years: 'recent', now: NOW }));
  assert.equal(recent.origin + recent.pathname, 'https://www.gbif.org/occurrence/search');
  assert.deepEqual([...recent.searchParams.keys()], ['checklistKey', 'license', 'license', 'year']);
  assert.equal(recent.searchParams.get('checklistKey'), GBIF_BACKBONE_CHECKLIST_KEY);
  assert.deepEqual(recent.searchParams.getAll('license'), LICENSES);
  assert.equal(recent.searchParams.get('year'), '2017,2026');
  assert.deepEqual([...new URL(gbifPortalAnyLocationUrl({ years: 'all', now: NOW })).searchParams.keys()], ['checklistKey', 'license', 'license']);
});

test('parseSpeciesNear reads the total, the SPECIES_KEY facet and the DATASET_KEY facet; no count is an error', () => {
  // shape of a live response, 2026-09-14 (the 10 km polygon around 44.46,-110.83, both facets)
  const live = { offset: 0, limit: 0, endOfRecords: false, count: 28953, results: [], facets: [
    { field: 'SPECIES_KEY', counts: [{ name: '2482492', count: 2743 }, { name: '2490935', count: 1553 }] },
    { field: 'DATASET_KEY', counts: [{ name: EBIRD_EOD, count: 27513 }, { name: INAT_RG, count: 1179 }] },
  ] };
  assert.deepEqual(parseSpeciesNear(live), {
    total: 28953,
    species: [{ key: 2482492, count: 2743 }, { key: 2490935, count: 1553 }],
    datasets: [{ key: EBIRD_EOD, count: 27513 }, { key: INAT_RG, count: 1179 }],
  });
  assert.deepEqual(parseSpeciesNear({ count: 0, facets: [] }), { total: 0, species: [], datasets: [] });
  // A dataset key becomes a request path and a link, so anything but a GBIF dataset UUID with a count is dropped.
  const odd = { count: 2, facets: [{ field: 'DATASET_KEY', counts: [{ name: '../occurrence/1', count: 1 }, { name: INAT_RG, count: 'x' }, { name: INAT_RG.toUpperCase(), count: 1 }] }] };
  assert.deepEqual(parseSpeciesNear(odd).datasets, []);
  assert.throws(() => parseSpeciesNear({ facets: [] }), /count/);
});

// R-7u: the GBIF data user agreement asks users to acknowledge the publishers whose data they use, with a DOI where appropriate, so each
// listed dataset is looked up for its title and DOI. A dataset's licence is not the licence of the records shown (the iNaturalist dataset
// is CC BY-NC while its CC BY records pass the record filter), so the parser does not keep it.
test('dataset lookups: the URL takes only a GBIF dataset UUID; the parser keeps key, title and DOI and refuses a response with no title', () => {
  assert.equal(datasetUrl(INAT_RG), `https://api.gbif.org/v1/dataset/${INAT_RG}`);
  for (const bad of ['', '../occurrence/1', '50c9509d', null, 7]) assert.throws(() => datasetUrl(bad), /dataset key/, String(bad));
  // fields of the live response, 2026-09-14
  const live = { key: INAT_RG, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x', license: 'http://creativecommons.org/licenses/by-nc/4.0/legalcode', publishingOrganizationKey: '28eb1a3f-1c15-4a95-931a-4af90ecb574d' };
  assert.deepEqual(parseDataset(live), { key: INAT_RG, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x' });
  assert.deepEqual(parseDataset({ key: EBIRD_EOD, title: 'EOD – eBird Observation Dataset' }), { key: EBIRD_EOD, title: 'EOD – eBird Observation Dataset', doi: null });
  assert.deepEqual(parseDataset({ key: EBIRD_EOD, title: 'EOD', doi: '' }).doi, null);
  assert.throws(() => parseDataset({ key: INAT_RG, doi: '10.15468/ab3s5x' }), /title/);
  assert.throws(() => parseDataset({ key: INAT_RG, title: '   ' }), /title/);
  assert.throws(() => parseDataset({ title: 'x' }), /key/);
  assert.throws(() => parseDataset(null), /GBIF dataset/);
});

test('a dataset links to its DOI on doi.org, or to its gbif.org page when it has no DOI or an odd one', () => {
  assert.equal(datasetHref({ key: INAT_RG, doi: '10.15468/ab3s5x' }), 'https://doi.org/10.15468/ab3s5x');
  assert.equal(datasetHref({ key: INAT_RG, doi: '10.1234/a.b-c_d(1);2:3/4' }), 'https://doi.org/10.1234/a.b-c_d(1);2:3/4');
  for (const doi of [null, undefined, '', 'javascript:alert(1)', 'doi:10.15468/ab3s5x', 'https://evil.example/10.1234/x', '10.15468/ab 3s5x', '10.15468/<b>', '10.1/x', '10.15468/ab3s5x?x=1', '10.15468/ab3s5x#frag']) {
    assert.equal(datasetHref({ key: INAT_RG, doi }), `https://www.gbif.org/dataset/${INAT_RG}`, String(doi));
  }
  assert.throws(() => datasetHref({ key: 'x', doi: '10.15468/ab3s5x' }), /dataset key/);
});

test('the top datasets of a taxon: an occurrence search with the taxon, both licences, the years and a 3-dataset facet, and its gbif.org link', () => {
  const url = new URL(taxonDatasetsUrl({ taxonKey: 5133088, years: 'recent', now: NOW }));
  assert.equal(url.origin + url.pathname, 'https://api.gbif.org/v1/occurrence/search');
  assert.equal(url.searchParams.get('taxonKey'), '5133088');
  assert.deepEqual(url.searchParams.getAll('license'), LICENSES);
  assert.equal(url.searchParams.get('year'), '2017,2026');
  assert.deepEqual(url.searchParams.getAll('facet'), ['datasetKey']);
  assert.equal(url.searchParams.get('datasetKey.facetLimit'), '3');
  // M1: the same records the map tiles count. adhoc tiles filter hasCoordinate=true and nothing on geospatial issues (gbif/occurrence
  // BaseEsHeatmapRequestBuilder; live 2026-09-14: the z0 tile totals 42,244 = the search with hasCoordinate=true, 42,240 with
  // hasGeospatialIssue=false as well), so the facet search adds hasCoordinate and not hasGeospatialIssue.
  assert.equal(url.searchParams.get('hasCoordinate'), 'true');
  assert.equal(url.searchParams.has('hasGeospatialIssue'), false, 'adhoc tiles keep records with geospatial issues');
  assert.equal(url.searchParams.get('limit'), '0');
  assert.equal(new URL(taxonDatasetsUrl({ taxonKey: 5133088, years: 'all', now: NOW })).searchParams.has('year'), false);
  assert.throws(() => taxonDatasetsUrl({ taxonKey: 0, years: 'all', now: NOW }), /taxonKey/);
  // live 2026-09-14 (monarch, 2017-2026, both licences): count 42534, DATASET_KEY 3 counts
  assert.deepEqual(
    parseTaxonDatasets({ count: 42534, facets: [{ field: 'DATASET_KEY', counts: [{ name: INAT_RG, count: 41111 }, { name: '6ac3f774-d9fb-4796-b3e9-92bf6c81c084', count: 306 }] }] }),
    { total: 42534, datasets: [{ key: INAT_RG, count: 41111 }, { key: '6ac3f774-d9fb-4796-b3e9-92bf6c81c084', count: 306 }] },
  );
  assert.deepEqual(parseTaxonDatasets({ count: 0, facets: [] }), { total: 0, datasets: [] });
  assert.throws(() => parseTaxonDatasets({ facets: [] }), /count/);
  const portal = new URL(gbifPortalTaxonUrl({ taxonKey: 5133088, years: 'recent', now: NOW }));
  assert.equal(portal.origin + portal.pathname, 'https://www.gbif.org/occurrence/search');
  // The link carries the map's coordinate filter too, in the camelCase names gbif.org writes back to its URL. Since 2026-06-18 gbif.org
  // reads taxon keys under Catalogue of Life XR unless told otherwise, and this Backbone key matched 0 records there in a real browser; with
  // the Backbone's checklistKey the same link opened to the monarch's ~42,244 records.
  assert.equal(GBIF_BACKBONE_CHECKLIST_KEY, 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c');
  assert.deepEqual([...portal.searchParams.entries()], [['taxonKey', '5133088'], ['checklistKey', GBIF_BACKBONE_CHECKLIST_KEY], ['hasCoordinate', 'true'], ['license', 'CC0_1_0'], ['license', 'CC_BY_4_0'], ['year', '2017,2026']]);
  assert.deepEqual([...new URL(gbifPortalTaxonUrl({ taxonKey: 5133088, years: 'all', now: NOW })).searchParams.keys()], ['taxonKey', 'checklistKey', 'hasCoordinate', 'license', 'license']);
  // Brief B item 7: the what-lives-here search names the Backbone checklist, and naming a checklist drops the records with no taxon in it
  // (live 2026-09-19, Yellowstone 10 km, last 10 years: 28,959 with none, 28,918 under the Backbone, 28,920 under COL XR). The area links
  // name the same checklist, so the link opens the card's own count.
  assert.deepEqual(new URL(gbifPortalUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'recent', now: NOW })).searchParams.getAll('checklistKey'), [GBIF_BACKBONE_CHECKLIST_KEY]);
  assert.deepEqual(new URL(gbifPortalAnyLocationUrl({ years: 'recent', now: NOW })).searchParams.getAll('checklistKey'), [GBIF_BACKBONE_CHECKLIST_KEY]);
  assert.throws(() => gbifPortalTaxonUrl({ taxonKey: -1, years: 'all', now: NOW }), /taxonKey/);
});

test('name parsers keep the fields the panel shows', () => {
  assert.deepEqual(
    // names and matched_term as iNaturalist answered q=hump on 2026-09-13 (ids illustrative); a result may carry no matched_term
    parseInatSuggest({ results: [
      { id: 1001, name: 'Danaus plexippus', rank: 'species', preferred_common_name: 'Monarch', observations_count: 541746, matched_term: 'Monarch' },
      { id: 11, name: 'Megaptera novaeangliae', rank: 'species', preferred_common_name: 'Humpback Whale', matched_term: 'Hump Whale' },
      { id: 12, name: 'Neotibicen tibicen', rank: 'species', preferred_common_name: 'Swamp Cicada', matched_term: '' },
      { id: 13, name: 'Danaus plexaure', rank: 'species', preferred_common_name: 'Soldier' },
      { id: 2, rank: 'genus' },
    ] }),
    [
      { id: 1001, gbifKey: null, scientificName: 'Danaus plexippus', commonName: 'Monarch', rank: 'species', matchedTerm: 'Monarch' },
      { id: 11, gbifKey: null, scientificName: 'Megaptera novaeangliae', commonName: 'Humpback Whale', rank: 'species', matchedTerm: 'Hump Whale' },
      { id: 12, gbifKey: null, scientificName: 'Neotibicen tibicen', commonName: 'Swamp Cicada', rank: 'species', matchedTerm: null },
      { id: 13, gbifKey: null, scientificName: 'Danaus plexaure', commonName: 'Soldier', rank: 'species', matchedTerm: null },
    ],
  );
  assert.deepEqual(
    parseGbifSuggest([{ key: 6223161, canonicalName: 'Danaus plexaure', scientificName: 'Danaus plexaure (Godart)', rank: 'SPECIES' }]),
    [{ id: null, gbifKey: 6223161, scientificName: 'Danaus plexaure', commonName: null, rank: 'species', matchedTerm: null }],
  );
  // M1 (final review): a match says how GBIF matched the name and which name it matched, so a FUZZY match can be shown as such. Live strict
  // responses of 2026-09-14, trimmed to the fields read: the synonym Megaptera nodosa (EXACT, accepted key 5220086), the monarch (EXACT), the
  // misspelling "Danaus plexippa" (FUZZY), and "Danaus fakeus" (NONE).
  // R12-M3 (re-review): a synonym is mapped as its accepted taxon, so it is named as that taxon, from the response's classification field for its
  // rank when that field's key is the accepted key. The live strict response for "Megaptera nodosus", 2026-09-14, verbatim: FUZZY to the synonym
  // Megaptera nodosa (5220089) of 5220086 Megaptera novaeangliae. "Megaptera nodosa" answered the same with confidence 99 and EXACT.
  const MEGAPTERA_NODOSUS = { usageKey: 5220089, acceptedUsageKey: 5220086, scientificName: 'Megaptera nodosa (Bonnaterre, 1789)', canonicalName: 'Megaptera nodosa', rank: 'SPECIES', status: 'SYNONYM', confidence: 96, matchType: 'FUZZY', kingdom: 'Animalia', phylum: 'Chordata', order: 'Cetacea', family: 'Balaenopteridae', genus: 'Megaptera', species: 'Megaptera novaeangliae', kingdomKey: 1, phylumKey: 44, classKey: 359, orderKey: 733, familyKey: 5313, genusKey: 2440748, speciesKey: 5220086, class: 'Mammalia' };
  assert.deepEqual(parseGbifMatch(MEGAPTERA_NODOSUS), { key: 5220086, matchType: 'FUZZY', canonicalName: 'Megaptera novaeangliae' });
  assert.deepEqual(parseGbifMatch({ ...MEGAPTERA_NODOSUS, confidence: 99, matchType: 'EXACT' }), { key: 5220086, matchType: 'EXACT', canonicalName: 'Megaptera novaeangliae' });
  // A synonym whose rank field does not carry the accepted key names nothing from the response: null, for a caller that shows the name to look the key up.
  assert.deepEqual(parseGbifMatch({ usageKey: 11, acceptedUsageKey: 22, canonicalName: 'Oldgenus', rank: 'GENUS', genus: 'Oldgenus', genusKey: 11, status: 'SYNONYM', matchType: 'FUZZY' }), { key: 22, matchType: 'FUZZY', canonicalName: null });
  assert.deepEqual(parseGbifMatch({ usageKey: 5133088, scientificName: 'Danaus plexippus (Linnaeus, 1758)', canonicalName: 'Danaus plexippus', status: 'ACCEPTED', confidence: 99, matchType: 'EXACT' }), { key: 5133088, matchType: 'EXACT', canonicalName: 'Danaus plexippus' });
  assert.deepEqual(parseGbifMatch({ usageKey: 5133088, scientificName: 'Danaus plexippus (Linnaeus, 1758)', canonicalName: 'Danaus plexippus', status: 'ACCEPTED', confidence: 97, matchType: 'FUZZY' }), { key: 5133088, matchType: 'FUZZY', canonicalName: 'Danaus plexippus' });
  assert.deepEqual(parseGbifMatch({ confidence: 100, matchType: 'NONE', synonym: false }), { key: null, matchType: 'NONE', canonicalName: null });
  // A response that is not a match fails loud instead of reading as "not in GBIF".
  assert.throws(() => parseGbifMatch({ usageKey: 5133088, canonicalName: 'Danaus plexippus' }), /matchType/);
  assert.throws(() => parseGbifMatch({ matchType: 'FUZZY', canonicalName: 'Danaus plexippus' }), /usageKey/);
  assert.throws(() => parseGbifMatch({ usageKey: 5133088, matchType: 'FUZZY' }), /name/);
  assert.throws(() => parseGbifMatch(null), /matchType/);
  assert.deepEqual(
    parseSpeciesName({
      key: 5232437, scientificName: 'Branta canadensis (Linnaeus, 1758)', canonicalName: 'Branta canadensis', vernacularName: 'Canada Goose (canadensis Group)', class: 'Aves',
      rank: 'SPECIES', kingdomKey: 1, phylumKey: 44, classKey: 212, orderKey: 1108, familyKey: 2986, genusKey: 2498205,
    }),
    // rank and lineage (ancestor keys, then its own) place the taxon in a geomodel collection (modeledRange.placeTaxon)
    // classKey: the effort map counts the records of the species' class (spec 2026-09-30-effort-layer-design.md)
    { key: 5232437, scientificName: 'Branta canadensis', commonName: 'Canada Goose (canadensis Group)', className: 'Aves', classKey: 212, rank: 'SPECIES', lineage: [1, 44, 212, 1108, 2986, 2498205, 5232437] },
  );
  assert.equal(parseSpeciesName({ key: 7, scientificName: 'A b' }).classKey, null, 'no class key: null, not undefined');
  // a record missing ranks (a kingdom, or an incomplete classification) keeps the keys it has
  assert.deepEqual(parseSpeciesName({ key: 1, canonicalName: 'Animalia', rank: 'KINGDOM', kingdomKey: 1 }).lineage, [1, 1]);
  assert.equal(parseSpeciesName({ key: 7, scientificName: 'A b' }).rank, null);
  assert.equal(parseSpeciesName({ key: 7, scientificName: 'A b' }).scientificName, 'A b');
  assert.throws(() => parseSpeciesName({}), /no key/);
  // R13-M3 nit: an answer with no name fails loud, not as scientificName undefined.
  assert.throws(() => parseSpeciesName({ key: 7 }), /GBIF species: key 7 has no name/);
  assert.throws(() => parseSpeciesName({ key: 7, canonicalName: '', scientificName: '' }), /GBIF species: key 7 has no name/);
  assert.equal(new URL(inatSuggestUrl('red maple')).searchParams.get('q'), 'red maple');
  assert.equal(new URL(inatSuggestUrl('red maple')).pathname, '/v1/taxa/autocomplete');
  assert.equal(new URL(gbifSuggestUrl('Danaus plex')).pathname, '/v1/species/suggest');
  assert.equal(new URL(gbifMatchUrl('Megaptera nodosa')).searchParams.get('strict'), 'true');
  assert.equal(speciesUrl(5232437), 'https://api.gbif.org/v1/species/5232437');
});

test('iNaturalist limiter allows 60 requests in any 60 s window', () => {
  let t = 0;
  const limiter = createRateLimiter({ maxPerWindow: 60, windowMs: 60_000, now: () => t });
  for (let i = 0; i < 60; i += 1) assert.equal(limiter.tryAcquire(), true);
  assert.equal(limiter.tryAcquire(), false);
  t = 59_999;
  assert.equal(limiter.tryAcquire(), false);
  t = 60_000;
  assert.equal(limiter.tryAcquire(), true);
});

test('name lookups never run more than 4 at a time', async () => {
  const pool = createPool(4);
  let active = 0;
  let peak = 0;
  const gates = [];
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const jobs = Array.from({ length: 12 }, () => pool.run(async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => gates.push(resolve));
    active -= 1;
  }));
  while (gates.length < 4) await tick();
  assert.equal(peak, 4);
  while (gates.length) { gates.shift()(); await tick(); await tick(); }
  await Promise.all(jobs);
  assert.equal(peak, 4);
});

// Brief B N-e: the status lines show this message ("GBIF search failed (HTTP 503)"), and at 375 px a line wrapped between "HTTP" and
// "503". The message joins the word and the code with a no-break space (U+00A0), so no status line can split them.
test('fetchJson: HTTP errors carry the status, a hung request times out, a caller abort stays an AbortError', async () => {
  await assert.rejects(fetchJson('https://x.test/a', { fetchImpl: async () => httpError(503) }), (e) => e instanceof RequestError && e.status === 503 && e.message === 'HTTP\u00a0503');
  await assert.rejects(fetchJson('https://x.test/a', { fetchImpl: async () => httpError(429) }), (e) => e.status === 429 && /^HTTP\u00a0429$/.test(e.message) && !/\s/.test(e.message.replace('\u00a0', '')));
  const hang = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  await assert.rejects(fetchJson('https://x.test/b', { fetchImpl: hang, timeoutMs: 20 }), (e) => e instanceof RequestError && e.message === 'timeout');
  const caller = new AbortController();
  const pending = fetchJson('https://x.test/c', { fetchImpl: hang, signal: caller.signal, timeoutMs: 5000 });
  caller.abort();
  await assert.rejects(pending, (e) => e.name === 'AbortError');
  assert.deepEqual(await fetchJson('https://x.test/d', { fetchImpl: async () => ok({ a: 1 }) }), { a: 1 });
});

// R13-M3: match is one request. A synonym whose response does not name its accepted taxon comes back with canonicalName null; the caller
// that shows the name (the SPECIES panel, only for a match that is not EXACT) looks the accepted key up. The live EXACT SUBSPECIES synonym
// "Felis concolor coryi" carries no subspecies field; with a failing species lookup it must still map its accepted key.
// Positive control in the same test: a response that names its accepted taxon is named from the response.
test('match sends one request and leaves an unnamed synonym for its caller to name', async () => {
  const paths = [];
  const client = createBioClient({ fetchImpl: async (url) => {
    paths.push(new URL(url).pathname);
    if (url.includes('/v1/species/match')) return ok({ usageKey: 8356890, acceptedUsageKey: 6164590, scientificName: 'Felis concolor coryi Bangs, 1899', canonicalName: 'Felis concolor coryi', rank: 'SUBSPECIES', species: 'Felis concolor', speciesKey: 7193927, status: 'SYNONYM', confidence: 99, matchType: 'EXACT' });
    return httpError(503);
  } });
  assert.deepEqual(await client.match('Felis concolor coryi'), { key: 6164590, matchType: 'EXACT', canonicalName: null });
  assert.deepEqual(paths, ['/v1/species/match'], 'no lookup from match');
  const named = [];
  const direct = createBioClient({ fetchImpl: async (url) => { named.push(new URL(url).pathname); return ok({ usageKey: 5220089, acceptedUsageKey: 5220086, canonicalName: 'Megaptera nodosa', rank: 'SPECIES', species: 'Megaptera novaeangliae', speciesKey: 5220086, status: 'SYNONYM', matchType: 'FUZZY' }); } });
  assert.deepEqual(await direct.match('Megaptera nodosus'), { key: 5220086, matchType: 'FUZZY', canonicalName: 'Megaptera novaeangliae' });
  assert.deepEqual(named, ['/v1/species/match']);
});

test('suggest: iNaturalist first; GBIF names with a visible notice when it fails; both failing names both', async () => {
  const hosts = [];
  const inatBody = { results: [{ id: 1001, name: 'Danaus plexippus', rank: 'species', preferred_common_name: 'Monarch' }] };
  const gbifBody = [{ key: 5133088, canonicalName: 'Danaus plexippus', rank: 'SPECIES' }];
  const client = createBioClient({ fetchImpl: async (url) => { hosts.push(new URL(url).host); return ok(url.includes('inaturalist') ? inatBody : gbifBody); } });
  assert.deepEqual(await client.suggest('mo'), { source: 'none', items: [] });
  assert.equal(hosts.length, 0, 'fewer than 3 letters sends nothing');
  const first = await client.suggest('monarch');
  assert.equal(first.source, 'inaturalist');
  assert.equal(first.items[0].commonName, 'Monarch');
  assert.deepEqual(hosts, ['api.inaturalist.org']);

  const inatDown = createBioClient({ fetchImpl: async (url) => (url.includes('inaturalist') ? httpError(503) : ok(gbifBody)) });
  const fallback = await inatDown.suggest('monarch');
  assert.equal(fallback.source, 'gbif');
  assert.match(fallback.notice, /iNaturalist didn't answer \(HTTP\u00a0503\)/);
  assert.equal(fallback.items[0].gbifKey, 5133088);

  const bothDown = createBioClient({ fetchImpl: async () => httpError(500) });
  // Critic 10 N-a: each source's failure once, no nested parentheses.
  await assert.rejects(bothDown.suggest('monarch'), { message: 'iNaturalist HTTP\u00a0500, GBIF HTTP\u00a0500' });

  let t = 0;
  const limited = createBioClient({ fetchImpl: async () => ok(inatBody), inatLimiter: createRateLimiter({ maxPerWindow: 1, now: () => t }) });
  await limited.suggest('monarch');
  await assert.rejects(limited.suggest('monarch'), /iNaturalist limit reached/);
});

test('the client looks up a taxon\'s top datasets with one search', async () => {
  const seen = [];
  const body = { count: 42534, facets: [{ field: 'DATASET_KEY', counts: [{ name: INAT_RG, count: 41111 }] }] };
  const client = createBioClient({ fetchImpl: async (url) => { seen.push(url); return ok(body); } });
  assert.deepEqual(await client.taxonDatasets({ taxonKey: 5133088, years: 'recent', now: NOW }), { total: 42534, datasets: [{ key: INAT_RG, count: 41111 }] });
  assert.deepEqual(seen, [taxonDatasetsUrl({ taxonKey: 5133088, years: 'recent', now: NOW })]);
});

// R-7u: dataset lookups behave like name lookups: one shared lookup per key for the session, through the same pool, with no caller
// signal on the shared fetch, a failure forgotten, and a caller's abort rejecting only that caller.
test('dataset lookups go through the pool, cache per key, forget a failure, and an abort rejects only its caller', async () => {
  const base = createPool(4);
  let runs = 0;
  const pool = { run: (job) => { runs += 1; return base.run(job); } };
  let fail = true;
  const urls = [];
  const client = createBioClient({ pool, fetchImpl: async (url) => { urls.push(url); return fail ? httpError(503) : ok({ key: INAT_RG, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x', license: 'CC BY-NC' }); } });
  await assert.rejects(client.dataset(INAT_RG), /HTTP\u00a0503/);
  fail = false;
  assert.deepEqual(await client.dataset(INAT_RG), { key: INAT_RG, title: 'iNaturalist Research-grade Observations', doi: '10.15468/ab3s5x' });
  await client.dataset(INAT_RG);
  assert.deepEqual(urls, [datasetUrl(INAT_RG), datasetUrl(INAT_RG)], 'retried after the failure, cached after the success');
  assert.equal(runs, 2, 'each fetch ran through the pool');
  await assert.rejects(client.dataset('../occurrence/1'), /dataset key/);
  assert.equal(urls.length, 2, 'a bad key sends nothing');

  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const releases = [];
  const signals = [];
  const pending = createBioClient({ fetchImpl: (url, { signal }) => new Promise((resolve, reject) => {
    signals.push(signal);
    releases.push(() => resolve(ok({ key: EBIRD_EOD, title: 'EOD – eBird Observation Dataset' })));
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }) });
  const settle = (p) => p.then((value) => value.title, (error) => error.name);
  const callerA = new AbortController();
  const a = settle(pending.dataset(EBIRD_EOD, { signal: callerA.signal }));
  const b = settle(pending.dataset(EBIRD_EOD, { signal: new AbortController().signal }));
  while (releases.length === 0) await tick();
  callerA.abort();
  releases[0]();
  assert.deepEqual([await a, await b, releases.length, signals[0].aborted], ['AbortError', 'EOD – eBird Observation Dataset', 1, false]);
  assert.equal(await settle(pending.dataset(EBIRD_EOD, { signal: AbortSignal.abort() })), 'AbortError', 'an aborted signal rejects at once, even for a cached key');
});

test('speciesName caches per key and forgets a failure so a retry can succeed', async () => {
  let calls = 0;
  let fail = true;
  const client = createBioClient({ fetchImpl: async () => { calls += 1; return fail ? httpError(503) : ok({ key: 7, canonicalName: 'A b', vernacularName: 'Ab Cd' }); } });
  await assert.rejects(client.speciesName(7), /HTTP\u00a0503/);
  fail = false;
  assert.deepEqual(await client.speciesName(7), { key: 7, scientificName: 'A b', commonName: 'Ab Cd', className: null, classKey: null, rank: null, lineage: [7] });
  await client.speciesName(7);
  assert.equal(calls, 2);
});

test('speciesName shares one lookup per key, but an abort rejects only the caller whose signal aborted', async () => {
  const calls = new Map();
  const releases = new Map();
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  // Behaves like fetch: rejects with the signal's reason on abort, including a signal that is already aborted.
  const fetchImpl = (url, { signal }) => new Promise((resolve, reject) => {
    const key = Number(url.split('/').pop());
    calls.set(key, (calls.get(key) || 0) + 1);
    releases.set(key, () => resolve(ok({ key, canonicalName: `Name ${key}` })));
    if (signal.aborted) { reject(signal.reason); return; }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
  const client = createBioClient({ fetchImpl });
  const settle = (p) => p.then((value) => ({ value }), (error) => ({ error: error.name }));
  const ABORTED = { error: 'AbortError' };
  const name = (key) => ({ value: { key, scientificName: `Name ${key}`, commonName: null, className: null, classKey: null, rank: null, lineage: [key] } });

  // (a) caller A aborts, then caller B immediately asks for the same key with a live signal
  const callerA1 = new AbortController();
  const a1 = settle(client.speciesName(8, { signal: callerA1.signal }));
  callerA1.abort();
  const b1 = settle(client.speciesName(8, { signal: new AbortController().signal }));
  while (!releases.has(8)) await tick();
  releases.get(8)();

  // (b) callers A and B both wait on key 9; A aborts while the lookup is in flight
  const callerA2 = new AbortController();
  const a2 = settle(client.speciesName(9, { signal: callerA2.signal }));
  const b2 = settle(client.speciesName(9, { signal: new AbortController().signal }));
  while (!releases.has(9)) await tick();
  callerA2.abort();
  releases.get(9)();

  assert.deepEqual(
    { abortThenReask: { A: await a1, B: await b1, fetches: calls.get(8) }, twoLiveCallers: { A: await a2, B: await b2, fetches: calls.get(9) } },
    { abortThenReask: { A: ABORTED, B: name(8), fetches: 1 }, twoLiveCallers: { A: ABORTED, B: name(9), fetches: 1 } },
  );
  // a signal that is already aborted rejects at once, even for a cached key, and sends nothing
  assert.deepEqual(await settle(client.speciesName(9, { signal: AbortSignal.abort() })), ABORTED);
  assert.equal(calls.get(9), 1);
});

// Brief B item 7 (D-research Q1, live 2026-09-18): gbif.org reads taxon keys under Catalogue of Life XR since 2026-06-18, and api.gbif.org
// still defaults to the Backbone. A key read under the other checklist fails silently (HTTP 200 count 0, or an empty 204 tile), so every
// api.gbif.org request that carries a taxonKey or facets by speciesKey names the Backbone, the checklist the app's integer keys come from.
test('every api.gbif.org request that carries a taxon key or facets by species names the Backbone checklist', () => {
  const pinned = {
    'adhoc tile template': densityTileTemplate({ taxonKey: 5133088, years: 'recent', now: NOW }).replace('{z}/{x}/{y}', '0/0/0'),
    'taxon datasets search': taxonDatasetsUrl({ taxonKey: 5133088, years: 'all', now: NOW }),
    'what-lives-here polygon facet search': speciesNearUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'recent', now: NOW }),
    'what-lives-here geoDistance facet search': speciesNearUrl({ lat: 89, lon: 0, radiusKm: 50, years: 'recent', now: NOW }),
    ...Object.fromEntries(LIFE_GROUPS.map((group) => [`what-lives-here ${group.id} species search`, nearGroupUrl({ lat: 44.46, lon: -110.83, radiusKm: 10, years: 'recent', group, now: NOW })])),
  };
  assert.equal(new URL(pinned['what-lives-here geoDistance facet search']).searchParams.has('geoDistance'), true, 'the fallback search is covered');
  for (const [name, href] of Object.entries(pinned)) {
    const url = new URL(href);
    assert.equal(url.origin, 'https://api.gbif.org', name);
    assert.deepEqual(url.searchParams.getAll('checklistKey'), [GBIF_BACKBONE_CHECKLIST_KEY], name);
  }
  assert.equal(GBIF_BACKBONE_CHECKLIST_KEY, 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c');
  // /v1/species/match, /v1/species/suggest and /v1/species/{key} ignore checklistKey (always the Backbone), so they carry none.
  for (const href of [gbifMatchUrl('Danaus plexippus'), gbifSuggestUrl('monarch'), speciesUrl(5133088)]) {
    assert.equal(new URL(href).searchParams.has('checklistKey'), false, href);
  }
});

// A cold GBIF facet query once took over 8 s for the monarch (critic 2026-12-05) and the dataset search failed with "timeout"; a retry
// was answered from GBIF's cache. The two facet queries wait facetTimeoutMs; a lookup by key still gives up at timeoutMs.
test('the facet queries wait longer than a lookup by key', async () => {
  const slow = (ms, body) => (url, { signal }) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(ok(body)), ms);
    signal.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason); });
  });
  const facet = { count: 42534, facets: [{ field: 'DATASET_KEY', counts: [{ name: 'd1', count: 40000 }] }], results: [] };
  // both facet queries answer after 60 ms, past the 30 ms lookup timeout and inside the 200 ms facet one
  const client = createBioClient({ fetchImpl: slow(60, facet), timeoutMs: 30, facetTimeoutMs: 200 });
  assert.equal((await client.taxonDatasets({ taxonKey: 5133088, years: 'recent' })).total, 42534);
  assert.equal((await client.speciesNear({ lat: 40.7, lon: -74, radiusKm: 10, years: 'recent' })).total, 42534);
  // positive control on the same client settings: a lookup by key that slow still times out
  await assert.rejects(client.dataset('50c9509d-22c7-4a22-a47d-8c48425ef4a7'), (e) => e instanceof RequestError && e.message === 'timeout');
  // and a facet query slower than its own limit still fails loud
  const slower = createBioClient({ fetchImpl: slow(300, facet), timeoutMs: 30, facetTimeoutMs: 100 });
  await assert.rejects(slower.taxonDatasets({ taxonKey: 5133088, years: 'recent' }), (e) => e instanceof RequestError && e.message === 'timeout');
});

// Critic 2026-12-07: at Central Park, 10 km, the list was 10 birds (99% of 3.7 million records are birds, eBird 98%). Each life group is
// searched on its own in the same area, with the area search's filters, so the groups' counts and the area total count the same records.
test('a life group search is the area search with its group filter, a species facet and a 3-row limit', () => {
  const args = { lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent', now: NOW };
  const area = new URL(speciesNearUrl(args));
  assert.equal(NEAR_GROUP_SPECIES_LIMIT, 3);
  assert.deepEqual(LIFE_GROUPS.map((g) => g.id), ['birds', 'mammals', 'herps', 'fish', 'insects', 'plants', 'fungi']);
  const seen = new Set();
  for (const group of LIFE_GROUPS) {
    const url = new URL(nearGroupUrl({ ...args, group }));
    assert.equal(url.origin + url.pathname, 'https://api.gbif.org/v1/occurrence/search', group.id);
    for (const key of ['geometry', 'checklistKey', 'hasCoordinate', 'hasGeospatialIssue', 'year', 'limit']) assert.equal(url.searchParams.get(key), area.searchParams.get(key), `${group.id} ${key}`);
    assert.deepEqual(url.searchParams.getAll('license'), LICENSES, group.id);
    assert.deepEqual(url.searchParams.getAll('facet'), ['speciesKey'], group.id);
    // GBIF caps a field's facet at the search's facetLimit (default 10), whatever <field>.facetLimit asks (live 2026-12-07: 20 gave 10)
    assert.equal(url.searchParams.get('facetLimit'), '3', group.id);
    assert.equal(url.searchParams.has('speciesKey.facetLimit'), false, group.id);
    const [[name, keys]] = Object.entries(group.filter);
    assert.deepEqual(url.searchParams.getAll(name).map(Number), [...keys], group.id);
    for (const other of ['classKey', 'kingdomKey'].filter((n) => n !== name)) assert.equal(url.searchParams.has(other), false, `${group.id} ${other}`);
    for (const key of keys) { assert.equal(seen.has(key), false, `${key} in two groups`); seen.add(key); }
  }
  // the geoDistance circle too
  const far = new URL(nearGroupUrl({ lat: 89, lon: 0, radiusKm: 50, years: 'all', group: LIFE_GROUPS[0], now: NOW }));
  assert.equal(far.searchParams.get('geoDistance'), '89.0000,0.0000,50km');
  assert.throws(() => nearGroupUrl({ ...args, group: { id: 'none', filter: {} } }), /no filter/);
  assert.throws(() => nearGroupUrl({ ...args, radiusKm: 5, group: LIFE_GROUPS[0] }), /radius/);
});

const groupBody = (url) => {
  const u = new URL(url);
  const facet = u.searchParams.get('facet');
  if (facet === 'datasetKey') return { count: 1000, results: [], facets: [{ field: 'DATASET_KEY', counts: [{ name: EBIRD_EOD, count: 900 }] }] };
  const group = LIFE_GROUPS.find((g) => Object.entries(g.filter).every(([name, keys]) => u.searchParams.getAll(name).map(Number).join() === keys.join()));
  const i = LIFE_GROUPS.indexOf(group);
  return { count: 100 - i, results: [], facets: [{ field: 'SPECIES_KEY', counts: [{ name: String(1000 + i), count: 50 - i }] }] };
};

test('speciesNear sends the area search and every group search at once, and returns the groups in order', async () => {
  const sent = [];
  const answers = [];
  const client = createBioClient({ fetchImpl: (url) => { sent.push(url); return new Promise((resolve) => answers.push(() => resolve(ok(groupBody(url))))); } });
  const pending = client.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' });
  await new Promise((resolve) => setImmediate(resolve));
  // one round: all 8 are in flight before any answers
  assert.equal(sent.length, 1 + LIFE_GROUPS.length);
  assert.equal(sent.filter((u) => new URL(u).searchParams.get('facet') === 'datasetKey').length, 1);
  for (const answer of answers) answer();
  const near = await pending;
  assert.equal(near.total, 1000);
  assert.deepEqual(near.datasets, [{ key: EBIRD_EOD, count: 900 }]);
  assert.deepEqual(near.groups.map((g) => [g.id, g.label, g.total, g.error]), LIFE_GROUPS.map((g, i) => [g.id, g.label, 100 - i, null]));
  assert.deepEqual(near.species, LIFE_GROUPS.map((g, i) => ({ key: 1000 + i, count: 50 - i, group: g.id })));
});

test('speciesNear: a failed group search is that group\'s error; a failed area search is areaError while a group answered, and fails the whole only with every group', async () => {
  const plants = LIFE_GROUPS.find((g) => g.id === 'plants');
  const isPlants = (url) => new URL(url).searchParams.get('kingdomKey') === String(plants.filter.kingdomKey[0]);
  const isArea = (url) => new URL(url).searchParams.get('facet') === 'datasetKey';
  const partial = createBioClient({ fetchImpl: async (url) => (isPlants(url) ? httpError(503) : ok(groupBody(url))) });
  const near = await partial.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' });
  assert.deepEqual(near.groups.find((g) => g.id === 'plants'), { id: 'plants', label: 'Plants', short: 'plants', total: null, species: [], error: 'HTTP 503' });
  // positive control: the other groups still list, and the area answered
  assert.equal(near.groups.filter((g) => g.error === null && g.species.length === 1).length, LIFE_GROUPS.length - 1);
  assert.deepEqual([near.total, near.areaError, near.areaStatus], [1000, null, null]);
  // live 2026-12-08: GBIF answered the area search 429 while the groups answered, and the card failed. Now the groups list, with the
  // area's failure as areaError and no total or datasets.
  // (Retry-After 0 and no jitter: the area's 3 tries take no wall-clock time; review #234)
  const warn = console.warn;
  console.warn = () => {};
  let busy;
  try {
    const areaBusy = createBioClient({ random: () => 0, fetchImpl: async (url) => (isArea(url) ? tooMany('0') : ok(groupBody(url))) });
    busy = await areaBusy.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' });
  } finally {
    console.warn = warn;
  }
  assert.deepEqual([busy.total, busy.datasets, busy.areaError, busy.areaStatus], [null, [], 'HTTP\u00a0429', 429]);
  assert.deepEqual(busy.groups.map((g) => [g.id, g.total, g.error]), LIFE_GROUPS.map((g, i) => [g.id, 100 - i, null]));
  assert.equal(busy.species.length, LIFE_GROUPS.length);
  // one group answering is enough
  const oneLeft = createBioClient({ fetchImpl: async (url) => (isArea(url) || !isPlants(url) ? httpError(503) : ok(groupBody(url))) });
  const one = await oneLeft.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' });
  assert.deepEqual(one.groups.filter((g) => !g.error).map((g) => g.id), ['plants']);
  // every search failed: the area's error fails the whole, as before
  const allDown = createBioClient({ fetchImpl: async (url) => httpError(isArea(url) ? 500 : 503) });
  await assert.rejects(allDown.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' }), (e) => e instanceof RequestError && e.status === 500);
  // the caller's abort rejects with an AbortError, not a group error
  const ctl = new AbortController();
  const hanging = createBioClient({ fetchImpl: (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
  const run = hanging.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' }, { signal: ctl.signal });
  ctl.abort();
  await assert.rejects(run, (e) => e.name === 'AbortError');
});

// GBIF's cache answers a burst with HTTP 429 and "Retry-After: 3" (live 2026-12-08, 8 searches a click every 1.5 s). What lives here's searches
// wait as told and try again, up to RATE_LIMIT_RETRIES times; positive control in the same test: the retried search answers, and every other
// kind of failure still fails at once.
const tooMany = (retryAfter) => ({ ok: false, status: 429, headers: new Headers(retryAfter === null ? {} : { 'retry-after': retryAfter }), json: async () => ({}) });
test('fetchJson: an HTTP 429 with a short Retry-After, or an unreadable one, is tried again after it, up to rateLimitRetries times; a long one or one more 429 fails', async () => {
  const warn = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args);
  try {
    const calls = [];
    const answering = (answers) => async (url) => { calls.push(url); return answers.shift(); };
    assert.deepEqual(await fetchJson('https://x.test/a', { fetchImpl: answering([tooMany('0'), tooMany('0'), ok({ a: 1 })]), rateLimitRetries: 2 }), { a: 1 });
    assert.equal(calls.length, 3);
    assert.deepEqual(warned.map((w) => w[1]), [{ url: 'https://x.test/a', waitMs: 0, delayMs: 0, attempt: 1 }, { url: 'https://x.test/a', waitMs: 0, delayMs: 0, attempt: 2 }]);
    // the n-th retry waits n times the Retry-After, plus jitter
    const slept = [];
    const sleep = async (ms) => { slept.push(ms); };
    calls.length = 0;
    assert.deepEqual(await fetchJson('https://x.test/j', { fetchImpl: answering([tooMany('3'), tooMany('3'), ok({ j: 1 })]), rateLimitRetries: 2, retryJitterMs: 1000, random: () => 0.25, sleep }), { j: 1 });
    assert.deepEqual(slept, [3250, 6250]);
    // A browser cannot read GBIF's Retry-After (not in Access-Control-Expose-Headers: headless Chrome read null on 19 of 19 live 429s,
    // 2026-12-08), so a 429 whose header is missing, or not a number of seconds, waits RATE_LIMIT_DEFAULT_WAIT_MS (GBIF's measured 3 s)
    for (const header of [null, 'Wed, 21 Oct 2026 07:28:00 GMT']) {
      slept.length = 0;
      assert.deepEqual(await fetchJson('https://x.test/d', { fetchImpl: answering([tooMany(header), ok({ d: 1 })]), rateLimitRetries: 2, sleep }), { d: 1 });
      assert.deepEqual(slept, [RATE_LIMIT_DEFAULT_WAIT_MS]);
    }
    assert.equal(RATE_LIMIT_DEFAULT_WAIT_MS, 3000);
    // one 429 more than rateLimitRetries fails; so does a wait above retryAfterMaxMs, or the default (none)
    for (const [answers, options] of [
      [[tooMany('0'), tooMany('0'), tooMany('0')], { rateLimitRetries: 2 }],
      [[tooMany('6')], { rateLimitRetries: 2 }],
      [[tooMany('3')], { rateLimitRetries: 2, retryAfterMaxMs: 2000 }],
      [[tooMany(null)], { rateLimitRetries: 2, retryAfterMaxMs: 2000 }],
      [[tooMany('0')], {}],
      [[httpError(503)], { rateLimitRetries: 2 }],
    ]) {
      calls.length = 0;
      const expected = answers.length;
      const status = answers.at(-1).status;
      await assert.rejects(fetchJson('https://x.test/b', { fetchImpl: answering(answers), ...options }), (e) => e instanceof RequestError && e.status === status);
      assert.equal(calls.length, expected);
    }
    // the caller's abort ends the wait with an AbortError, and nothing more is sent
    calls.length = 0;
    const ctl = new AbortController();
    const waiting = fetchJson('https://x.test/c', { fetchImpl: answering([tooMany('3'), ok({})]), rateLimitRetries: 2, signal: ctl.signal });
    await new Promise((resolve) => setImmediate(resolve));
    ctl.abort();
    await assert.rejects(waiting, (e) => e.name === 'AbortError');
    assert.equal(calls.length, 1);
  } finally {
    console.warn = warn;
  }
});

test('speciesNear: searches answered HTTP 429 with a short Retry-After list after the retries', async () => {
  const insects = LIFE_GROUPS.find((g) => g.id === 'insects');
  const isInsects = (url) => new URL(url).searchParams.get('classKey') === String(insects.filter.classKey[0]);
  const isArea = (url) => new URL(url).searchParams.get('facet') === 'datasetKey';
  let insectCalls = 0;
  let areaCalls = 0;
  const warn = console.warn;
  const delays = [];
  console.warn = (message, detail) => delays.push(detail.delayMs);
  try {
    // random 0.001 of RATE_LIMIT_JITTER_MS (2000): 2 ms of jitter on each retry
    const client = createBioClient({ random: () => 0.001, fetchImpl: async (url) => {
      if (isInsects(url) && insectCalls++ < RATE_LIMIT_RETRIES) return tooMany('0');
      if (isArea(url) && areaCalls++ < 1) return tooMany('0');
      return ok(groupBody(url));
    } });
    const near = await client.speciesNear({ lat: 40.7812, lon: -73.9665, radiusKm: 10, years: 'recent' });
    assert.deepEqual([insectCalls, areaCalls], [RATE_LIMIT_RETRIES + 1, 2]);
    assert.deepEqual(delays, [2, 2, 2]);
    assert.equal(near.total, 1000);
    assert.deepEqual(near.groups.map((g) => g.error), LIFE_GROUPS.map(() => null));
    assert.equal(near.groups.find((g) => g.id === 'insects').species.length, 1);
  } finally {
    console.warn = warn;
  }
});

// Critic 2026-12-07: "Canada Goose (canadensis Group)". The Backbone's vernacularName is one checklist's pick, here the Clements name of a
// subspecies group; the monarch's is "Milkweed [butterfly]". Excerpts of the live vernacularNames responses, 2026-12-07.
const GOOSE_NAMES = { results: [
  ...Array(15).fill({ vernacularName: 'Canada Goose', language: 'eng' }), ...Array(5).fill({ vernacularName: 'Canada goose', language: 'eng' }),
  ...Array(4).fill({ vernacularName: 'Greater Canada Goose', language: 'eng' }), ...Array(3).fill({ vernacularName: 'Canada Goose (canadensis Group)', language: 'eng' }),
  { vernacularName: 'Canadagås', language: '' }, { vernacularName: 'bernache du Canada', language: 'fra' },
] };
const MONARCH_NAMES = { results: [
  ...Array(9).fill({ vernacularName: 'Monarch', language: 'eng' }), ...Array(4).fill({ vernacularName: 'monarch', language: 'eng' }),
  ...Array(4).fill({ vernacularName: 'Milkweed', language: 'eng' }), ...Array(4).fill({ vernacularName: 'Milkweed Butterfly', language: 'eng' }),
  ...Array(4).fill({ vernacularName: 'Milkweed [butterfly]', language: 'eng' }), ...Array(20).fill({ vernacularName: 'Monarca', language: 'spa' }),
] };

// Acer rubrum's Backbone name is a list, "Red maple, Swamp maple, Water maple, Soft maple" (live 2026-12-08; excerpt of its English names).
const MAPLE_NAMES = { results: [
  ...Array(5).fill({ vernacularName: 'red maple', language: 'eng' }), ...Array(4).fill({ vernacularName: 'Red Maple', language: 'eng' }),
  ...Array(4).fill({ vernacularName: 'swamp maple', language: 'eng' }), ...Array(4).fill({ vernacularName: 'soft maple', language: 'eng' }),
  ...Array(6).fill({ vernacularName: 'Red maple, Swamp maple, Water maple, Soft maple', language: 'eng' }),
] };

test('commonEnglishName: the English name most checklists use, any case, in its most used spelling, never a qualified one or a list', () => {
  assert.equal(commonEnglishName(GOOSE_NAMES), 'Canada Goose');
  assert.equal(commonEnglishName(MONARCH_NAMES), 'Monarch');
  assert.equal(commonEnglishName(MAPLE_NAMES), 'red maple');
  assert.equal(commonEnglishName({ results: [{ vernacularName: 'Ab (x Group)', language: 'eng' }, { vernacularName: 'Ab', language: 'fra' }] }), null);
  assert.equal(commonEnglishName({ results: [] }), null);
  assert.throws(() => commonEnglishName({}), /no results/);
  assert.ok(QUALIFIED_NAME.test('Canada Goose (canadensis Group)') && QUALIFIED_NAME.test('Milkweed [butterfly]') && QUALIFIED_NAME.test('Red maple, Swamp maple'));
  assert.ok(!QUALIFIED_NAME.test('Red-tailed Hawk') && !QUALIFIED_NAME.test("Cooper's Hawk"));
  assert.equal(vernacularNamesUrl(5232437), 'https://api.gbif.org/v1/species/5232437/vernacularNames?limit=1000');
});

test('speciesName replaces a qualified Backbone name with the common English one; an unqualified name costs no second lookup', async () => {
  const urls = [];
  const backbone = { 5232437: 'Canada Goose (canadensis Group)', 5133088: 'Milkweed [butterfly]', 3189883: 'Red maple, Swamp maple, Water maple, Soft maple', 5231190: 'House Sparrow', 7: 'Ab (x Group)' };
  const lists = { 5232437: GOOSE_NAMES, 5133088: MONARCH_NAMES, 3189883: MAPLE_NAMES };
  const errors = [];
  const original = console.error;
  console.error = (...args) => errors.push(args);
  try {
    const client = createBioClient({ fetchImpl: async (url) => {
      urls.push(url);
      const [, key, tail] = url.match(/\/v1\/species\/(\d+)(\/vernacularNames)?/);
      if (tail) return lists[key] ? ok(lists[key]) : httpError(503);
      return ok({ key: Number(key), canonicalName: `Taxon ${key}`, vernacularName: backbone[key], rank: 'SPECIES' });
    } });
    assert.equal((await client.speciesName(5232437)).commonName, 'Canada Goose');
    assert.equal((await client.speciesName(5133088)).commonName, 'Monarch');
    assert.equal((await client.speciesName(3189883)).commonName, 'Red Maple'); // its most used spelling, "red maple", in Title Case (shownName)
    // positive control: an unqualified name is kept, with one request
    assert.equal((await client.speciesName(5231190)).commonName, 'House Sparrow');
    assert.deepEqual(urls.filter((u) => u.includes('5231190')), ['https://api.gbif.org/v1/species/5231190']);
    // a failed second lookup keeps the Backbone's name and says so with the key
    assert.equal((await client.speciesName(7)).commonName, 'Ab (x Group)');
    assert.equal(errors.length, 1);
    assert.match(String(errors[0][0]), /vernacular names lookup failed/);
    assert.equal(errors[0][1].key, 7);
  } finally {
    console.error = original;
  }
});
