import * as Cesium from 'cesium';
import { formatLatLon } from '../pointerReadout.js';
import { EARTH_RADIUS_KM, SEARCH_POLYGON_VERTICES, gbifPortalAnyLocationUrl, gbifPortalUrl, polygonRefusal, yearLabel } from './gbif.js';

/**
 * "What lives here" (spec: docs/superpowers/specs/2026-09-13-species-search-design.md). The SPECIES panel
 * arms a one-shot click. A click on the ground lists, for each group of life with records (gbif.js LIFE_GROUPS), the 3 species with the
 * most CC0 and CC BY GBIF records within the chosen radius, and names the 5 datasets with the most of those records, with DOI links (R-7u). A click on a marker is left to the normal click; a click on the sky stays armed. The searched
 * circle is outlined on the ground with a small cross at the clicked point, neither pickable, while the card shows that search's
 * status or list: the outline goes when the card
 * stops showing it for any reason (closed, dismissed, or replaced by a marker's details), when WHAT LIVES HERE is armed again, and
 * when another search replaces it.
 */
export const HEADING = 'What lives here';
/**
 * Not armed, a ground click with a value layer on (any layer readLayers lists) reads those layers at the spot, with no species search,
 * and marks it with a small cross; with none on, a ground click does what it always did: nothing. A click on sea surface temperature
 * gave coordinates and no temperature (critic 2026-12-05): only an armed WHAT LIVES HERE read the layers.
 */
export const SPOT_HEADING = 'Map values here';

/**
 * An entity click is a pick carrying an id, on the pick or on its primitive, as Cesium's own pickEntity reads it (picked.id ?? picked.primitive.id):
 * cables and FIRMS fires carry theirs on the primitive (M6). Not resolvePickId, which returns null for an object id without .id or .mmsi, such
 * as a cable's { reference }.
 */
export function classifyClick({ picked, position }) {
  const id = picked?.id ?? picked?.primitive?.id;
  if (id !== undefined && id !== null) return 'entity';
  if (!position) return 'sky';
  return 'ground';
}

/** Marks the outline primitive, so it can be found in scene.groundPrimitives (scripts/qa-species.mjs does). */
export const AREA_OUTLINE_ROLE = 'what-lives-here-area';
/** The search circle is drawn on the globe, so it keeps a bright colour that reads over imagery (the UI's ink would not). */
const OUTLINE_COLOR = '#00d4ff';

/**
 * `vertices` points on the circle of `radiusKm` around a point, by the spherical destination-point formula, so a circle at a
 * pole or across ±180° works too. Longitudes are wrapped into [-180, 180). By default as many as the search polygon has, at the same
 * bearings, so the outline drawn is the area searched.
 */
export function circleOutline({ lat, lon, radiusKm, vertices = SEARCH_POLYGON_VERTICES }) {
  const rad = Math.PI / 180;
  const delta = radiusKm / EARTH_RADIUS_KM;
  const lat1 = lat * rad;
  const points = [];
  for (let i = 0; i < vertices; i += 1) {
    const bearing = (2 * Math.PI * i) / vertices;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(bearing));
    const lon2 = lon * rad + Math.atan2(Math.sin(bearing) * Math.sin(delta) * Math.cos(lat1), Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2));
    points.push({ lon: ((((lon2 / rad + 180) % 360) + 360) % 360) - 180, lat: lat2 / rad });
  }
  return points;
}

/** Arm length of the centre mark, as a fraction of the search radius. */
export const CENTRE_MARK_FRACTION = 0.08;

/** The centre mark: a north–south and an east–west arm through the clicked point, each end CENTRE_MARK_FRACTION of the radius away. */
export function centreMark({ lat, lon, radiusKm }) {
  const [north, east, south, west] = circleOutline({ lat, lon, radiusKm: radiusKm * CENTRE_MARK_FRACTION, vertices: 4 });
  return [[north, south], [east, west]];
}

/** A read spot's cross: a north–south and an east–west arm through it, each end `markKm` away. */
export function spotMark({ lat, lon, markKm }) {
  const [north, east, south, west] = circleOutline({ lat, lon, radiusKm: markKm, vertices: 4 });
  return [[north, south], [east, west]];
}

/**
 * The searched circle as a thin ground outline in the accent colour, with the centre mark. One primitive, so both share a lifecycle, and
 * allowPicking: false, so clicks on them reach the globe and markers.
 */
export function areaOutlinePrimitive({ lat, lon, radiusKm, markKm = null }) {
  const line = (points, loop) => new Cesium.GeometryInstance({
    geometry: new Cesium.GroundPolylineGeometry({ positions: Cesium.Cartesian3.fromDegreesArray(points.flatMap((p) => [p.lon, p.lat])), loop, width: 2 }),
    attributes: { color: Cesium.ColorGeometryInstanceAttribute.fromColor(Cesium.Color.fromCssColorString(OUTLINE_COLOR)) },
  });
  const primitive = new Cesium.GroundPolylinePrimitive({
    // markKm: a spot read without a search (SPOT_HEADING) is the cross alone, arms of markKm
    geometryInstances: markKm
      ? spotMark({ lat, lon, markKm }).map((arm) => line(arm, false))
      : [line(circleOutline({ lat, lon, radiusKm }), true), ...centreMark({ lat, lon, radiusKm }).map((arm) => line(arm, false))],
    appearance: new Cesium.PolylineColorAppearance(),
    allowPicking: false,
  });
  primitive.wildeyeRole = AREA_OUTLINE_ROLE;
  return primitive;
}

/**
 * One readout row (gibsLayer.readoutAt) as a card line, each value with its own date (grill A7), named as the data's date
 * (critic 2026-12-06: a bare date after the value read as anything). A date may be a day or a month, so "data of", not "on".
 */
export function layerRowText(row) {
  if (row.status === 'off') return `${row.icon} ${row.name}: turned off before it was read`;
  const head = `${row.icon} ${row.name}: `;
  const date = row.dateLabel ?? row.date; // a yearly layer's row is named by its year (gibsLayer dateLabel)
  switch (row.status) {
    case 'value':
    case 'class': return `${head}${row.text} · data of ${date}`;
    case 'nodata': return `${head}no data here ${/^\d{4}$/.test(String(date)) ? 'in' : 'on'} ${date}`;
    case 'gap': return row.observed ? `${head}no data at or before ${String(row.observed).slice(0, 10)}` : `${head}no date served yet`;
    case 'viewonly': return `${head}view only (no values)`;
    case 'outside': return `${head}outside the map`;
    default: return `${head}⚠ ${row.error ?? 'readout failed'}`;
  }
}

/** Share of a search's records from its largest dataset at or above which the card says the list leans its way. */
export const LEAN_SHARE = 0.5;

/**
 * The datasets heading when one dataset holds at least LEAN_SHARE of the records, else null: a list that is 98% eBird ranks birds
 * that birders log, and the card gave no hint of it (critic 2026-12-05). It stays one line, the heading's own: as a foot note it
 * took three lines and starved the species rows (live QA 2026-12-07). `titles[i]` is the looked-up dataset for `near.datasets[i]`.
 * The largest listed first is "one", not "the first": an upright phone shows one dataset line at rest, and "the first" read as pointing
 * into a list that was not there (critic 5 follow-up, 2026-12-08). "One" is true there and on a desktop, where every row shows, and keeps
 * the heading one line beside its "more ↓" at 375 px ("from the top one" wrapped to two lines there and took a species row's height).
 * The holder leads ("one holds 98% of records"): as the last word, "98% of records from one" dangled under a desktop's full list of
 * datasets (critic 2026-12-08), at the same width on a phone.
 */
export function datasetLean(near, titles) {
  if (!near?.total || !near.datasets?.length) return null;
  let top = 0;
  near.datasets.forEach((d, i) => { if (d.count > near.datasets[top].count) top = i; });
  const share = near.datasets[top].count / near.total;
  if (share < LEAN_SHARE) return null;
  const holder = top === 0 ? 'one' : titles?.[top]?.title || 'one dataset';
  return `Top datasets · ${holder} holds ${Math.round(share * 100)}% of records`;
}

const compactCount = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** The groups with records or a failed search: most records first, failures last, ties in LIFE_GROUPS order. */
function shownGroups(near) {
  const shown = near.groups.filter((g) => g.error || g.total > 0);
  return shown.map((g, i) => ({ g, i })).sort((a, b) => (b.g.total ?? -1) - (a.g.total ?? -1) || a.i - b.i).map(({ g }) => g);
}

/**
 * One line under the filter naming every group of life with records here and how many, most first, then the records in none of them
 * ("2.6K in no listed group"): the list leads with whichever group has the most records, and on a phone only its first rows show, so this
 * line is where a visitor sees what else lives here (critic 2026-12-07: a list of 10 birds at Central Park). Record counts, not species
 * counts: a group's count says how much it is recorded, which the Top datasets heading explains. The rest is said as records in no listed
 * group, not as a group of its own: "other 2.6K" read as a group the list had no heading for (critic 5, 2026-12-08). At Central Park they
 * are spiders, snails, crustaceans, bacteria and records named only to a kingdom or phylum (live facets 2026-12-08), and where the listed
 * groups are few (a reef) they can be most of the records, so they stay in the line. Left out when a group's search failed, since its
 * records cannot be told apart then, or when the area's total did not load. Null when no group has records and none failed.
 */
export function groupsOverview(near) {
  const parts = shownGroups(near).map((g) => (g.error ? `${g.short}: search failed` : `${g.short} ${compactCount.format(g.total)}`));
  if (near.total !== null && near.groups.every((g) => !g.error)) {
    const other = near.total - near.groups.reduce((sum, g) => sum + g.total, 0);
    if (other < 0) console.error('[what-lives-here] the groups count more records than the area', { total: near.total, groups: near.groups.map((g) => [g.id, g.total]) });
    if (other > 0) parts.push(`${compactCount.format(other)} in no listed group`);
  }
  return parts.length ? `Records by group: ${parts.join(' · ')}` : null;
}

/**
 * The list's sections: per shown group (shownGroups order) a heading with its record count, or its failure, and its species' entries. A group
 * whose records name no species (identified to genus only) is in the overview and has no section.
 */
export function groupSections(near, entries) {
  return shownGroups(near).filter((g) => g.error || g.species.length).map((g) => ({
    heading: g.error ? `${g.label}: GBIF search failed (${g.error})` : `${g.label} · ${g.total.toLocaleString('en-US')} records`,
    entries: entries.filter((e) => e.group === g.id),
  }));
}

export function createWhatLivesHere({
  viewer,
  client,
  card,
  getParams,
  onPickSpecies,
  onArmedChange = () => {},
  handlerFor = (canvas) => new Cesium.ScreenSpaceEventHandler(canvas),
  doc = document,
  // The outline seam: drawArea({ lat, lon, radiusKm }) returns a handle (null when nothing was drawn); clearArea(handle) removes it.
  drawArea = (area) => {
    if (!Cesium.GroundPolylinePrimitive.isSupported(viewer.scene)) {
      console.error('[what-lives-here] cannot outline the searched circle: ground polylines need WEBGL_depth_texture', { area });
      return null;
    }
    return viewer.scene.groundPrimitives.add(areaOutlinePrimitive(area));
  },
  clearArea = (primitive) => { viewer.scene.groundPrimitives.remove(primitive); },
  // Stage 3 "What's here" (grill A14): ({ lat, lon }) → [{ icon, name, result: Promise<readout row> }] for every enabled
  // GIBS layer. Null leaves the card calls exactly as they were.
  readLayers = null,
  // (windowPosition) → true when another layer opens its own popup for a bare-globe click there (a bird radar's drape):
  // not armed, the click is that layer's and no spot is read (review #211).
  groundClaimed = () => false,
  // ({ lat, lon, radiusKm? }) after the card shows a spot (and the searched circle's radius): pans the globe when the card covers it, and
  // rises when the circle is wider than the room left (revealSpot.js; critics 2026-12-05, 2026-12-08).
  revealSpot = () => {},
  // A touch screen (no hover, coarse pointer) is told to tap, and that × cancels: it has no Escape key (critic 2026-12-05).
  touch = () => Boolean(doc.defaultView?.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches),
}) {
  let armed = false;
  let controller = null;
  let area = null; // the outline of the circle the card describes

  const removeArea = () => {
    if (area === null) return;
    clearArea(area);
    area = null;
  };

  // reason: 'arm', 'pick' (a ground click ended it) or 'cancel' (Escape, the button, the card dismissed), for owners that care why.
  const setArmed = (value, reason = value ? 'arm' : 'cancel') => {
    if (armed === value) return;
    armed = value;
    viewer.scene.canvas.style.cursor = value ? 'crosshair' : '';
    onArmedChange(value, reason);
  };

  const groundAt = (windowPosition) => {
    const scene = viewer.scene;
    let cartesian = scene.pickPositionSupported ? scene.pickPosition(windowPosition) : undefined;
    if (!cartesian) cartesian = viewer.camera.pickEllipsoid(windowPosition, scene.globe.ellipsoid);
    return cartesian || null;
  };

  // Each layer's row lands on its own (onRows gets the whole list each time); a newer click or a cancel (the aborted signal) drops
  // the late ones. `done` settles when every row has landed.
  const readRows = (items, { lat, lon, signal, onRows }) => {
    let rows = items.map((item) => `${item.icon} ${item.name}: reading…`);
    const done = Promise.all(items.map((item, i) => Promise.resolve(item.result)
      .catch((error) => {
        console.error('[what-lives-here] layer readout failed', { lat, lon, layer: item.name, error });
        return { icon: item.icon, name: item.name, status: 'error', error: error?.message || String(error) };
      })
      // readoutAt answers null for a layer turned off after it was listed
      .then((row) => row ?? { icon: item.icon, name: item.name, status: 'off' })
      .then((row) => {
        if (signal.aborted) return;
        rows = rows.map((text, j) => (j === i ? layerRowText(row) : text));
        onRows(rows);
      })));
    return { rows, done };
  };

  // the cross's arm: a fiftieth of the camera's height, so it reads at any zoom
  const markKmNow = () => {
    const h = viewer.camera.positionCartographic?.height;
    return Number.isFinite(h) && h > 0 ? Math.max(0.05, h / 1000 / 50) : 50;
  };

  /** The value layers at a spot, not armed (SPOT_HEADING). Null, and nothing shown, when no value layer is on. */
  function readSpot(lat, lon) {
    if (!readLayers) return null;
    let items = [];
    let rows = null;
    try {
      items = readLayers({ lat, lon });
    } catch (error) {
      console.error('[what-lives-here] could not list the map layers to read', { lat, lon, error });
      rows = [`⚠ map layers could not be read: ${error?.message || String(error)}`];
    }
    if (!items.length && !rows) return null;
    controller?.abort(); // a search or reading still in flight must not land on this card
    controller = new AbortController();
    const { signal } = controller;
    removeArea();
    const markKm = markKmNow();
    try {
      area = drawArea({ lat, lon, markKm });
    } catch (error) {
      console.error('[what-lives-here] could not mark the read spot', { lat, lon, markKm, error });
      area = null;
    }
    let done = Promise.resolve();
    if (items.length) ({ rows, done } = readRows(items, { lat, lon, signal, onRows: (next) => card.setLayers(next) }));
    card.showStatus({ heading: SPOT_HEADING, message: formatLatLon(lat, lon), layers: rows });
    revealSpot({ lat, lon });
    return done;
  }

  async function run(lat, lon) {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const { years, radiusKm } = getParams();
    removeArea();
    try {
      area = drawArea({ lat, lon, radiusKm });
    } catch (error) {
      // The outline is a visual aid: a synchronous failure to build or add it is logged with its context, and the search goes on
      // without it. Failures inside the primitive's update() or its geometry workers come later and are not caught here.
      console.error('[what-lives-here] could not outline the searched circle', { lat, lon, radiusKm, error });
      area = null;
    }
    // The layer rows are read beside the GBIF search and shown with every status and the list; each lands on its own,
    // and a newer search or a cancel (the aborted signal) drops the late ones.
    let layerRows = [];
    const withLayers = (content) => (readLayers ? { ...content, layers: layerRows } : content);
    let items = [];
    if (readLayers) {
      // The layer rows are an addition to the card: listing them failing must not end the species search.
      try {
        items = readLayers({ lat, lon });
      } catch (error) {
        console.error('[what-lives-here] could not list the map layers to read', { lat, lon, error });
        layerRows = [`⚠ map layers could not be read: ${error?.message || String(error)}`];
      }
    }
    if (items.length) {
      layerRows = readRows(items, { lat, lon, signal, onRows: (rows) => { layerRows = rows; card.setLayers(rows); } }).rows;
    }
    card.showStatus(withLayers({ heading: HEADING, message: `Searching GBIF within ${radiusKm} km…` }));
    revealSpot({ lat, lon, radiusKm });
    try {
      const near = await client.speciesNear({ lat, lon, radiusKm, years }, { signal });
      // a total with no species listed (every record in no listed group, or every group's search failed) still lists: the overview says why
      if (!near.areaError && near.total === 0) {
        card.showStatus(withLayers({ heading: HEADING, message: `No CC0/CC BY records within ${radiusKm} km for ${yearLabel(years)}. Try a larger radius or all years.` }));
        revealSpot({ lat, lon, radiusKm }); // longer than the status it replaced (review #215)
        return near;
      }
      // Names and datasets are looked up together under the search's signal, so a newer search or a cancel aborts both. A failed lookup
      // is logged and listed with its error; an abort ends the search.
      const lookUp = (items, find, what, failed) => Promise.all(items.map((item) => find(item.key).catch((error) => {
        if (error?.name === 'AbortError') throw error;
        console.error(`[what-lives-here] ${what} lookup failed`, { key: item.key, error });
        return failed(item, error);
      })));
      const [names, datasets] = await Promise.all([
        lookUp(near.species, (key) => client.speciesName(key, { signal }), 'name', (s, error) => ({ key: s.key, scientificName: `GBIF taxon ${s.key}`, commonName: null, error: error.message })),
        lookUp(near.datasets, (key) => client.dataset(key, { signal }), 'dataset', (d, error) => ({ key: d.key, title: null, doi: null, error: error.message })),
      ]);
      // gbif.org's location filter is a polygon. Where the circle cannot be one (the search used geoDistance), the card says
      // so and links the same licences and years with no location filter.
      const circleOnGbif = polygonRefusal({ lat, lon, radiusKm }) === null;
      const entries = near.species.map((s, i) => ({ key: s.key, count: s.count, scientificName: names[i].scientificName, commonName: names[i].commonName, error: names[i].error, group: s.group }));
      for (const g of near.groups) if (g.error) console.error('[what-lives-here] GBIF group search failed', { lat, lon, radiusKm, years, group: g.id, error: g.error });
      // the area search failed and some group searches answered: the groups list, and the card says the total and datasets did not load
      if (near.areaError) console.error('[what-lives-here] GBIF area search failed; listing the groups that answered', { lat, lon, radiusKm, years, error: near.areaError });
      const base = `CC0 and CC BY records · ${yearLabel(years)} · within ${radiusKm} km`;
      card.showList(withLayers({
        heading: HEADING,
        filterLine: near.areaError ? base : `${base} · ${near.total.toLocaleString('en-US')} records`,
        // "busy" only for GBIF's 429 (review of PR 234): a 500 or a timeout is not GBIF saying it is busy
        notice: near.areaError ? { text: `${near.areaStatus === 429 ? 'GBIF was busy: the' : 'The'} record total and top datasets did not load (${near.areaError}).`, retry: () => run(lat, lon) } : null,
        overview: groupsOverview(near),
        entries,
        sections: groupSections(near, entries),
        datasets: near.datasets.map((d, i) => ({ key: d.key, count: d.count, title: datasets[i].title, doi: datasets[i].doi, error: datasets[i].error })),
        footer: circleOnGbif ? 'Occurrence data: GBIF.org, CC0 and CC BY records only' : 'Occurrence data: GBIF.org, CC0 and CC BY records, all locations',
        footerHref: circleOnGbif ? gbifPortalUrl({ lat, lon, radiusKm, years }) : gbifPortalAnyLocationUrl({ years }),
        datasetsHeading: datasetLean(near, datasets),
        footerNote: circleOnGbif ? null : "gbif.org can't show this area as a circle",
        onRow: (row) => onPickSpecies({ taxonKey: row.key, name: row.primary, scientificName: row.secondary || (row.note ? null : row.primary) }),
        // no common name: the primary name is the scientific one (unless its lookup failed), so no second lookup (review #216)
      }));
      revealSpot({ lat, lon, radiusKm }); // the list is taller than the status it replaced
      return near;
    } catch (error) {
      if (error?.name === 'AbortError') return null;
      console.error('[what-lives-here] GBIF search failed', { lat, lon, radiusKm, years, error });
      card.showStatus(withLayers({ heading: HEADING, message: `GBIF search failed (${error.message})`, retry: () => run(lat, lon) }));
      revealSpot({ lat, lon, radiusKm }); // longer, and a Retry below it (review #215)
      return null;
    }
  }

  /**
   * One canvas click. Armed: a ground click searches (the query promise). Not armed: a ground click with a value layer on reads the
   * layers there (readSpot's promise). Otherwise null.
   */
  function handleClick(event) {
    if (!armed && !readLayers) return null;
    const picked = viewer.scene.pick(event.position);
    const position = groundAt(event.position);
    const kind = classifyClick({ picked, position });
    if (kind === 'entity') return null;
    if (!armed) {
      if (kind !== 'ground' || groundClaimed(event.position)) return null;
      const spot = Cesium.Cartographic.fromCartesian(position);
      return readSpot(Cesium.Math.toDegrees(spot.latitude), Cesium.Math.toDegrees(spot.longitude));
    }
    if (kind === 'sky') {
      card.showStatus({ heading: HEADING, message: `${touch() ? 'Tap' : 'Click'} on the globe, not the sky.` });
      return null;
    }
    const cartographic = Cesium.Cartographic.fromCartesian(position);
    setArmed(false, 'pick');
    return run(Cesium.Math.toDegrees(cartographic.latitude), Cesium.Math.toDegrees(cartographic.longitude));
  }

  const handler = handlerFor(viewer.scene.canvas);
  handler.setInputAction((event) => { void handleClick(event); }, Cesium.ScreenSpaceEventType.LEFT_CLICK);
  // M2: an Escape another control already handled (the species search hiding its suggestions) does not also disarm.
  doc.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && armed) setArmed(false);
  });

  return {
    get armed() { return armed; },
    arm() {
      controller?.abort(); // a search still in flight must not replace the prompt or leave a Retry for the old spot
      removeArea(); // the prompt no longer describes the old circle
      setArmed(true);
      // A touch screen taps and cancels with ×; a mouse clicks and has Escape too (critic 2026-12-05: a phone read "Click"
      // and "Esc").
      card.showStatus({ heading: HEADING, message: touch() ? 'Tap a spot on the globe. × cancels.' : 'Click a spot on the globe. Esc or × cancels.' });
    },
    disarm() { setArmed(false); },
    /** The card was dismissed: abort the search it was waiting for (aborted searches are silent), disarm, remove the outline. */
    cancel() { controller?.abort(); setArmed(false); removeArea(); },
    /**
     * The card stopped showing this controller's status or list (its onListEnd): remove the outline, and abort a search still in
     * flight, whose card is gone. Armed state is left alone: a marker's details can replace the prompt while it is armed.
     */
    listEnded() { controller?.abort(); removeArea(); },
    handleClick,
    destroy() { handler.destroy(); controller?.abort(); removeArea(); },
  };
}
