import * as Cesium from 'cesium';
import { StyleManager } from './ui.js';
import { showWholeGlobe } from './camera.js';
import { DataLayerManager } from './data/manager.js';
import birdsLayer from './data/birds.js';
import aloftLayer from './data/aloft.js';
import occurrencesLayer from './data/occurrences.js';
import tracksLayer from './data/tracks.js';
import wastewaterLayer from './data/wastewater.js';
import otnLayer from './data/otn.js';
import hpaiLayer from './data/hpai.js';
import neonLayer from './data/neon.js';
import gfwLayer from './data/gfw.js';
import whispersLayer from './data/whispers.js';
import riversLayer from './data/rivers.js';
import ecoregionsLayer from './data/ecoregions.js';
import { marineRealmsLayer } from './data/marineRealms.js';
import { freshwaterFishLayer } from './data/freshwaterFish.js';
import { plantsWcvpLayer } from './data/plantsWcvp.js';
import { hotspotsLayer } from './data/hotspots.js';
import speciesLayer, { DEFAULT_SPECIES_PARAMS } from './data/species.js';
import { createBioClient } from './bio/gbif.js';
import { createWhatLivesHere } from './bio/whatLivesHere.js';
import { createRevealSpot } from './bio/revealSpot.js';
import { createShortViewportRegions, SHORT_VIEWPORT_QUERY } from './bio/shortViewport.js';
import { createSpeciesPanel } from './bio/speciesPanel.js';
import { createPhoneFold } from './bio/phoneFold.js';
import { createModeledRangeControl } from './bio/modeledRangeControl.js';
import { createModeledRangeLayer, loadModeledList } from './data/modeledRange.js';
import { createEffortControl } from './bio/effortControl.js';
import { createEffortLayer } from './data/effort.js';
import { createDetailsCard } from './bio/detailsCard.js';
import firesLayer from './data/fires.js';
import h5n1Layer from './data/h5n1.js';
import droughtLayer from './data/drought.js';
import cetaceansLayer from './data/cetaceans.js';
import neonVectorsLayer from './data/neon-vectors.js';
import phenologyLayer from './data/phenology.js';
import arbonetLayer from './data/arbonet.js';
import { biotimeLayer } from './data/biotime.js';
import { crwOutlookLayer } from './data/crwOutlook.js';
import { cmemsPftLayer } from './data/cmemsPft.js';
import { crwBleachingLayer, oisstLayer, chlorALayer, crwDhwLayer, crwHotspotLayer, crwSeaIceLayer, mhwLayer, ndviLayer, soilMoistureLayer, cmemsO2Layer, cmemsPhLayer, cmemsZoocLayer, setDrapeSplit, drapeStackState, onDrapeRestack } from './data/rasterDrape.js';
import { gibsLandCoverLayer, gibsEviLayer, gibsLstLayer, gibsNightLightsLayer, gibsBiomassLayer, gibsAmphibianLayer, gibsMammalLayer, gibsGppLayer, gibsCanopyLayer, gibsAnthromesLayer, gibsDisturbanceLayer } from './data/gibsLayer.js';
import { hansenLossLayer } from './data/hansenLoss.js';
import { esriLulcLayer } from './data/esriLulc.js';
import { lossDriversLayer } from './data/lossDrivers.js';
import { mangrovesLayer } from './data/mangroves.js';
import { haedatLayer } from './data/haedat.js';
import { penguinsLayer } from './data/penguins.js';
import { surfaceWaterLayer } from './data/surfaceWater.js';
import { humanFootprintLayer } from './data/humanFootprint.js';
import { malariaLayer } from './data/malaria.js';
import { biiLayer } from './data/bii.js';
import { reptilesLayer } from './data/reptiles.js';
import { mammalsLayer } from './data/mammals.js';
import { soilBacteriaLayer } from './data/soilBacteria.js';
import { wetlandsLayer } from './data/wetlands.js';
import { iflLayer } from './data/ifl.js';
import { fortyLayer } from './data/forty.js';
import { aefChangeLayer } from './data/aefChange.js';
import { naturalLandsLayer } from './data/naturalLands.js';
import { tidalMarshLayer } from './data/tidalMarsh.js';
import { seagrassLayer } from './data/seagrass.js';
import { kelpLayer } from './data/kelp.js';
import { obisGridLayer } from './data/obisGrid.js';
import { protectedAreasLayer } from './data/protectedAreas.js';
import { cameraTrapsLayer, ednaLayer } from './data/gbifMethodGrid.js';
import { invasivesLayer } from './data/invasives.js';
import { installDrapeExclusivity, replacedNotice } from './data/drapeExclusive.js';
import { createCompare, encodeCompareParam, decodeCompareParam } from './compare.js';
import { installCompareUi } from './compareUi.js';
import { installAbout } from './about.js';
import { stackAboveChrome } from './bottomStack.js';
import { createObservedTime, attachObservedTime, installObservedTimeUi, rowTimeText, labelUnit, restoreSharedInstant } from './observedTime.js';
import { LAYER_STATE_REGISTRY } from './data/layerState.js';
import { LAYER_GROUPS } from './data/layerGroups.js';
import { registerDataCredits } from './data/dataCredits.js';
import { MapStackController } from './mapStackController.js';
import {
  installRenderGovernor,
  getRenderGovernorDiagnostics,
  governorRequestRender,
  holdContinuousRender,
  releaseContinuousRender,
} from './renderGovernor.js';

/**
 * Extract a human-readable error message from any thrown value.
 * Handles Error objects, strings, and plain objects with message/error fields.
 * @param {*} error — caught exception value
 * @returns {string} best-effort error description
 */
function describeError(error) {
  if (!error) return 'Unknown initialization error';
  if (error instanceof Error) {
    if (error.message && error.message.trim()) return error.message.trim();
    return error.name || 'Initialization error';
  }
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (typeof error === 'object') {
    const maybeMessage = String(error.message || error.error || '').trim();
    if (maybeMessage) return maybeMessage;
    try {
      const serialized = JSON.stringify(error);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // ignore serialization error
    }
  }
  return String(error);
}

/**
 * wildeye — main entry point.
 * Initializes CesiumJS on the keyless globe, the style system, HUD, data layers and share links.
 */
async function init() {
  const loadingScreen = document.getElementById('loading-screen');
  const loaderStatus = loadingScreen.querySelector('.loader-status');

  try {
    loaderStatus.textContent = 'Loading the globe…';

    // Create the Cesium viewer with minimal chrome
    const viewer = new Cesium.Viewer('cesiumContainer', {
      timeline: false,
      animation: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      vrButton: false,
      selectionIndicator: false,
      infoBox: false,
      baseLayer: false,
      // No star box: the globe sits on the page colour, as a map in a figure does (grill_wildeye_visual_update_2026-10-20, Q4).
      // It also takes the six star faces (276 KB) out of a first visit.
      skyBox: false,
      // Visible attribution container (styled subtly via #cesium-credits). The
      // credit line stays visible in clean-view AND recording modes too, since
      // the basemap and data terms require attribution while their content is
      // displayed, including the "Data attribution" link that opens the
      // per-layer license popover.
      creditContainer: (() => {
        const el = document.createElement('div');
        el.id = 'cesium-credits';
        document.body.appendChild(el);
        return el;
      })(),
      msaaSamples: 4,
      contextOptions: {
        webgl: {
          preserveDrawingBuffer: true,
        },
      },
    });

    // Cap the default render loop at 60 fps. Cesium's loop otherwise runs at
    // the display's refresh rate — 120 Hz on ProMotion panels — doubling GPU
    // and CPU burn for zero visual benefit in a map app whose animation
    // cadences (poll interpolation, trail fades, style crossfades) are all
    // designed against wall-clock time, not frame count. Measured on the
    // 2026-08-05 perf investigation as a strict halving of idle burn on
    // 120 Hz hardware; a no-op on 60 Hz displays. (perf item 2)
    viewer.targetFrameRate = 60;

    // Register per-layer data attribution into the "Data attribution" popover.
    // Required by each source's license (ODbL, CC BY-NC-SA, NASA FIRMS, etc.);
    // strings are verbatim from DATA_SOURCES.md. Static + always-present in the
    // expandable bottom-left credit lightbox (showOnScreen=false), so they never
    // clutter the on-globe line. See docs/pre-ship-audit-2026-07-01.md H11.
    registerDataCredits(viewer);

    // The page colour behind the globe, read from style.css --page so the two cannot drift. skyBox: false above also
    // leaves out Cesium's sun and moon discs (Viewer: "no skyBox, Sun, or Moon will be added"). The atmosphere stays,
    // softened: Cesium's default is bright enough to read as a hard cyan seam at the limb.
    const pageColour = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
    if (!pageColour) throw new Error('style.css defines no --page colour for the globe background');
    viewer.scene.backgroundColor = Cesium.Color.fromCssColorString(pageColour);
    viewer.scene.skyAtmosphere.show = true;
    viewer.scene.skyAtmosphere.atmosphereLightIntensity = 18;
    viewer.scene.skyAtmosphere.saturationShift = -0.12;
    viewer.scene.skyAtmosphere.brightnessShift = -0.08;
    viewer.scene.globe.show = true;

    loaderStatus.textContent = 'Loading map layers…';

    const mapStackController = new MapStackController(viewer, {
      // Rebroadcast stack changes as a window CustomEvent so the UI can follow
      // provider-driven switches (the Esri → OSM fallback). Fires on
      // 'switching'/'ready'/'error'.
      onChange: (state) => {
        window.dispatchEvent(new CustomEvent('gev:map-stack-changed', { detail: state }));
      },
      onError: (message) => console.warn('[MapStack]', message),
    });
    await mapStackController.setStack('esri-imagery', { silent: true });

    // Initialize the style manager (post-processing, HUD, locations, share links)
    const styleManager = new StyleManager(viewer, { mapStackController });

    // Without a share link, open on the whole globe.
    if (!styleManager.hasShareState) {
      showWholeGlobe(viewer);
    } else {
      loaderStatus.textContent = 'Opening the shared view…';
    }

    // Initialize data layer manager
    const dataManager = new DataLayerManager(viewer, {
      allowQaRegistration: import.meta.env.DEV,
    });
    dataManager.register(birdsLayer);
    dataManager.register(aloftLayer);
    dataManager.register(crwBleachingLayer);
    dataManager.register(crwOutlookLayer);
    dataManager.register(oisstLayer);
    dataManager.register(chlorALayer);
    dataManager.register(cmemsPftLayer);
    dataManager.register(crwDhwLayer);
    dataManager.register(crwHotspotLayer);
    dataManager.register(crwSeaIceLayer);
    dataManager.register(mhwLayer);
    dataManager.register(ndviLayer);
    dataManager.register(soilMoistureLayer);
    dataManager.register(cmemsO2Layer);
    dataManager.register(cmemsPhLayer);
    dataManager.register(cmemsZoocLayer);
    const gibsLayers = [gibsLandCoverLayer, gibsEviLayer, gibsLstLayer, gibsNightLightsLayer, gibsBiomassLayer, gibsAmphibianLayer, gibsMammalLayer, gibsGppLayer, gibsCanopyLayer, gibsAnthromesLayer, gibsDisturbanceLayer];
    for (const layer of gibsLayers) dataManager.register(layer);
    dataManager.register(hansenLossLayer);
    dataManager.register(esriLulcLayer);
    dataManager.register(lossDriversLayer);
    dataManager.register(surfaceWaterLayer);
    dataManager.register(humanFootprintLayer);
    dataManager.register(malariaLayer);
    dataManager.register(biiLayer);
    dataManager.register(reptilesLayer);
    dataManager.register(mammalsLayer);
    dataManager.register(soilBacteriaLayer);
    dataManager.register(wetlandsLayer);
    dataManager.register(iflLayer);
    dataManager.register(fortyLayer);
    dataManager.register(aefChangeLayer);
    dataManager.register(naturalLandsLayer);
    dataManager.register(tidalMarshLayer);
    dataManager.register(seagrassLayer);
    dataManager.register(kelpLayer);
    dataManager.register(obisGridLayer);
    dataManager.register(protectedAreasLayer);
    dataManager.register(cameraTrapsLayer);
    dataManager.register(ednaLayer);
    // One drape at a time (W0-3) — except the two sides of a swipe compare (GIBS stage 2).
    const drapeLayers = [crwBleachingLayer, crwOutlookLayer, oisstLayer, chlorALayer, cmemsPftLayer, crwDhwLayer, crwHotspotLayer, crwSeaIceLayer, mhwLayer, ndviLayer, soilMoistureLayer, cmemsO2Layer, cmemsPhLayer, cmemsZoocLayer, ...gibsLayers, esriLulcLayer, hansenLossLayer, lossDriversLayer, surfaceWaterLayer, humanFootprintLayer, malariaLayer, biiLayer, reptilesLayer, mammalsLayer, soilBacteriaLayer, wetlandsLayer, tidalMarshLayer, seagrassLayer, kelpLayer, iflLayer, fortyLayer, aefChangeLayer, naturalLandsLayer, obisGridLayer, protectedAreasLayer, cameraTrapsLayer, ednaLayer];
    const drapeIds = drapeLayers.map((l) => l.id);
    const compare = createCompare({
      dataManager,
      drapeIds,
      setSplit: (id, dir) => setDrapeSplit(viewer.imageryLayers, id, dir),
      setPosition: (p) => {
        viewer.scene.splitPosition = p;
        governorRequestRender('compare-divider');
      },
    });
    installDrapeExclusivity(dataManager, drapeIds, {
      exempt: compare.exempt,
      onReplaced: ({ off }) => {
        const nameOf = new Map(dataManager.getAll().map((l) => [l.id, l.name]));
        dataManager.showPanelNotice(replacedNotice(off.map((id) => nameOf.get(id) || id)));
      },
    });
    styleManager.shareLinkManager.setCompareParamProvider(() => encodeCompareParam(compare.getState()));
    compare.subscribe(() => styleManager.shareLinkManager.onCompareStateChange());
    const initialCmp = styleManager.initialCompareParam;
    if (initialCmp) {
      // After the share restore: its layer lane would otherwise leave only the last-restored drape on.
      styleManager.initialRestorePromise
        .then(() => {
          const c = decodeCompareParam(initialCmp, drapeIds);
          return c && compare.set(c.left, c.right, c.position);
        })
        .catch((e) => console.error(`[compare] share link cmp=${initialCmp} not restored:`, e));
    }
    dataManager.register(occurrencesLayer);
    dataManager.register(tracksLayer);
    dataManager.register(wastewaterLayer);
    dataManager.register(otnLayer);
    dataManager.register(hpaiLayer);
    dataManager.register(neonLayer);
    dataManager.register(gfwLayer);
    dataManager.register(mangrovesLayer);
    dataManager.register(invasivesLayer);
    dataManager.register(whispersLayer);
    dataManager.register(riversLayer);
    dataManager.register(ecoregionsLayer);
    dataManager.register(marineRealmsLayer);
    dataManager.register(freshwaterFishLayer);
    dataManager.register(plantsWcvpLayer);
    dataManager.register(hotspotsLayer);
    dataManager.register(firesLayer);
    dataManager.register(h5n1Layer);
    dataManager.register(droughtLayer);
    dataManager.register(cetaceansLayer);
    dataManager.register(neonVectorsLayer);
    dataManager.register(phenologyLayer);
    dataManager.register(arbonetLayer);
    dataManager.register(biotimeLayer);
    dataManager.register(haedatLayer);
    dataManager.register(penguinsLayer);
    dataManager.register(speciesLayer);
    // Shared observed-time selector: one bar, every bio layer samples its own data at the instant.
    // No domain constant: the bar spans the union of what the enabled layers declare they can
    // serve (getObservedExtent), so it cannot advertise hours no layer has data for.
    const observedTime = createObservedTime();
    const observedLayers = [birdsLayer, crwBleachingLayer, oisstLayer, chlorALayer, cmemsPftLayer, crwDhwLayer, crwHotspotLayer, crwSeaIceLayer, mhwLayer, ndviLayer, soilMoistureLayer, cmemsO2Layer, cmemsPhLayer, cmemsZoocLayer, occurrencesLayer, tracksLayer, wastewaterLayer, otnLayer, hpaiLayer, neonLayer, gfwLayer, whispersLayer, arbonetLayer, biotimeLayer, phenologyLayer, neonVectorsLayer, cetaceansLayer, droughtLayer, h5n1Layer, firesLayer, riversLayer, ...gibsLayers.filter((l) => l !== gibsBiomassLayer), esriLulcLayer, hansenLossLayer, humanFootprintLayer, malariaLayer, biiLayer, seagrassLayer, mangrovesLayer, haedatLayer];
    attachObservedTime(observedTime, dataManager, observedLayers, { requestRender: governorRequestRender });
    installObservedTimeUi(observedTime, dataManager, observedLayers);
    // The share link carries the bar's instant when it is off Live (ot=). A link's instant waits for the restored layers' spans
    // (restoreSharedInstant); until it lands the link keeps naming it, so the address bar does not drop to Live in between.
    let sharedInstant = styleManager.initialObservedTimeMs;
    styleManager.shareLinkManager.setObservedTimeProvider(() => observedTime.getMs() ?? sharedInstant);
    observedTime.subscribe(() => styleManager.shareLinkManager.onObservedTimeChange());
    if (sharedInstant !== null) {
      styleManager.initialRestorePromise
        .then(() => restoreSharedInstant(observedTime, sharedInstant, {
          layerIds: observedLayers.map((l) => l.id),
          isEnabled: (id) => dataManager.isEnabled(id),
        }))
        .then((r) => {
          if (r.status === 'clamped' || r.status === 'no-span') console.warn(`[observedTime] share link ot=${new Date(sharedInstant).toISOString()}: ${r.status}, bar at ${r.iso ?? 'Live'}`);
        })
        .catch((e) => console.error('[observedTime] share link time not restored:', e))
        .finally(() => {
          sharedInstant = null;
          styleManager.shareLinkManager.onObservedTimeChange();
        });
    }
    // A layer that follows the time bar says which time its row shows once the bar is scrubbed, not when it was fetched,
    // and where the bar is past that layer's own data, the edge it stops at (review #218).
    const shownAt = (id) => {
      const module = observedLayers.find((l) => l.id === id);
      return module ? rowTimeText(observedTime.getMs(), observedTime.layerSpan(id), labelUnit([module], () => true)) : null;
    };
    dataManager.setObservedLabel(shownAt);
    observedTime.subscribe(() => dataManager.setObservedLabel(shownAt));
    installAbout({ doc: document });
    // After the time bar's store exists: a scrub relabels each compare side (a gap has no restack).
    const compareUi = installCompareUi({
      doc: document,
      compare,
      dataManager,
      container: document.getElementById('cesiumContainer'),
      drapes: drapeLayers.map((l) => ({ id: l.id, name: l.name })),
      groups: LAYER_GROUPS,
      onRestack: onDrapeRestack,
      observedTime,
      // the divider's line stops short of these (and of the Compare panel) where it crosses them (critic 2026-12-07)
      clearOf: () => [
        ...['title-bar', 'top-center-actions', 'observed-time', 'command-dock', 'cesium-credits'].map((id) => document.getElementById(id)),
        ...document.querySelectorAll('#left-panel-stack > *'),
        // the captions hang below the top buttons' box (style.css: top: calc(100% + 3px))
        ...document.querySelectorAll('#top-center-actions .action-label'),
      ],
    });
    // Bottom-centre is one stack above the dock and the map credits: time bar, then compare pill | panel.
    // The details card (made below) sits beside it: its CSS bottom is a constant, the stack's is measured, so where
    // they overlap across the card rises above the stack. On a short viewport the card hangs from the top instead.
    const bottomStack = stackAboveChrome({
      doc: document,
      below: () => [document.getElementById('command-dock'), document.getElementById('cesium-credits')],
      items: () => [
        document.getElementById('observed-time'),
        [compareUi.toggle, compareUi.panel],
      ],
      beside: () => [document.getElementById('bio-card')],
      // the open Layers / Species panels: the time bar moves right of them instead of sitting under them
      walls: () => [...document.querySelectorAll('#left-panel-stack > *')], // a collapsed one is a header up top: no overlap
      // and so does the Compare panel: the open Layers panel hid its left picker and date (critic 2026-12-05)
      dodge: () => [document.getElementById('observed-time'), compareUi.panel],
      topAnchored: () => window.matchMedia(SHORT_VIEWPORT_QUERY).matches,
    });
    // Compare opening or closing re-places the stack (after compareUi's own listener has shown or hidden the panel): its
    // ResizeObserver did not reliably see the panel's display change, so the panel stayed under the open Layers panel
    // unless something else resized later (2026-12-06).
    compare.subscribe(() => bottomStack.place());
    // Restoration starts only after the complete production registry is sealed.
    dataManager.finalizeRegistrations(LAYER_STATE_REGISTRY);
    if (import.meta.env.DEV) {
      window.__gevQaRegisterLayer = (targetManager, layerModule) => {
        if (targetManager !== dataManager) throw new Error('QA layer manager mismatch');
        return dataManager.registerForQa(layerModule);
      };
      window.__gevQaUnregisterLayer = (targetManager, layerId) => {
        if (targetManager !== dataManager) throw new Error('QA layer manager mismatch');
        return dataManager.unregisterForQa(layerId);
      };
    }
    dataManager.buildTogglePanel(document.getElementById('data-toggles'), { groups: LAYER_GROUPS });
    styleManager.attachDataManager(dataManager);
    // Biology details card: Cesium's info box is off, so this is where biology markers show their details.
    // Dismissing the card cancels the what-lives-here search it was waiting for (the controller is created below), and the
    // searched circle's outline goes whenever the card stops showing that search's list, e.g. when a marker's details replace it.
    let whatLivesHere = null;
    const bioCard = createDetailsCard({ viewer, layerName: (id) => dataManager.layers.get(id)?.module?.name || id, onDismiss: () => whatLivesHere?.cancel(), onListEnd: () => whatLivesHere?.listEnded() });
    document.body.appendChild(bioCard.element);
    document.body.appendChild(bioCard.announcer);
    bottomStack.place(); // the card is beside the stack from here on: this place() starts watching it
    // Species search and "what lives here" (docs/superpowers/specs/2026-09-13-species-search-design.md).
    const bioClient = createBioClient();
    let speciesPanel = null;
    // Fix round 4: on a short viewport the open left panel and the card take turns, so neither covers the other or the pick target
    // (src/bio/shortViewport.js; style.css gives each its region). The fold is temporary, so it is not persisted or shared.
    createShortViewportRegions({
      stack: document.getElementById('left-panel-stack'),
      cardElement: bioCard.element,
      dismissCard: () => bioCard.element.querySelector('.bio-card-close')?.click(),
      setPanelCollapsed: (id, collapsed) => styleManager.setPanelCollapsed(id, collapsed, { persist: false, syncShare: false }),
    });
    // Stage 3 "What's here": a WHAT LIVES HERE click also reads every enabled GIBS layer (and forest loss, surface water, mangroves, GRIIS lists) at the spot (grill A14).
    // The chosen species' modeled range (docs/superpowers/specs/2026-09-30-modeled-range-design.md) is read there too while it is on.
    const modeledRangeLayer = createModeledRangeLayer();
    modeledRangeLayer.init(viewer);
    const readGibsLayers = ({ lat, lon }) => [
      ...[crwOutlookLayer, oisstLayer, crwDhwLayer, crwHotspotLayer, crwSeaIceLayer, mhwLayer, ndviLayer, soilMoistureLayer, chlorALayer, cmemsPftLayer, cmemsZoocLayer, ...gibsLayers, esriLulcLayer, hansenLossLayer, lossDriversLayer, surfaceWaterLayer, humanFootprintLayer, malariaLayer, biiLayer, reptilesLayer, mammalsLayer, soilBacteriaLayer, wetlandsLayer, tidalMarshLayer, seagrassLayer, kelpLayer, iflLayer, fortyLayer, aefChangeLayer, obisGridLayer, protectedAreasLayer, cameraTrapsLayer, ednaLayer, mangrovesLayer, invasivesLayer, marineRealmsLayer, freshwaterFishLayer, plantsWcvpLayer, hotspotsLayer, haedatLayer, penguinsLayer].filter((l) => dataManager.isEnabled(l.id)),
      ...(modeledRangeLayer.isEnabled() ? [modeledRangeLayer] : []),
    ].map((l) => ({ icon: l.icon, name: l.name, result: l.readoutAt(lat, lon) }));
    let groundPickInFlight = false;
    // A portrait phone folds SPECIES when the globe is next (phoneFold.js); a short landscape viewport has its own turn-taking (above).
    const phoneFold = createPhoneFold({
      isPhone: () => window.matchMedia('(max-width: 720px)').matches && !window.matchMedia(SHORT_VIEWPORT_QUERY).matches,
      panel: document.getElementById('species-panel'),
      setPanelCollapsed: (collapsed) => styleManager.setPanelCollapsed('species-panel', collapsed, { persist: false, syncShare: false }),
      cardClose: () => bioCard.element.querySelector('.bio-card-close'),
    });
    whatLivesHere = createWhatLivesHere({
      viewer,
      client: bioClient,
      card: bioCard,
      getParams: () => dataManager.getLayerParams('species') || DEFAULT_SPECIES_PARAMS,
      onPickSpecies: ({ taxonKey, name, scientificName }) => {
        speciesPanel?.chooseTaxon({ taxonKey, name, scientificName }).catch((error) => console.error('[species] could not map the picked species', { taxonKey, error }));
      },
      onArmedChange: (armed, reason) => {
        phoneFold.onArmedChange(armed, reason);
        speciesPanel?.render();
        // The pick disarms inside the same click the radar drape also hears; block that click for the rest of its task.
        if (reason === 'pick') { groundPickInFlight = true; setTimeout(() => { groundPickInFlight = false; }, 0); }
      },
      readLayers: readGibsLayers,
      groundClaimed: (position) => birdsLayer.claimsGroundClick(position),
      // A card over its own spot (a phone's wide card, a tap low on the screen) pans the globe to show the spot above it.
      revealSpot: createRevealSpot({
        viewer,
        cardElement: bioCard.element,
        // the lowest edge of the chrome in the spot's column: the panels and the title and actions at the top
        topOf: (spot) => Math.max(0, ...[...document.querySelectorAll('#left-panel-stack > *, #title-bar, #top-center-actions')]
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.height > 0 && r.left <= spot.x && spot.x <= r.right && r.top < spot.y)
          .map((r) => r.bottom)),
      }),
    });
    // A ground click while "what lives here" is armed is its search, not a click on a radar's drape.
    birdsLayer.setGroundClickGuard(() => Boolean(whatLivesHere?.armed) || groundPickInFlight);
    speciesPanel = createSpeciesPanel({ dataManager, speciesLayer, client: bioClient, whatLivesHere, onShowGlobe: (kind) => phoneFold.fold(kind) });
    createModeledRangeControl({ dataManager, client: bioClient, layer: modeledRangeLayer, loadList: loadModeledList() });
    // Recording effort for the chosen species' class (docs/superpowers/specs/2026-09-30-effort-layer-design.md).
    const effortLayer = createEffortLayer();
    effortLayer.init(viewer);
    createEffortControl({ dataManager, client: bioClient, layer: effortLayer });

    // Keep startup chrome truthful: a share is not restored until camera,
    // visual/map/panel lanes, and every requested layer have terminated.
    void Promise.all([
      styleManager.initialRestorePromise,
      new Promise((resolve) => setTimeout(resolve, 1000)),
    ]).finally(() => {
      loadingScreen.classList.add('hidden');
    });

    // Expose for debugging
    // Idle render governor: flips the scene into requestRenderMode whenever
    // nothing animates per frame. Installed AFTER every module above has had
    // its chance to register pre-install holds. (perf wave 2)
    installRenderGovernor(viewer);

    // The follow camera recomputes the tracked target's dead-reckon position
    // every frame — tracking anything is a per-frame animation. (perf wave 2)
    viewer.trackedEntityChanged.addEventListener(() => {
      if (viewer.trackedEntity) holdContinuousRender('tracked-entity');
      else releaseContinuousRender('tracked-entity');
    });

    // Hidden-state suspension (perf wave 2): when the window/tab is hidden,
    // stop the default render loop outright — a hidden canvas repaints for
    // nobody, and browser rAF throttling still lets throttled frames burn
    // GPU. Holder/data state is untouched, so return is seamless: restore
    // the loop, refresh the one DOM surface we gated, render a frame.
    const syncVisibilitySuspension = () => {
      const hidden = document.hidden;
      viewer.useDefaultRenderLoop = !hidden;
      if (!hidden) {
        if (dataManager._panelRefreshPendingOnVisible) {
          dataManager._panelRefreshPendingOnVisible = false;
          dataManager._refreshTogglePanel();
        }
        governorRequestRender('visibility-restore');
      }
    };
    document.addEventListener('visibilitychange', syncVisibilitySuspension);
    // Apply the CURRENT state too — bootstrap can complete while the tab is
    // already hidden, and waiting for the next transition would leave the
    // loop burning behind a hidden tab. (perf wave 2 fix)
    syncVisibilitySuspension();

    window.__godsEyeView = {
      // QA (scripts/qa-readout.mjs, qa-known-answer.mjs): every enabled GIBS layer's readout rows at a point.
      readoutAt: (lat, lon) => Promise.all(readGibsLayers({ lat, lon }).map((r) => r.result)),
      // qa-species modeled-range: the switch's layer, its taxon and error
      modeledRange: modeledRangeLayer,
      // qa-effort: the RECORDING EFFORT switch's layer, its class, years and error
      effort: effortLayer,
      viewer,
      styleManager,
      dataManager,
      // the shared observed-time store: qa-observed-time asserts the bar's span against the data
      observedTime,
      // swipe compare + what each stacked drape is drawing: qa-compare asserts the split on the live layers
      compare,
      drapeStack: () => drapeStackState(viewer.imageryLayers),
      mapStackController,
      getRenderGovernorDiagnostics,
      requestRender: governorRequestRender,
    };

  } catch (error) {
    console.error("God's Eye View initialization failed:", error);
    loaderStatus.textContent = `Error: ${describeError(error)}`;
    loaderStatus.style.color = '#ff4444';
  }
}

init();
