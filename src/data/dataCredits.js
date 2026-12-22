import * as Cesium from 'cesium';

/**
 * Per-layer data attribution registered into Cesium's credit display.
 *
 * Legal requirement (see DATA_SOURCES.md, findings H10/H11 in
 * docs/pre-ship-audit-2026-07-01.md): every third-party data layer this app can
 * display carries its own license and required attribution (GBIF/OBIS per-record
 * licences, NASA, NOAA, Movebank, ...).
 * The MIT code license does NOT cover this data.
 *
 * These credits are registered ONCE at init as STATIC credits with
 * showOnScreen=false, so they live in the expandable bottom-left "Data
 * attribution" lightbox (Cesium's credit popover) rather than cluttering the
 * on-globe line. Always-present is intentional and reversible: the lightbox is
 * the app's canonical attribution surface and DATA_SOURCES.md is the
 * machine-readable index. Strings are copied verbatim from DATA_SOURCES.md — if
 * you add a data source, add it there AND here.
 */

/**
 * Attribution entries. `html` is the credit markup; keep it minimal and
 * link out where DATA_SOURCES.md provides a canonical URL. Order roughly
 * follows DATA_SOURCES.md (live sources, then bundled snapshots).
 * @type {{ key: string, html: string }[]}
 */
export const DATA_CREDITS = [
  // ── Live sources ────────────────────────────────────────────────
  {
    key: 'aloft-baltrad',
    html:
      'European bird migration profiles: ' +
      '<a href="https://aloftdata.eu" target="_blank" rel="noopener">Aloft / BALTRAD_VPTS</a> ' +
      '(CC0, doi:10.5281/zenodo.14711024)',
  },
  {
    key: 'noaa-crw',
    html: 'Coral bleaching alerts, degree heating weeks, HotSpot, sea ice, marine heatwaves and the four-month bleaching outlook: Courtesy <a href="https://coralreefwatch.noaa.gov" target="_blank" rel="noopener">NOAA Coral Reef Watch</a> (daily 5 km products v3.1, Bleaching Alert Area on the legacy 0–4 scale; daily 5 km Marine Heatwave Watch v1.0.1, categories after Hobday et al. 2018, doi:10.5670/oceanog.2018.205; Four-Month Coral Bleaching Heat Stress Outlook v5, CFSv2, 0.5°)',
  },
  {
    key: 'noaa-ndvi-cdr',
    html: 'Vegetation greenness: <a href="https://www.ncei.noaa.gov/products/climate-data-records/normalized-difference-vegetation-index" target="_blank" rel="noopener">NOAA NDVI Climate Data Record</a> (VIIRS daily 0.05°, downloaded from NCEI\'s archive, every 5th cell)',
  },
  {
    key: 'jrc-gdo',
    html: 'Soil moisture anomaly: contains modified Copernicus Emergency Management Service information 2026. <a href="https://drought.emergency.copernicus.eu/" target="_blank" rel="noopener">Copernicus Global Drought Observatory</a>, Soil Moisture Index Anomaly v3.0.1 (European Commission, Joint Research Centre; LISFLOOD, 1995–2024 baseline; doi:10.2905/JRC.NXWJPVG; <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>), dekadal 0.05°, every 5th cell, classed as on GDO\'s maps. Provided as is; not an early warning.',
  },
  {
    key: 'nasa-gibs',
    html: 'Land cover, vegetation (EVI), land surface temperature, night lights, forest biomass, species richness, plant productivity, canopy height, anthropogenic biomes and vegetation disturbance: '
      + 'We acknowledge the use of imagery provided by services from NASA\'s '
      + '<a href="https://nasa-gibs.github.io/gibs-api-docs/" target="_blank" rel="noopener">Global Imagery Browse Services (GIBS)</a>, '
      + 'part of NASA\'s Earth Science Data and Information System (ESDIS).',
  },
  {
    key: 'sedac-richness',
    html: 'Amphibian and mammal species richness: CIESIN, Columbia University, and NatureServe (2015), Gridded Species Distribution: '
      + '<a href="https://doi.org/10.7927/H4RR1W66" target="_blank" rel="noopener">Global Amphibian Richness Grids</a> and '
      + '<a href="https://doi.org/10.7927/H4N014G5" target="_blank" rel="noopener">Global Mammal Richness Grids</a>, 2015 Release, '
      + 'NASA SEDAC, from IUCN Red List ranges (April 2013); non-commercial use, share-alike; tiles load from NASA GIBS and are not re-hosted',
  },
  {
    key: 'gibs-gpp-canopy-anthromes',
    html: 'Plant productivity: Running, Mu &amp; Zhao (2021), <a href="https://doi.org/10.5067/MODIS/MOD17A2H.061" target="_blank" rel="noopener">MOD17A2H v061</a>, NASA LP DAAC. '
      + 'Canopy height: Dubayah et al. (2021), <a href="https://doi.org/10.3334/ORNLDAAC/1952" target="_blank" rel="noopener">GEDI L3 Gridded Land Surface Metrics, Version 2</a>, ORNL DAAC. '
      + 'Anthropogenic biomes: Ellis &amp; Ramankutty (2008), <a href="https://doi.org/10.7927/H4H12ZXD" target="_blank" rel="noopener">Anthropogenic Biomes of the World, Version 1</a>, NASA SEDAC. '
      + 'Tiles load from NASA GIBS and are not re-hosted',
  },
  {
    key: 'opera-dist',
    html: 'Vegetation disturbance: Hansen, M. (2024), <a href="https://doi.org/10.5067/SNWG/OPERA_L3_DIST-ANN-HLS_V1.001" target="_blank" rel="noopener">OPERA Land Surface Disturbance Annual from Harmonized Landsat Sentinel-2 product (Version 1)</a>, NASA LP DAAC; '
      + 'tiles load from NASA GIBS and are not re-hosted',
  },
  {
    key: 'malaria-atlas',
    html: 'Malaria: <a href="https://data.malariaatlas.org" target="_blank" rel="noopener">Malaria Atlas Project</a>, '
      + 'Plasmodium falciparum parasite rate in children aged 2–10, 2000–2025, 2026-08 release (5 km); '
      + '<a href="https://malariaatlas.org/open-access-policy/" target="_blank" rel="noopener">CC BY 3.0</a>; '
      + 'maps and point estimates load from MAP\'s server and are not re-hosted',
  },
  {
    key: 'ioos-atn',
    html: 'Animal tracks: <a href="https://atn.ioos.us" target="_blank" rel="noopener">IOOS Animal Telemetry Network</a> — each deployment carries its own citation and license in the info box',
  },
  {
    key: 'otn',
    html: 'Acoustic detections: <a href="https://oceantrack.org" target="_blank" rel="noopener">Ocean Tracking Network</a> (CC BY 4.0; each receiver carries its project citation in the info box)',
  },
  {
    key: 'aphis-hpai',
    html: 'Avian influenza in wild birds: <a href="https://www.aphis.usda.gov/livestock-poultry-disease/avian/avian-influenza/hpai-detections/wild-birds" target="_blank" rel="noopener">USDA APHIS</a> (Public Domain U.S. Government; county boundaries from the U.S. Census Bureau)',
  },
  {
    key: 'movebank',
    html: 'Animal tracks: <a href="https://www.movebank.org" target="_blank" rel="noopener">Movebank</a> curated public studies (CC0 / CC BY only) — each track carries its study citation and license in the info box',
  },
  {
    key: 'xeno-canto',
    html: 'Sound recordings: <a href="https://xeno-canto.org" target="_blank" rel="noopener">xeno-canto</a> (CC0 / CC BY recordings only; each record names its recordist and links to the recording — audio is never rehosted)',
  },
  {
    key: 'neon',
    html: 'Small mammals: <a href="https://data.neonscience.org/data-products/DP1.10072.001" target="_blank" rel="noopener">NSF NEON small mammal box trapping (DP1.10072.001)</a>, provisional and released data, CC BY 4.0. NEON (National Ecological Observatory Network) is funded by the U.S. National Science Foundation.',
  },
  {
    key: 'gfw',
    html: 'Deforestation alerts: <a href="https://www.globalforestwatch.org" target="_blank" rel="noopener">Global Forest Watch</a> integrated alerts (GLAD-L, GLAD-S2, RADD; CC BY 4.0), aggregated by country; country shapes made with Natural Earth',
  },
  {
    key: 'gmw',
    html: 'Mangrove extent by country: <a href="https://doi.org/10.5281/zenodo.21346457" target="_blank" rel="noopener">Global Mangrove Watch: Timeseries of Mangrove Extent v4.1.12</a> (Bunting, Hilarides, Rosenqvist, Oakes et al. 2026, Zenodo), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; country totals shown on Natural Earth map units, colored by change since 1985.',
  },
  {
    key: 'griis',
    html: 'Introduced species by checklist: GRIIS, ISSG via GBIF, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> (three lists CC0). <a href="https://www.gbif.org/publisher/cdef28b1-db4e-4c58-aa71-3c5238c2d0b5" target="_blank" rel="noopener">Global Register of Introduced and Invasive Species</a> checklists published by the Invasive Species Specialist Group; each list\'s own citation and DOI are in its info box. Counts shown on Natural Earth map units.',
  },
  {
    key: 'hansen-loss',
    html: 'Forest loss: Source: Hansen/UMD/Google/USGS/NASA. <a href="https://storage.googleapis.com/earthenginepartners-hansen/GFC-2025-v1.13/download.html" target="_blank" rel="noopener">Global Forest Change 2000–2025 v1.13</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Hansen et al. 2013, <i>Science</i> 342:850–853, <a href="https://doi.org/10.1126/science.1244693" target="_blank" rel="noopener">doi:10.1126/science.1244693</a>. Tiles served by Global Forest Watch; recolored by loss year for display.',
  },
  {
    key: 'loss-drivers',
    html: 'Forest loss drivers: “Tree cover loss by dominant driver”. WRI/Google DeepMind. Accessed from <a href="https://www.globalnaturewatch.org" target="_blank" rel="noopener">Global Nature Watch</a> (tiles served live by Global Forest Watch, v1.13, 2001–2025), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; '
      + 'Sims, M.J., R. Stanimirova, A. Raichuk, M. Neumann, J. Richter, F. Follett, J. MacCarthy, K. Lister, C. Randle, L. Sloat, E. Esipova, J. Jupiter, C. Stanton, D. Morris, C. M. Slay, D. Purves, and N. Harris. 2025. “Global Drivers of Forest Loss at 1 Km Resolution.” <i>Environmental Research Letters</i> 20 (7): 074027. <a href="https://doi.org/10.1088/1748-9326/add606" target="_blank" rel="noopener">doi:10.1088/1748-9326/add606</a>. '
      + 'Drawn as served (GFW\'s colors) and not re-hosted',
  },
  {
    key: 'surface-water',
    html: 'Surface water: Source: EC JRC/Google. <a href="https://global-surface-water.appspot.com/download" target="_blank" rel="noopener">JRC Global Surface Water</a> occurrence 1984–2021, provided free of charge, without restriction of use; Pekel, Cottam, Gorelick &amp; Belward 2016, <i>Nature</i> 540:418–422, <a href="https://doi.org/10.1038/nature20584" target="_blank" rel="noopener">doi:10.1038/nature20584</a>.',
  },
  {
    key: 'human-footprint',
    html: 'Human footprint: <a href="https://doi.org/10.6084/m9.figshare.16571064.v8" target="_blank" rel="noopener">Global annual Human Footprint 2000–2024</a> (figshare v8), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Mu, Li, Wen, Huang et al. 2022, <i>Scientific Data</i> 9:176, <a href="https://doi.org/10.1038/s41597-022-01284-8" target="_blank" rel="noopener">doi:10.1038/s41597-022-01284-8</a>. Five snapshots (2000, 2006, 2012, 2018, 2024), area-averaged from 1 km to ~5 km and binned for display.',
  },
  {
    key: 'bii',
    html: 'Biodiversity intactness: <a href="https://doi.org/10.5519/k33reyb6" target="_blank" rel="noopener">The Biodiversity Intactness Index developed by The Natural History Museum, London, v2.1.1</a> (Open Access, Limited Release), © The Trustees of the Natural History Museum, London, <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noopener">CC BY-NC-SA 4.0</a>; De Palma, Contu, Thomas, Duffin, Nix &amp; Purvis 2024, Natural History Museum, <a href="https://doi.org/10.5519/k33reyb6" target="_blank" rel="noopener">doi:10.5519/k33reyb6</a>. Changed: five snapshots (2000, 2005, 2010, 2015, 2020) resampled from 5 arc-minutes to ~5 km tiles and binned to 1% for display; the tiles and <a href="data/bii.json" target="_blank" rel="noopener">bii.json</a> are published under the same license, not for commercial use.',
  },
  {
    key: 'reptiles',
    html: 'Reptile richness: <a href="https://doi.org/10.5281/zenodo.6499637" target="_blank" rel="noopener">GARD 1.7, updated global distributions for all terrestrial reptiles</a> (Roll &amp; Meiri 2022, Zenodo), <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener">CC0 1.0</a>; Roll, Feldman, Novosolov et al. 2017, <i>Nature Ecology &amp; Evolution</i> 1:1677–1682, <a href="https://doi.org/10.1038/s41559-017-0332-2" target="_blank" rel="noopener">doi:10.1038/s41559-017-0332-2</a>; Caetano, Chapple, Grenyer et al. 2022, <i>PLoS Biology</i> 20(5):e3001544, <a href="https://doi.org/10.1371/journal.pbio.3001544" target="_blank" rel="noopener">doi:10.1371/journal.pbio.3001544</a>. Species whose range overlaps each 0.1° cell, counted from the range maps.',
  },  {
    key: 'mammals',
    html: 'Mammal richness: Marsh, Sica, Burgin, Dorman et al., <a href="https://doi.org/10.5281/zenodo.6644198" target="_blank" rel="noopener">range maps for the Mammal Diversity Database v1.2 taxonomy</a> (Zenodo), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Marsh et al. 2022, <i>Journal of Biogeography</i> 49:979–992, <a href="https://doi.org/10.1111/jbi.14330" target="_blank" rel="noopener">doi:10.1111/jbi.14330</a>. Changed: the 6,360 range polygons counted per 0.1° cell (a species counts where its range overlaps the cell), split into rodents, bats, primates and other.',
  },
  {
    key: 'soil-bacteria',
    html: 'Soil bacterial richness: Bickel 2026, <a href="https://doi.org/10.5281/zenodo.21133869" target="_blank" rel="noopener">Global maps of soil microbial and plant richness</a> (Zenodo), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Bickel, Abdelfattah, Tack, Wicaksono &amp; Berg 2026, <i>ISME Communications</i> 6:ycag266, <a href="https://doi.org/10.1093/ismeco/ycag266" target="_blank" rel="noopener">doi:10.1093/ismeco/ycag266</a>. A model (held-out R² 0.41 from 320 sampled locations) of bacterial 16S sequence variants in 7,500 reads of one soil sample. Changed: the bacteria ensemble mean and SD rounded to whole numbers per 0.1° cell; the mean binned in tens for display.',
  },

  {
    key: 'wetlands',
    html: 'Wetlands: <a href="https://www.hydrosheds.org/products/glwd" target="_blank" rel="noopener">Global Lakes and Wetlands Database (GLWD) v2</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Lehner, Anand, Fluet-Chouinard, Tan et al. 2025, <i>Earth System Science Data</i> 17:2277–2329, <a href="https://doi.org/10.5194/essd-17-2277-2025" target="_blank" rel="noopener">doi:10.5194/essd-17-2277-2025</a>. Dominant wetland type where wetland covers more than half the cell, shown at ~1.2 km.',
  },
  {
    key: 'ifl',
    html: 'Intact forest landscapes: The IFL Mapping Team, <a href="https://intactforests.org/data.ifl.html" target="_blank" rel="noopener">Intact Forest Landscapes 2000–2025</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Potapov, Hansen, Laestadius, Turubanova, Yaroshenko et al. 2017, <i>Science Advances</i> 3:e1600821, <a href="https://doi.org/10.1126/sciadv.1600821" target="_blank" rel="noopener">doi:10.1126/sciadv.1600821</a>. Changed: the five editions\' polygons simplified by 0.001° and drawn as ~610 m tiles, each place colored by the last edition it was intact in.',
  },
  {
    key: 'forty',
    html: 'Forest types: Nature Trace, <a href="https://doi.org/10.25452/figshare.plus.32288616.v1" target="_blank" rel="noopener">Forest Typology 2020 (ForTy) v1</a> (figshare+, read from the <a href="https://source.coop/epoch/forest-typology-2020" target="_blank" rel="noopener">Source Cooperative mirror</a>), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Neumann, Raichuk, Potapov, Lesiv, Overlan et al. 2026, Global forest typology at 10-meter resolution for forest and land-use monitoring, <i>EarthArXiv</i> preprint, <a href="https://doi.org/10.31223/X58R27" target="_blank" rel="noopener">doi:10.31223/X58R27</a>. Changed: the 10 m type probabilities averaged over ~610 m pixels and the most likely type drawn; where other land is most likely the map is clear.',
  },
  {
    key: 'aef-change',
    html: 'Land change 2025: The AlphaEarth Foundations Satellite Embedding dataset is produced by Google and Google DeepMind. <a href="https://developers.google.com/earth-engine/datasets/catalog/GOOGLE_SATELLITE_EMBEDDING_V1_ANNUAL" target="_blank" rel="noopener">Satellite Embedding v1, annual</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Changed: each file\'s 1.28 km overview read for 2017–2025 and scored for how unlike the three years before it 2025 is, against how unlike its own recent years usually are, each year measured against the rest of its file; only cells above a threshold set on intact forest are drawn, in four bands; deserts (the Deserts &amp; Xeric Shrublands biome of <a href="https://ecoregions.appspot.com/" target="_blank" rel="noopener">RESOLVE Ecoregions 2017</a>, CC BY 4.0) and Antarctica are not drawn.',
  },
  {
    key: 'esri-lulc',
    html: 'Land cover 10 m: Impact Observatory, Microsoft and Esri, <a href="https://www.arcgis.com/home/item.html?id=cfcb7609de5f478eb7666240902d4d3d" target="_blank" rel="noopener">Sentinel-2 10m Land Use/Land Cover Time Series</a> 2017–2025; data <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, image service under the <a href="https://www.esri.com/en-us/legal/terms/master-agreement" target="_blank" rel="noopener">Esri Master License Agreement</a>; Karra, Kontgis, Statman-Weil, Mazzariello, Mathis and Brumby 2021, <a href="https://doi.org/10.1109/IGARSS47720.2021.9553499" target="_blank" rel="noopener">Global land use / land cover with Sentinel 2 and deep learning</a>, IGARSS 2021, 4704–4707. Tiles load from Esri as served, in its own colors, and are not re-hosted.',
  },
  {
    key: 'natural-lands',
    html: 'Natural lands: WRI / SBTN <a href="https://github.com/wri/natural-lands-map" target="_blank" rel="noopener">Natural Lands Map v1.1</a> (World Resources Institute Land &amp; Carbon Lab with WWF and Systemiq, for the Science Based Targets Network), <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>; '
      + 'Mazur, E., M. Sims, E. Goldman, M. Schneider, M.D. Pirri, C.R. Beatty, F. Stolle, Stevenson, M. 2025. “SBTN Natural Lands Map v1.1: Technical Documentation”. <i>Science Based Targets for Land Version 1-- Supplementary Material</i>. Science Based Targets Network. <a href="https://sciencebasedtargetsnetwork.org/wp-content/uploads/2025/02/Technical-Guidance-2025-Step3-Land-v1_1-Natural-Lands-Map.pdf" target="_blank" rel="noopener">https://sciencebasedtargetsnetwork.org/wp-content/uploads/2025/02/Technical-Guidance-2025-Step3-Land-v1_1-Natural-Lands-Map.pdf</a>. '
      + 'Tiles load from Global Forest Watch as served (its three colors, each standing for a group of the map\'s classes) and are not re-hosted',
  },
  {
    key: 'tidal-marsh',
    html: 'Tidal marshes: Worthington, Spalding, Landis, Maxwell, Navarro, Smart and Murray, <a href="https://doi.org/10.5281/zenodo.8420753" target="_blank" rel="noopener">Global tidal marshes 2020, v2.6</a> (Zenodo), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Worthington et al. 2024, <i>Global Ecology and Biogeography</i> 33:e13852, <a href="https://doi.org/10.1111/geb.13852" target="_blank" rel="noopener">doi:10.1111/geb.13852</a>. Changed: the 10 m map drawn as the share of each ~150 m cell that is tidal marsh, in whole percent.',
  },
  {
    key: 'seagrass',
    html: 'Seagrass: Peng, Li, Krause, Lyons, Murray, Schill, Roelfsema and Asner, <a href="https://doi.org/10.5281/zenodo.18612240" target="_blank" rel="noopener">Global 10-meter seagrass maps</a> (Zenodo, 2026), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>. Changed: the 10 m maps of 2019–2020 and 2023–2024 drawn as the share of each ~150 m cell that is seagrass, in whole percent.',
  },
  {
    key: 'kelp',
    html: 'Floating kelp: Arafeh-Dalmau, Villaseñor-Derbez, Schoeman, Mora-Soto, Bell et al., <a href="https://doi.org/10.5281/zenodo.14816612" target="_blank" rel="noopener">global floating kelp map</a> (Zenodo), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>; Arafeh-Dalmau et al. 2025, <i>Nature Communications</i> 16:3173, <a href="https://doi.org/10.1038/s41467-025-58054-4" target="_blank" rel="noopener">doi:10.1038/s41467-025-58054-4</a>. US and Mexico canopy from the Santa Barbara Coastal LTER, <a href="https://portal.edirepository.org/nis/mapbrowse?packageid=knb-lter-sbc.74.13" target="_blank" rel="noopener">EDI package knb-lter-sbc.74.13</a> (CC BY 4.0). Changed: the kelp polygons drawn as the share of each ~150 m cell they cover, in whole percent.',
  },
  {
    key: 'obis-grid',
    html: 'Marine records: OBIS (2026) <a href="https://obis.org" target="_blank" rel="noopener">Ocean Biodiversity Information System</a>, Intergovernmental Oceanographic Commission of UNESCO, from the <a href="https://obis.org/data/access/" target="_blank" rel="noopener">OBIS open-data export</a>; records, species and datasets per 1° cell from CC0 1.0 and CC BY 4.0 datasets only, each named with its license in <a href="data/obis_grid_datasets.json" target="_blank" rel="noopener">obis_grid_datasets.json</a>.',
  },
  {
    key: 'protected-areas',
    html: 'Protected areas: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>, available under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License</a>, read from <a href="https://docs.overturemaps.org/guides/base/" target="_blank" rel="noopener">Overture Maps</a> (base theme, land_use, protected). The lookup files (<a href="data/protected_areas.json" target="_blank" rel="noopener">protected_areas.json</a> and its shards) are a derivative database, published under the ODbL. OpenStreetMap\'s coverage is uneven and it is not an official registry.',
  },
  {
    key: 'camera-traps-edna',
    html: 'Camera traps and eDNA: <a href="https://www.gbif.org" target="_blank" rel="noopener">GBIF.org</a> occurrence download (SQL), CC0 1.0 and CC BY 4.0 animal records whose sampling protocol names a camera trap or environmental DNA, counted per 1° cell; the download\'s DOI is in each layer\'s legend and in <a href="data/camera_traps.json" target="_blank" rel="noopener">camera_traps.json</a>, the datasets in <a href="data/camera_traps_datasets.json" target="_blank" rel="noopener">camera_traps_datasets.json</a>. Where the method was used and published, not where animals are.',
  },
  {
    key: 'cmems',
    html: 'Ocean oxygen, pH and zooplankton carbon (model): Generated using E.U. Copernicus Marine Service Information; <a href="https://doi.org/10.48670/moi-00015" target="_blank" rel="noopener">Global Ocean Biogeochemistry Analysis and Forecast</a> (daily 0.25° surface analysis)',
  },
  {
    key: 'cmems-globcolour',
    html: 'Phytoplankton groups: Generated using E.U. Copernicus Marine Service Information; <a href="https://doi.org/10.48670/moi-00279" target="_blank" rel="noopener">Global Ocean Colour (Copernicus-GlobColour)</a> (monthly 4 km satellite estimates of each group\'s chlorophyll a; Xi et al. 2020, 2021)',
  },
  {
    key: 'arbonet',
    html: "Arboviral disease cases: <a href=\"https://data.cdc.gov/NNDSS/NNDSS-Weekly-Data/x9gk-5huc\" target=\"_blank\" rel=\"noopener\">CDC NNDSS Weekly Data</a> (ArboNET-fed), Public Domain U.S. Government; state boundaries from the U.S. Census Bureau. Reference to CDC data does not imply endorsement by CDC, HHS or the U.S. Government.",
  },
  {
    key: 'biotime',
    html: 'Assemblage time series: <a href="https://doi.org/10.5281/zenodo.15222193" target="_blank" rel="noopener">BioTIME 2.0</a> (Zenodo 15222193, CC BY 4.0); Dornelas et al. 2025, <i>Global Ecology and Biogeography</i> 34(5): e70003, <a href="https://doi.org/10.1111/geb.70003" target="_blank" rel="noopener">doi:10.1111/geb.70003</a>. Only studies under open-attribution licenses are shown; each study\'s own citation and license are in its info box. Counts are raw taxa and samples per study-year.',
  },
  {
    key: 'haedat',
    html: 'Harmful algal events: IOC-UNESCO, <a href="https://doi.org/10.25607/k68d5v" target="_blank" rel="noopener">The Harmful Algal Event Database (HAEDAT)</a>, archive version 3.35 (2025-05-23), accessed via <a href="https://obis.org" target="_blank" rel="noopener">OBIS</a>; Provoost and Enevoldsen, CC BY 4.0. Positions are HAEDAT\'s monitoring points and regional centers, not where each event happened.',
  },
  {
    key: 'penguins',
    html: 'Penguin colonies: Antarctic Penguin Biogeography Project database, mapppdr v3.1 (2026-08-21); Che-Castaldo C, Humphries G, Lynch H (2023), <i>Biodiversity Data Journal</i> 11: e101476, <a href="https://doi.org/10.3897/BDJ.11.e101476" target="_blank" rel="noopener">doi:10.3897/BDJ.11.e101476</a>; versioned dataset via SCAR-AntOBIS, <a href="https://doi.org/10.48361/zftxkr" target="_blank" rel="noopener">doi:10.48361/zftxkr</a>. CC BY 4.0.',
  },
  {
    key: 'phenology',
    html: "Phenology: Data were provided by the <a href=\"https://www.usanpn.org/data/observational\" target=\"_blank\" rel=\"noopener\">USA National Phenology Network</a> and the many participants who contribute to its Nature's Notebook program (CC BY 4.0, doi:10.5066/F78S4N1V).",
  },
  {
    key: 'neon-vectors',
    html: "Ticks and mosquitoes: <a href=\"https://data.neonscience.org/data-products/DP1.10093.001\" target=\"_blank\" rel=\"noopener\">NSF NEON ticks sampled using drag cloths (DP1.10093.001)</a> and <a href=\"https://data.neonscience.org/data-products/DP1.10043.001\" target=\"_blank\" rel=\"noopener\">mosquitoes sampled from CO2 traps (DP1.10043.001)</a>, provisional and released data, CC BY 4.0. NEON (National Ecological Observatory Network) is funded by the U.S. National Science Foundation.",
  },
  {
    key: 'cetaceans',
    html: "Whale detections: <a href=\"https://passiveacoustics.fisheries.noaa.gov/pacm/\" target=\"_blank\" rel=\"noopener\">NOAA NEFSC Passive Acoustic Cetacean Map</a> (Public Domain U.S. Government; Courtesy: National Oceanic and Atmospheric Administration; PACM and contributor citations in the info box).",
  },
  {
    key: 'drought',
    html: "Drought: <a href=\"https://droughtmonitor.unl.edu/\" target=\"_blank\" rel=\"noopener\">U.S. Drought Monitor</a>. The U.S. Drought Monitor is jointly produced by the National Drought Mitigation Center at the University of Nebraska-Lincoln, the United States Department of Agriculture, the National Oceanic and Atmospheric Administration and the National Aeronautics and Space Administration. Map courtesy of NDMC.",
  },
  {
    key: 'h5n1',
    html: "H5N1 sampled spread: <a href=\"https://nextstrain.org/avian-flu\" target=\"_blank\" rel=\"noopener\">Nextstrain avian-flu</a> genome-focused H5N1 builds (Moncla lab and the Nextstrain team); sequences and metadata shared by USDA NVSL via NCBI GenBank and SRA (public domain). US only; aggregated counts, no sequences or per-sample data.",
  },
  {
    key: 'fires',
    html: "Active fires (gridded): <a href=\"https://firms.modaps.eosdis.nasa.gov/\" target=\"_blank\" rel=\"noopener\">NASA FIRMS</a> VIIRS 375 m (NOAA-20, NOAA-21, and Suomi-NPP when its file has data), part of NASA's ESDIS/LANCE; full and open sharing, provided \"as is\".",
  },
  {
    key: 'ecoregions',
    html: "Ecoregions and biomes: <a href=\"https://ecoregions.appspot.com/\" target=\"_blank\" rel=\"noopener\">RESOLVE Ecoregions 2017</a> (CC BY 4.0), Dinerstein et al. 2017, <i>BioScience</i> 67(6):534\u2013545, <a href=\"https://doi.org/10.1093/biosci/bix014\" target=\"_blank\" rel=\"noopener\">doi:10.1093/biosci/bix014</a>. Boundaries simplified for display.",
  },
  {
    key: 'marine-realms',
    html: "Marine realms: <a href=\"https://doi.org/10.17608/k6.auckland.5596840\" target=\"_blank\" rel=\"noopener\">GIS shape files of realm maps</a> (Mark Costello, figshare, <a href=\"https://creativecommons.org/licenses/by/4.0/\" target=\"_blank\" rel=\"noopener\">CC BY 4.0</a>); Costello, Tsai, Wong, Cheung, Basher &amp; Chaudhary 2017, <i>Nature Communications</i> 8:1057, <a href=\"https://doi.org/10.1038/s41467-017-01121-2\" target=\"_blank\" rel=\"noopener\">doi:10.1038/s41467-017-01121-2</a>. Changed: land removed (<a href=\"https://www.naturalearthdata.com/\" target=\"_blank\" rel=\"noopener\">Natural Earth</a> 10 m, public domain) and boundaries simplified for display; realm names, groups and species counts from the paper's Fig. 1.",
  },
  {
    key: 'hotspots',
    html: "Biodiversity hotspots: <a href=\"https://doi.org/10.5281/zenodo.3261807\" target=\"_blank\" rel=\"noopener\">Biodiversity Hotspots (version 2016.1)</a>, Conservation International (Hoffman, Koenig, Bunting, Costanza &amp; Williams, Zenodo), <a href=\"https://creativecommons.org/licenses/by-sa/4.0/\" target=\"_blank\" rel=\"noopener\">CC BY-SA 4.0</a>; criteria from Myers et al. 2000, <i>Nature</i> 403:853\u2013858, <a href=\"https://doi.org/10.1038/35002501\" target=\"_blank\" rel=\"noopener\">doi:10.1038/35002501</a>. Changed: boundaries simplified for display and islets under about 6 km\u00b2 not drawn; the derived boundaries are shared under the same CC BY-SA 4.0. An IUCN-led re-evaluation of the hotspots has been under way since October 2025.",
  },
  {
    key: 'freshwater-fish',
    html: "Freshwater fish: <a href=\"https://doi.org/10.5281/zenodo.19511163\" target=\"_blank\" rel=\"noopener\">A global geospatial dataset of freshwater fish species at the drainage-basin scale (updated to December 2024)</a> (Liuyong Ding, Zenodo, <a href=\"https://creativecommons.org/licenses/by/4.0/\" target=\"_blank\" rel=\"noopener\">CC BY 4.0</a>), updating Tedesco et al. 2017, <i>Scientific Data</i> 4:170141, <a href=\"https://doi.org/10.1038/sdata.2017.141\" target=\"_blank\" rel=\"noopener\">doi:10.1038/sdata.2017.141</a>. Changed: boundaries simplified for display; species counts binned and the five largest families per basin taken from the record's species table.",
  },
  {
    key: 'plants-wcvp',
    html: "Native plants: <a href=\"https://sftp.kew.org/pub/data-repositories/WCVP/\" target=\"_blank\" rel=\"noopener\">World Checklist of Vascular Plants (WCVP) 16.0</a> (Royal Botanic Gardens, Kew, <a href=\"https://creativecommons.org/licenses/by/3.0/\" target=\"_blank\" rel=\"noopener\">CC BY 3.0</a>); Govaerts, Nic Lughadha, Black, Turner &amp; Paton 2021, <i>Scientific Data</i> 8:215, <a href=\"https://doi.org/10.1038/s41597-021-00997-6\" target=\"_blank\" rel=\"noopener\">doi:10.1038/s41597-021-00997-6</a>. Boundaries: <a href=\"https://www.tdwg.org/standards/wgsrpd/\" target=\"_blank\" rel=\"noopener\">TDWG World Geographical Scheme for Recording Plant Distributions</a>, Level 3 (Biodiversity Information Standards (TDWG), <a href=\"https://creativecommons.org/licenses/by/4.0/\" target=\"_blank\" rel=\"noopener\">CC BY 4.0</a>). Changed: accepted species counted per Level-3 unit as native, endemic and introduced; native counts binned; boundaries simplified for display.",
  },
  {
    key: 'species',
    html: 'Species maps and "what lives here": <a href="https://www.gbif.org" target="_blank" rel="noopener">GBIF.org</a> occurrence search and maps (CC0 and CC BY records only); the top datasets behind each list and map are named with a DOI link where GBIF has one, and a gbif.org dataset page otherwise. Names: <a href="https://www.inaturalist.org" target="_blank" rel="noopener">iNaturalist</a> and <a href="https://www.gbif.org" target="_blank" rel="noopener">GBIF</a>.',
  },
  {
    key: 'modeled-range',
    html: 'Modeled range: <a href="https://github.com/inaturalist/inatGeoModelTraining" target="_blank" rel="noopener">iNaturalist Geomodel</a>, CC BY 4.0. Shown only for species whose collection passed wildeye\'s monthly check against non-iNaturalist GBIF records, and whose map tiles match the range that was tested.',
  },
  {
    key: 'rivers',
    html: "River temperature and flow: <a href=\"https://waterdata.usgs.gov\" target=\"_blank\" rel=\"noopener\">U.S. Geological Survey</a> Water Data APIs (public domain; provisional data subject to revision). Any use of trade, firm, or product names is for descriptive purposes only and does not imply endorsement by the U.S. Government.",
  },
  {
    key: 'whispers',
    html: 'Wildlife die-offs and disease events: <a href="https://whispers.usgs.gov" target="_blank" rel="noopener">USGS WHISPers</a>, National Wildlife Health Center (Public Domain U.S. Government; county boundaries from the U.S. Census Bureau). Reference to USGS data does not imply endorsement.',
  },
  {
    key: 'usgs-nas',
    html: 'Invasive aquatic species: <a href="https://nas.er.usgs.gov" target="_blank" rel="noopener">USGS Nonindigenous Aquatic Species Database</a> (Public Domain U.S. Government). Reference to USGS data does not imply endorsement.',
  },
  {
    key: 'cdc-nwss',
    html: 'Wastewater virus trend: <a href="https://www.cdc.gov/wastewater" target="_blank" rel="noopener">CDC National Wastewater Surveillance System</a> (Public Domain U.S. Government; county boundaries from the U.S. Census Bureau). Reference to CDC data does not imply endorsement by CDC, HHS or the U.S. Government.',
  },
  {
    key: 'gbif-obis',
    html:
      'Wildlife sightings: <a href="https://www.gbif.org" target="_blank" rel="noopener">GBIF</a> and ' +
      '<a href="https://obis.org" target="_blank" rel="noopener">OBIS</a> occurrence records ' +
      '(CC0 / CC-BY records only, except Happywhale sightings, shown under their datasets\' CC BY-NC 4.0; publisher named per record). GBIF subset registered as derived dataset ' +
      '<a href="https://doi.org/10.15468/dd.vugb55" target="_blank" rel="noopener">doi:10.15468/dd.vugb55</a>',
  },
  {
    key: 'cmems-globcolour-chl',
    html: 'Chlorophyll-a: Generated using E.U. Copernicus Marine Service Information; <a href="https://doi.org/10.48670/moi-00279" target="_blank" rel="noopener">Global Ocean Colour (Copernicus-GlobColour)</a> (daily 4 km gap-free, averaged to 0.25°)',
  },
  {
    key: 'noaa-oisst',
    html: 'Sea surface temperature: <a href="https://www.ncei.noaa.gov/products/optimum-interpolation-sst" target="_blank" rel="noopener">NOAA/NCEI OISST v2.1</a> (Huang et al. 2020)',
  },
  {
    key: 'nexrad-vol2bird',
    html:
      'Bird migration: NOAA NEXRAD Level II (AWS Open Data) processed with ' +
      '<a href="https://github.com/adokter/vol2bird" target="_blank" rel="noopener">vol2bird</a>',
  },
  {
    key: 'reearth-terrain',
    html:
      'Terrain (keyless globe stacks): ' +
      '<a href="https://terrain.reearth.land" target="_blank" rel="noopener">Re:Earth Terrain</a> / ' +
      'Mapterhorn (CC BY 4.0) / EGM2008 (NGA)',
  },
];

/**
 * Register every per-layer data credit into the viewer's credit display.
 * Idempotent: safe to call once at init. Credits are static and always
 * present in the "Data attribution" popover.
 * @param {Cesium.Viewer} viewer — the initialized Cesium viewer
 */
export function registerDataCredits(viewer) {
  const creditDisplay = viewer?.creditDisplay;
  if (!creditDisplay || typeof creditDisplay.addStaticCredit !== 'function') {
    return;
  }
  for (const { html } of DATA_CREDITS) {
    // showOnScreen=false → lives in the expandable "Data attribution" popover,
    // not the on-globe credit line.
    creditDisplay.addStaticCredit(new Cesium.Credit(html, false));
  }
}
