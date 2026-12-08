/**
 * What the Compare pill puts beside the map layer that is on: one partner per drape, authored, never guessed. The pill
 * used to take the next drape of the layer's Layers-panel group, so Esri land cover opened against GEDI forest biomass,
 * a 2019 map that paints the Sahara navy (first-visitor critic 2026-12-07). A partner shows the same kind of thing from
 * another source (two land covers, two greenness indices, two mammal maps) or what drives or answers it (forest loss and
 * its drivers, sea temperature and marine heatwaves), over the same places. compareUi.js refuses a drape without one.
 */
export const COMPARE_PARTNERS = Object.freeze({
  // Habitats
  'esri-lulc': 'gibs-landcover',
  'gibs-landcover': 'esri-lulc',
  'gibs-biomass': 'gibs-canopy',
  'gibs-canopy': 'gibs-biomass',
  ifl: 'hansen-loss',
  forty: 'ifl',
  'natural-lands': 'human-footprint',
  wetlands: 'surface-water',
  'surface-water': 'wetlands',
  'tidal-marsh': 'wetlands',
  seagrass: 'kelp',
  kelp: 'seagrass',
  // Land conditions
  ndvi: 'gibs-evi',
  'gibs-evi': 'ndvi',
  'gibs-gpp': 'gibs-evi',
  'soil-moisture': 'ndvi',
  'gibs-lst': 'soil-moisture',
  'gibs-disturbance': 'hansen-loss',
  'aef-change': 'gibs-disturbance',
  // Ocean conditions
  oisst: 'mhw',
  mhw: 'oisst',
  'chlor-a': 'cmems-pft',
  'cmems-pft': 'chlor-a',
  'cmems-zooc': 'chlor-a',
  'cmems-o2': 'oisst',
  'cmems-ph': 'cmems-o2',
  'crw-seaice': 'oisst',
  // Coral heat stress
  'crw-bleaching': 'crw-dhw',
  'crw-dhw': 'crw-hotspot',
  'crw-hotspot': 'crw-dhw',
  'crw-outlook': 'crw-dhw',
  // Human impact
  'hansen-loss': 'loss-drivers',
  'loss-drivers': 'hansen-loss',
  'human-footprint': 'natural-lands',
  'gibs-nightlights': 'human-footprint',
  'gibs-anthromes': 'human-footprint',
  'protected-areas': 'human-footprint',
  // Disease and vectors
  malaria: 'human-footprint',
  // Biodiversity patterns
  bii: 'human-footprint',
  reptiles: 'mammals',
  mammals: 'reptiles',
  'gibs-mammals': 'mammals',
  'gibs-amphibians': 'gibs-mammals',
  'soil-bacteria': 'gibs-landcover',
  // Species records
  'obis-grid': 'chlor-a',
  'camera-traps': 'edna',
  edna: 'camera-traps',
});
