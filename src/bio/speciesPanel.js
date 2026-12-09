/**
 * SPECIES panel (spec: docs/superpowers/specs/2026-09-13-species-search-design.md): name search with
 * suggestions, the chosen species with a map switch, the "What lives here" button, the record-count legend with the top datasets behind the
 * map, and the labelled year and radius chips.
 */
import { SPECIES_MAP_LEGEND, gbifPortalTaxonUrl, yearLabel } from './gbif.js';
import { createDatasetRows } from './datasetList.js';
import { observeEndWithIntersectionObserver, watchMoreBelow } from './moreCue.js';

export const MIN_QUERY_LENGTH = 3;
export const SUGGEST_DEBOUNCE_MS = 300;
// The scroll cue's rule and the end-of-content observer live in moreCue.js, shared with the details card's Top datasets rows.

/**
 * "Common · Scientific (rank)", plus the term iNaturalist matched, which can be another common name ("Hump-back Cicada" for Swamp
 * Cicada). The term shows only when neither shown name contains the typed query and the term is not itself a shown name, so a row
 * whose name already explains the match ("Humpback Whale" for "hump") carries no note.
 */
export function suggestionText(item, query) {
  if (typeof query !== 'string') throw new TypeError(`suggestionText: the typed query is required (got ${typeof query})`);
  const text = `${item.commonName ? `${item.commonName} · ` : ''}${item.scientificName} (${item.rank})`;
  const term = item.matchedTerm;
  if (!term) return text;
  const typed = query.trim().toLowerCase();
  const names = [item.commonName, item.scientificName].filter((name) => typeof name === 'string').map((name) => name.toLowerCase());
  const explained = names.some((name) => name === term.toLowerCase() || (typed !== '' && name.includes(typed)));
  return explained ? text : `${text} — matched "${term}"`;
}

const compactCount = (count) => (count >= 1000 ? `${count / 1000}k` : String(count));

/** A class's label: its upper bound ("≤1k"), or "more than" the previous bound for the open top class (">100k"). */
export function legendLabel(classes, index) {
  const { upTo } = classes[index];
  if (upTo !== null) return `≤${compactCount(upTo)}`;
  if (index === 0) throw new Error('legendLabel: an open class needs a bounded class before it');
  return `>${compactCount(classes[index - 1].upTo)}`;
}

/**
 * The record-count legend from SPECIES_MAP_LEGEND: a caption, then one solid circle per class (aria-hidden) at the class's style width in
 * CSS px, in the colour the globe draws that class (`color`), and its bound as text, so the classes read out as a list labelled by the
 * caption.
 */
export function renderLegendInto(container, doc, legend = SPECIES_MAP_LEGEND, { compact = false } = {}) {
  const caption = doc.createElement('span');
  caption.id = 'species-legend-caption';
  caption.className = 'species-legend-caption';
  caption.textContent = legend.caption;
  const list = doc.createElement('ol');
  list.className = 'species-legend-classes';
  // compact (the folded header): no caption, half-size circles; the list is labelled by its own name
  if (compact) list.setAttribute('aria-label', 'Records per circle');
  else list.setAttribute('aria-labelledby', caption.id);
  legend.classes.forEach((cls, index) => {
    const item = doc.createElement('li');
    item.className = 'species-legend-class';
    const swatch = doc.createElement('span');
    swatch.className = 'species-legend-swatch';
    swatch.setAttribute('aria-hidden', 'true');
    const size = compact ? Math.max(4, Math.round(cls.widthPx / 2)) : cls.widthPx;
    swatch.style.width = `${size}px`;
    swatch.style.height = `${size}px`;
    swatch.style.backgroundColor = cls.color;
    const label = doc.createElement('span');
    label.className = 'species-legend-label';
    label.textContent = legendLabel(legend.classes, index);
    item.appendChild(swatch);
    item.appendChild(label);
    list.appendChild(item);
  });
  if (compact) container.replaceChildren(list);
  else container.replaceChildren(caption, list);
}

export function createSpeciesPanel({
  doc = document, dataManager, speciesLayer, client, whatLivesHere, setTimer = setTimeout, clearTimer = clearTimeout,
  observeEnd = observeEndWithIntersectionObserver,
  // Called when what comes next is on the globe: a chosen species' map is on, or WHAT LIVES HERE waits for a spot. A phone folds the
  // panel there, which covered the top half of the globe, red maple's records and the spot to tap included (critic 2026-12-05).
  onShowGlobe = () => {},
}) {
  const el = (id) => {
    const node = doc.getElementById(id);
    if (!node) throw new Error(`SPECIES panel: #${id} is missing from index.html`);
    return node;
  };
  const input = el('species-search');
  const list = el('species-suggestions');
  const status = el('species-status');
  const chosen = el('species-chosen');
  const chosenName = el('species-chosen-name');
  const chosenNote = el('species-chosen-note');
  const chosenLatin = el('species-chosen-latin');
  const headerLegend = el('species-header-legend');
  const headerName = el('species-header-name');
  const toggle = el('species-toggle');
  const legend = el('species-legend');
  const datasetsBox = el('species-datasets');
  // I-2: the block keeps a polite live region from page load (a failure written there is announced) and its replaceable content beside it.
  const datasetsAnnounce = el('species-datasets-status');
  const datasetsContent = el('species-datasets-content');
  const yearChips = el('species-years');
  const radiusChips = el('species-radius');
  const armButton = el('species-what-lives-here');
  // B1: the scroll cue is a row of its own below the scrolling body, so it never covers content; only its visibility changes.
  const body = el('species-body');
  const more = el('species-more');
  let timer = null;
  let suggestAbort = null;
  let listQuery = null; // M3: the query the suggestion list showing was built for
  let chooseAbort = null;
  let lookingUpKey = null;
  // The "Looking up …" line of the choice in flight, cleared by the next choice (startChoice).
  let pendingLookingUp = null;
  // M1: { taxonKey, canonicalName } while the chosen taxon came from a GBIF match that was not EXACT.
  let shownAs = null;
  // taxonKey → scientific name, from the suggestion chosen, the WHAT LIVES HERE row or a name lookup (shown under a common name)
  const latinOf = new Map();
  // N-d: the status written for that choice ("No exact GBIF match …; shown as GBIF's …"), which goes when the note does.
  let shownAsStatus = null;
  // The top datasets block (R-7u): the taxon and years its content or its search in flight is for, that search's controller, and whether
  // it has finished (shown, or failed into the block).
  let datasetsFor = null;
  let datasetsAbort = null;
  let datasetsSettled = false;
  let datasetsFailed = false;
  renderLegendInto(legend, doc);
  renderLegendInto(headerLegend, doc, SPECIES_MAP_LEGEND, { compact: true });
  // The body's size follows the window and the panel stack; its content's end follows the legend, the datasets and the suggestions.
  watchMoreBelow(body, more, observeEnd);

  const params = () => dataManager.getLayerParams('species') || { taxonKey: null, name: null, years: 'recent', radiusKm: 10 };

  function render() {
    const p = params();
    const on = dataManager.isEnabled('species');
    chosen.hidden = !p.taxonKey;
    chosenName.textContent = p.name || (p.taxonKey ? `GBIF taxon ${p.taxonKey}` : '');
    // M1: the GBIF name a FUZZY (or other non-EXACT) match mapped, shown while that taxon is the chosen one. Only a new choice (chooseTaxon)
    // changes shownAs: the data manager notifies 'params-requested' before it applies new params, so a render can see the previous taxon.
    const note = shownAs && shownAs.taxonKey === p.taxonKey ? `shown as GBIF's ${shownAs.canonicalName}` : '';
    chosenNote.textContent = note;
    chosenNote.hidden = !note;
    // the scientific name under a common one; a match that was not EXACT names GBIF's name in the note instead
    const latin = latinOf.get(p.taxonKey) ?? '';
    chosenLatin.textContent = latin && latin !== p.name && !note ? latin : '';
    chosenLatin.hidden = !chosenLatin.textContent;
    if (shownAsStatus !== null && !note) {
      if (status.textContent === shownAsStatus) status.textContent = '';
      shownAsStatus = null;
    }
    if (p.taxonKey && (!p.name || !latinOf.has(p.taxonKey)) && lookingUpKey !== p.taxonKey) {
      // A share link carries only the key; look the name up once (and the scientific name of a choice that came without one).
      lookingUpKey = p.taxonKey;
      client.speciesName(p.taxonKey).then((found) => {
        if (found.scientificName) latinOf.set(found.key, found.scientificName);
        const current = params();
        if (current.taxonKey === found.key && !current.name) {
          dataManager.setLayerParams('species', { name: found.commonName || found.scientificName }, { origin: 'programmatic' });
        } else if (current.taxonKey === found.key) render();
      }, (error) => {
        console.error('[species] name lookup failed', { taxonKey: p.taxonKey, error });
        status.textContent = `GBIF name lookup failed (${error.message})`;
      });
    }
    toggle.textContent = on ? 'Map on' : 'Map off';
    toggle.setAttribute('aria-checked', String(on));
    const mapped = Boolean(on && p.taxonKey);
    legend.hidden = !mapped; // below the action, outside the chosen-species block
    headerLegend.hidden = !mapped; // shown only while the panel is folded (style.css)
    // the folded pill names what its legend counts (critic 2026-12-07: a phone saw orange dots and five sizes, and no species); the whole
    // name is its title where the pill cuts it
    headerName.textContent = mapped ? chosenName.textContent : '';
    headerName.title = headerName.textContent;
    headerName.hidden = !mapped;
    datasetsBox.hidden = !mapped; // the datasets behind the map show and hide with its legend
    if (mapped) void showDatasets(p);
    else stopDatasets();
    for (const chip of yearChips.querySelectorAll('[data-years]')) chip.setAttribute('aria-pressed', String(chip.dataset.years === p.years));
    for (const chip of radiusChips.querySelectorAll('[data-radius]')) chip.setAttribute('aria-pressed', String(Number(chip.dataset.radius) === p.radiusKm));
    const stats = speciesLayer.getStats();
    if (stats.error) status.textContent = `GBIF ${stats.error} (${stats.tileFailures} tile errors)`;
    armButton.setAttribute('aria-pressed', String(whatLivesHere.armed));
    armButton.textContent = whatLivesHere.armed ? 'Pick a spot on the globe · Cancel' : 'What lives here';
  }

  /**
   * R-7u: the 3 datasets with the most CC0 / CC BY records of the mapped taxon in the chosen years, named with DOI links, then a link to
   * those records on gbif.org. One search per taxon and years: a change aborts the search in flight, and an answer for anything but the
   * current taxon and years is dropped. A failed search shows inside the block with Retry (I1: the shared status line was wiped by later
   * messages and kept a stale failure after a success), under the block's heading and above the gbif.org link, which stay in every state
   * (S5); a failed dataset lookup shows in its row.
   */
  /** The taxon's records on gbif.org for the chosen years. It does not depend on the dataset search, so it shows in every state. */
  function taxonRecordsLink(taxonKey, years) {
    const link = doc.createElement('a');
    link.className = 'species-datasets-link';
    link.href = gbifPortalTaxonUrl({ taxonKey, years });
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = years === 'all' ? 'All CC0/CC BY records on GBIF.org' : `All ${yearLabel(years)} CC0/CC BY records on GBIF.org`;
    return link;
  }

  async function showDatasets({ taxonKey, years }) {
    const key = `${taxonKey}|${years}`;
    if (key === datasetsFor) return;
    datasetsAbort?.abort();
    const controller = new AbortController();
    datasetsAbort = controller;
    datasetsFor = key;
    datasetsSettled = false;
    datasetsFailed = false;
    const loading = doc.createElement('span');
    loading.className = 'species-datasets-loading';
    loading.textContent = 'Looking up the datasets…';
    datasetsAnnounce.textContent = '';
    datasetsContent.replaceChildren(loading, taxonRecordsLink(taxonKey, years));
    const { signal } = controller;
    try {
      const { datasets } = await client.taxonDatasets({ taxonKey, years }, { signal });
      if (signal.aborted) return;
      const found = await Promise.all(datasets.map((d) => client.dataset(d.key, { signal }).then(
        (info) => ({ key: d.key, count: d.count, title: info.title, doi: info.doi, error: undefined }),
        (error) => {
          if (error?.name === 'AbortError') throw error;
          console.error('[species] dataset lookup failed', { key: d.key, taxonKey, years, error });
          return { key: d.key, count: d.count, title: null, doi: null, error: error.message };
        },
      )));
      if (signal.aborted) return;
      datasetsContent.replaceChildren(createDatasetRows(doc, found, { labelledBy: 'species-datasets-heading' }), taxonRecordsLink(taxonKey, years));
      datasetsSettled = true;
    } catch (error) {
      if (error?.name === 'AbortError' || signal.aborted) return;
      console.error('[species] dataset search failed', { taxonKey, years, error });
      // The message goes into the live region that is already in the page, so it is announced; Retry sits in the content.
      datasetsAnnounce.textContent = `GBIF dataset search failed (${error.message})`;
      const failure = doc.createElement('div');
      failure.className = 'species-datasets-error';
      const retry = doc.createElement('button');
      retry.type = 'button';
      retry.className = 'scene-btn species-action species-datasets-retry'; // S1: the panel's cyan action, not a grey button
      retry.textContent = 'Retry';
      // Retry replaces its own button with the loading line, so focus first moves to the block (tabindex -1), not to the page body.
      retry.addEventListener('click', () => { datasetsBox.focus(); datasetsFor = null; render(); });
      failure.appendChild(retry);
      datasetsContent.replaceChildren(failure, taxonRecordsLink(taxonKey, years));
      datasetsSettled = true;
      datasetsFailed = true;
    }
  }

  /** The block is hidden: abort a search still in flight; a finished list is kept, a failed one is searched again when the map returns. */
  function stopDatasets() {
    if (datasetsFor === null) return;
    if (!datasetsSettled) datasetsAbort?.abort();
    if (!datasetsSettled || datasetsFailed) {
      datasetsFor = null;
      datasetsContent.replaceChildren();
      datasetsAnnounce.textContent = '';
    }
  }

  function clearSuggestions() {
    list.replaceChildren();
    list.hidden = true;
    listQuery = null;
    delete list.dataset.query;
  }

  /** Ends the name search (M3, R12-M1): a pending debounce or a request still out would otherwise reopen the list. */
  function endSearch() {
    clearTimer(timer);
    timer = null;
    suggestAbort?.abort();
  }

  function showSuggestions(result, query) {
    list.replaceChildren();
    status.textContent = result.notice || '';
    for (const item of result.items) {
      const li = doc.createElement('li');
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'species-suggestion';
      button.textContent = suggestionText(item, query);
      button.addEventListener('click', () => { void choose(item); });
      li.appendChild(button);
      list.appendChild(li);
    }
    list.hidden = result.items.length === 0;
    listQuery = query;
    // Which query this list answers, for anything that must act on the list of the query it typed (qa-species): a keystroke that stalls
    // past the debounce renders a list for the partial query first.
    list.dataset.query = query;
    if (result.items.length === 0 && result.source !== 'none') status.textContent = `No names match "${query}".`;
  }

  async function requestSuggestions() {
    const query = input.value.trim();
    suggestAbort?.abort();
    if (query.length < MIN_QUERY_LENGTH) {
      clearSuggestions();
      return;
    }
    suggestAbort = new AbortController();
    try {
      // Worded for the query that was sent: the box may have changed while it was out.
      showSuggestions(await client.suggest(query, { signal: suggestAbort.signal }), query);
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.error('[species] name search failed', { query, error });
      clearSuggestions();
      status.textContent = `Name search failed: ${error.message}`;
    }
  }

  /**
   * R13-M4: a new choice of taxon, from any entry point, aborts the one still pending (its match or name lookup), so an older choice that
   * answers late cannot overwrite the newer one. Returns the new choice's signal.
   */
  function startChoice() {
    // A review m-5: the pending choice's "Looking up …" line goes now, not when that choice resumes (a client that ignored the abort would
    // leave it up until its late answer). A line something else wrote since is kept.
    if (pendingLookingUp !== null && status.textContent === pendingLookingUp) status.textContent = '';
    pendingLookingUp = null;
    chooseAbort?.abort();
    chooseAbort = new AbortController();
    return chooseAbort.signal;
  }

  /** Put a GBIF taxon on the map. `shownAsName` is the GBIF name a match that was not EXACT found (M1); any other choice clears it. */
  async function mapTaxon({ taxonKey, name, scientificName = null, shownAsName = null }) {
    shownAs = shownAsName ? { taxonKey, canonicalName: shownAsName } : null;
    if (scientificName) latinOf.set(taxonKey, scientificName);
    if (!dataManager.setLayerParams('species', { taxonKey, name }, { origin: 'user' })) {
      throw new Error(`species layer rejected taxon ${taxonKey}`);
    }
    if (!dataManager.isEnabled('species')) await dataManager.setEnabled('species', true, { origin: 'user' });
    render();
    onShowGlobe('mapped');
    return true;
  }

  /** A GBIF taxon chosen by key ("what lives here" rows): a new choice, mapped at once. */
  async function chooseTaxon({ taxonKey, name, scientificName = null }) {
    startChoice();
    return mapTaxon({ taxonKey, name, scientificName });
  }

  /**
   * Fix round 1, item 6: the accepted name of a synonym the match did not name. The key is known, so a failed lookup does not stop the map: the
   * name shown says the lookup failed ("accepted taxon 5220086 — name lookup failed: HTTP 503"), and the failure is logged. An abort is rethrown.
   */
  async function acceptedName(taxonKey, item, signal) {
    try {
      return (await client.speciesName(taxonKey, { signal })).scientificName;
    } catch (error) {
      if (error?.name === 'AbortError' || signal.aborted) throw error;
      console.error('[species] accepted-name lookup failed; mapped by key', { taxonKey, item, error });
      return `accepted taxon ${taxonKey} — name lookup failed: ${error.message}`;
    }
  }

  async function choose(item) {
    const signal = startChoice();
    endSearch(); // M3: a choice ends the name search
    clearSuggestions();
    const lookingUp = `Looking up ${item.scientificName} in GBIF…`;
    status.textContent = lookingUp;
    pendingLookingUp = lookingUp;
    // A newer choice took over: this one maps nothing more, and its "Looking up" line goes unless something has replaced it.
    const superseded = () => {
      if (status.textContent === lookingUp) status.textContent = '';
      return false;
    };
    try {
      let taxonKey = item.gbifKey;
      let shownAsName = null;
      if (taxonKey === null || taxonKey === undefined) {
        const match = await client.match(item.scientificName, { signal });
        if (signal.aborted) return superseded();
        if (match.key === null) {
          status.textContent = `${item.scientificName} is not in GBIF.`;
          return false;
        }
        taxonKey = match.key;
        // M1: GBIF matched another spelling or a higher rank ("Danaus plexippa" is mapped as Danaus plexippus), so say which name is shown.
        // R13-M3: a synonym the match did not name is named by looking its accepted key up, here, where the name is shown; an EXACT match
        // shows no name, so it sends no lookup and cannot fail on one.
        if (match.matchType !== 'EXACT') {
          shownAsName = match.canonicalName ?? await acceptedName(taxonKey, item, signal);
          if (signal.aborted) return superseded();
        }
      }
      await mapTaxon({ taxonKey, name: item.commonName || item.scientificName, scientificName: shownAsName ?? item.scientificName, shownAsName });
      if (signal.aborted) return superseded();
      input.value = '';
      status.textContent = shownAsName ? `No exact GBIF match for ${item.scientificName}; shown as GBIF's ${shownAsName}.` : '';
      shownAsStatus = shownAsName ? status.textContent : null;
      return true;
    } catch (error) {
      if (error?.name === 'AbortError' || signal.aborted) return superseded();
      console.error('[species] could not choose species', { item, error });
      status.textContent = `GBIF lookup failed (${error.message})`;
      return false;
    }
  }

  input.addEventListener('input', () => {
    clearTimer(timer);
    timer = setTimer(() => { void requestSuggestions(); }, SUGGEST_DEBOUNCE_MS);
  });
  /**
   * M2, R12-M1, R12-M2, R13-M5: Escape in the combobox (the box and its suggestion list, as in the WAI-ARIA combobox pattern) does one thing at a
   * time and says so (preventDefault), so the card and WHAT LIVES HERE leave that key alone. It hides a visible list, keeps the text and puts
   * focus in the box (it may have been on a suggestion); with no list it clears the text in the box; either way it ends the name search. With
   * neither, the key is theirs: the next Escape closes the card and disarms.
   */
  function comboboxEscape(event) {
    if (event.key !== 'Escape' || (list.hidden && input.value === '')) return;
    endSearch();
    if (!list.hidden) {
      input.focus();
      clearSuggestions();
    } else {
      input.value = '';
    }
    event.preventDefault();
  }
  input.addEventListener('keydown', (event) => {
    // M3: Enter picks the first row only of a list showing for what the box holds now, not of one built for an earlier query.
    if (event.key === 'Enter' && !list.hidden && listQuery === input.value.trim()) list.querySelector('button')?.click();
    comboboxEscape(event);
  });
  // Keys from a focused suggestion: only Escape is the combobox's; Enter and Space stay the button's own.
  list.addEventListener('keydown', comboboxEscape);
  toggle.addEventListener('click', () => {
    void dataManager.setEnabled('species', !dataManager.isEnabled('species'), { origin: 'user' }).then(render);
  });
  yearChips.addEventListener('click', (event) => {
    const chip = event.target?.closest?.('[data-years]');
    if (!chip) return;
    dataManager.setLayerParams('species', { years: chip.dataset.years }, { origin: 'user' });
    render();
  });
  radiusChips.addEventListener('click', (event) => {
    const chip = event.target?.closest?.('[data-radius]');
    if (!chip) return;
    dataManager.setLayerParams('species', { radiusKm: Number(chip.dataset.radius) }, { origin: 'user' });
    render();
  });
  armButton.addEventListener('click', () => {
    if (whatLivesHere.armed) whatLivesHere.disarm();
    else {
      whatLivesHere.arm();
      onShowGlobe('armed');
    }
    render();
  });
  dataManager.subscribe((change) => { if (change?.layerId === 'species') render(); });
  speciesLayer.onStatus(render);
  render();

  return { choose, chooseTaxon, render };
}
