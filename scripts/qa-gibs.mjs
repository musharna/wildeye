#!/usr/bin/env node
/**
 * qa-gibs.mjs — real-browser acceptance for the NASA GIBS layers (stage 1, grill 2026-09-22).
 * Run: node scripts/qa-gibs.mjs [--url https://musharna.github.io/wildeye/] [--shots <dir>]
 * One JSON line per check; exits 1 when any fails.
 * The tile-date check is the one that matters: GIBS answers an unserved date with a neighbouring image and
 * HTTP 200, so "tiles loaded" passes on a wrong date — only comparing the URL's date to gibs.json fails.
 */
import puppeteer from "puppeteer";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { bootSettled } from './bootSettled.mjs';
import { decodePng } from '../src/data/pngDecode.js';
import { READ_TRIES, REREAD_MS, shouldReread, judgeReadout, judgeTiles } from './gibsUpstream.mjs';

const argv = process.argv.slice(2);
const arg = (n, f) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : f);
const SITE = arg("--url", "https://musharna.github.io/wildeye/");
const SHOTS = arg("--shots", null);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const IDS = [
  "gibs-landcover",
  "gibs-evi",
  "gibs-lst",
  "gibs-nightlights",
  "gibs-biomass",
  "gibs-amphibians",
  "gibs-mammals",
  "gibs-gpp",
  "gibs-canopy",
  "gibs-anthromes",
  "gibs-disturbance",
];
// Known answers decoded independently (Python + Pillow on the live level-7 tile, 2026-10-02): 81 amphibian
// species at 3°S 60°W; the open Atlantic at 0° 30°W is GIBS's empty tile, opaque black, which must read no data.
const KNOWN = {
  "gibs-amphibians": [
    { lat: -3, lon: -60, status: "value", text: "81", date: "2013" },
    { lat: 0, lon: -30, status: "nodata" },
  ],
  // Wave 2, decoded the same way from the live tiles (2026-10-03). `observed` sets the time bar first: GPP's latest
  // composite changes every 8 days, 2024-06-25 does not.
  "gibs-gpp": [
    { lat: 52, lon: 10, observed: "2024-07-01T00:00:00Z", status: "value", text: "0.0587 kgC/m²", date: "2024-06-25" },
    { lat: 23, lon: 10, observed: "2024-07-01T00:00:00Z", status: "nodata", date: "2024-06-25" },
  ],
  "gibs-canopy": [
    { lat: -5, lon: -65, status: "value", text: "22.8 m", date: "2019-04-18" },
    { lat: 0, lon: -30, status: "nodata" },
  ],
  "gibs-anthromes": [
    { lat: -5, lon: -65, status: "class", text: "Remote forest", date: "2001–2006" },
    { lat: 40, lon: -90, status: "class", text: "Residential rainfed mosaic", date: "2001–2006" },
    { lat: 0, lon: -30, status: "nodata" },
  ],
  // OPERA DIST-ANN, decoded the same way from the live level-12 tiles (2026-10-24), each the centre of a 7x7 block of
  // one class: the Palisades fire (Jan 2025) and Flin Flon (2025 Manitoba fires; value 9, missing from GIBS's
  // colour map). No disturbance is drawn transparent but still reads by its name.
  "gibs-disturbance": [
    { lat: 34.08807, lon: -118.55982, status: "class", text: "Disturbed, ended: half or more of the plant cover lost", date: "2025-01-01" },
    { lat: 54.72631, lon: -101.53067, status: "class", text: "Disturbed, carried over from the year before: under half the plant cover lost", date: "2025-01-01" },
    { lat: 23, lon: 10, status: "class", text: "No disturbance", date: "2025-01-01" },
    { lat: 50.2326, lon: -73.35829, observed: "2023-08-01T00:00:00Z", status: "class", text: "Disturbed, ongoing: half or more of the plant cover lost", date: "2023-01-01" },
  ],
};
const results = [];
const report = (check, ok, detail) => {
  const row = { check, ...detail, ok };
  results.push(row);
  console.log(JSON.stringify(row));
};

const browser = await puppeteer.launch({
  headless: "new",
  args: [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--disable-dev-shm-usage",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--window-size=1400,900",
  ],
  defaultViewport: { width: 1400, height: 900 },
  // SwiftShader can take minutes to paint a frame of fresh tiles; the default 180 s killed screenshots
  protocolTimeout: 600000,
});
const page = await browser.newPage();
const tiles = [];
page.on("response", (r) => {
  if (r.url().startsWith("https://gibs.earthdata.nasa.gov/wmts/"))
    tiles.push({ url: r.url(), status: r.status() });
});
const pageErrors = [];
page.on("pageerror", (e) =>
  pageErrors.push(String(e?.message || e).slice(0, 160)),
);
try {
  await page.goto(SITE, { waitUntil: "domcontentloaded", timeout: 180000 });
  await page.waitForFunction(
    () =>
      window.__godsEyeView?.dataManager && window.__godsEyeView?.observedTime,
    { timeout: 180000 },
  );
  await bootSettled(page);
  const fetched = await page.evaluate(async () => {
    const res = await fetch(`data/gibs.json?t=${Date.now()}`);
    return {
      status: res.status,
      doc: res.ok ? await res.json().catch(() => null) : null,
    };
  });
  const manifest = fetched.doc ?? {};
  report("manifest", !!fetched.doc?.layers, {
    status: fetched.status,
    layers: Object.keys(manifest.layers ?? {}),
  });
  for (const id of IDS) {
    const from = tiles.length;
    const stats = await page.evaluate(async (id) => {
      const dm = window.__godsEyeView.dataManager;
      if (!dm.getAll().some((l) => l.id === id))
        return { error: "not registered" };
      await dm.setEnabled(id, true);
      const deadline = Date.now() + 60000;
      let s;
      while (Date.now() < deadline) {
        s = dm.getAll().find((l) => l.id === id).stats;
        if (s?.lastUpdate || s?.error) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      // getAll() rows carry no module (manager.js:1931-1941); the module lives in dm.layers
      const legend =
        dm.layers.get(id)?.module?.getRowControls?.().legend ?? null;
      return { ...s, legendRows: legend?.length ?? null };
    }, id);
    await new Promise((r) => setTimeout(r, 8000));
    const mine = tiles
      .slice(from)
      .filter((t) => t.url.includes(`/${manifest.layers?.[id]?.gibsId}/`));
    const dates = [
      ...new Set(mine.map((t) => t.url.split("/default/")[1]?.split("/")[0])),
    ];
    const want = stats.time;
    const expectLatest = await page.evaluate(
      (times) => times,
      manifest.layers?.[id]?.times ?? [],
    );
    // a tile is what its last answer was: GIBS answers some 500 and the same tile 200 seconds later, and the
    // layer asks again (src/data/tileRetry.js), so a 500 that was then served is counted, not failed; a few that
    // outlast the retries are NASA's (gibsUpstream.mjs)
    const last = new Map(mine.map((t) => [t.url, t.status]));
    const failedFirst = new Set(mine.filter((t) => t.status !== 200).map((t) => t.url));
    const tileVerdict = judgeTiles(last);
    report(`${id}:tiles`, tileVerdict.ok, {
      n: last.size,
      retriedThenServed: [...failedFirst].filter((u) => last.get(u) === 200).length,
      upstream: tileVerdict.upstream.length,
      bad: tileVerdict.bad.slice(0, 3).map(([url, status]) => ({ url, status })),
    });
    // an undated layer (SEDAC) has no date segment: the tile matrix set follows /default/, and it shows asOf
    const undated = expectLatest.length === 0;
    const urlWant = undated ? manifest.layers?.[id]?.tileMatrixSet : want;
    const shownOk = undated ? want === manifest.layers?.[id]?.asOf : true;
    report(`${id}:date`, dates.length === 1 && dates[0] === urlWant && !!want && shownOk, {
      urlDates: dates,
      shown: want,
      intervals: expectLatest.slice(-1),
      asOf: manifest.layers?.[id]?.asOf ?? null,
    });
    for (const k of KNOWN[id] ?? []) {
      const reads = [];
      for (let n = 0; n < READ_TRIES && (n === 0 || shouldReread(reads.at(-1))); n += 1) {
        // qa-wait-ok: NASA's bad answers come in bursts; spacing the re-reads is the point, no page state marks it over
        if (n) await new Promise((r) => setTimeout(r, REREAD_MS));
        reads.push(await page.evaluate(
          async (id, lat, lon, observed, date) => {
            const g = window.__godsEyeView;
            const mod = g.dataManager.layers.get(id).module;
            if (observed) {
              g.observedTime.set(observed);
              // wait for the layer to resolve the bar's instant to the date it should draw (a timeless one never moves)
              const deadline = Date.now() + 30000;
              while (Date.now() < deadline && mod.getStats().time !== date) await new Promise((r) => setTimeout(r, 200));
            }
            try {
              return await mod.readoutAt(lat, lon);
            } finally {
              if (observed) g.observedTime.set(null);
            }
          },
          id,
          k.lat,
          k.lon,
          k.observed ?? null,
          k.date ?? null,
        ));
      }
      const { ok, upstream } = judgeReadout(k, reads);
      report(`${id}:readout ${k.lat},${k.lon}`, ok, {
        want: k,
        got: reads.at(-1),
        ...(reads.length > 1 && { upstream, earlier: reads.slice(0, -1).map((r) => r?.error ?? r?.status) }),
      });
    }
    report(`${id}:legend`, (stats.legendRows ?? 0) > 0, {
      legendRows: stats.legendRows,
    });
    report(`${id}:no-error`, !stats.error, { error: stats.error ?? null });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${id}.png`) });
    await page.evaluate(
      (id) => window.__godsEyeView.dataManager.setEnabled(id, false),
      id,
    );
  }
  // OPERA: GIBS sometimes serves open-ocean tiles corrupt (probe 2026-10-24).
  // Fresh tiles are decoded in the page the way Cesium decodes them (Resource.js: flipY, no premultiply, no colour
  // conversion) and judged by the live layer's own discard policy; the truth is the exact decode of the same bytes
  // here in Node. A real tile discarded blanks land; a corrupt one kept draws grey stripes over the sea.
  const verdicts = await page.evaluate(async () => {
    const g = window.__godsEyeView;
    await g.dataManager.setEnabled("gibs-disturbance", true);
    const deadline = Date.now() + 30000;
    let layer = null;
    while (Date.now() < deadline && !layer) {
      for (let i = 0; i < g.viewer.imageryLayers.length; i++) {
        const l = g.viewer.imageryLayers.get(i);
        if (String(l.imageryProvider?.url).includes("/OPERA_L3_DIST-ANN-HLS_Color_Index/")) layer = l;
      }
      if (!layer) await new Promise((r) => setTimeout(r, 200));
    }
    if (!layer) return { error: "no OPERA imagery layer" };
    const policy = layer.imageryProvider.tileDiscardPolicy;
    if (!policy) return { error: "OPERA provider has no tileDiscardPolicy" };
    const template = String(layer.imageryProvider.url);
    const tiles = [...Array(10).fill([8, 128, 106]), [9, 173, 151], [9, 173, 151], [12, 1635, 699]];
    const out = [];
    for (const [k, [z, y, x]] of tiles.entries()) {
      // paced at the top, so a failed fetch waits too (an early `continue` skipped a delay at the bottom)
      if (k) await new Promise((r) => setTimeout(r, 500));
      const url = template.replace("{z}", z).replace("{y}", y).replace("{x}", x);
      // GIBS's HTTP 500 carries no CORS header, so the browser reports it as a network error
      const res = await fetch(url, { cache: "no-store" }).catch((e) => ({ ok: false, status: `network: ${e.message}` }));
      if (!res.ok) { out.push({ url, status: res.status }); continue; }
      const blob = await res.blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const bitmap = await createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
      let b64 = "";
      for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      out.push({ url, status: 200, discarded: policy.shouldDiscardImage(bitmap), png: btoa(b64) });
    }
    await g.dataManager.setEnabled("gibs-disturbance", false);
    return { out };
  });
  if (verdicts.error) report("gibs-disturbance:tile-check", false, { error: verdicts.error });
  else {
    const classes = new Set((manifest.layers?.["gibs-disturbance"]?.classes ?? []).map((c) => c.rgb.join(",")));
    const rows = [];
    for (const v of verdicts.out) {
      if (v.status !== 200) { rows.push({ url: v.url.split("/default/")[1], status: v.status }); continue; }
      const { data } = await decodePng(Buffer.from(v.png, "base64"));
      let foreign = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 3] && (data[i + 3] !== 255 || !classes.has(`${data[i]},${data[i + 1]},${data[i + 2]}`))) foreign += 1;
      rows.push({ url: v.url.split("/default/")[1], foreign, discarded: v.discarded, agree: v.discarded === foreign > 0 });
    }
    const judged = rows.filter((r) => r.agree !== undefined);
    // the land tiles are real and must be judged so; corrupt sea tiles come and go with GIBS, so they are counted
    const landKept = judged.filter((r) => !r.url.includes("/8/128/106")).every((r) => !r.discarded && r.foreign === 0);
    report("gibs-disturbance:tile-check", judged.length >= 3 && judged.every((r) => r.agree) && landKept, {
      judged: judged.length,
      corruptSeen: judged.filter((r) => r.foreign > 0).length,
      disagree: judged.filter((r) => !r.agree).slice(0, 3),
      failedFetches: rows.filter((r) => r.status).length,
    });
  }
  // Review focus 5: land cover stretches the bar to 2001; LIVE must still come back.
  const live = await page.evaluate(async () => {
    const g = window.__godsEyeView;
    await g.dataManager.setEnabled("gibs-landcover", true);
    await new Promise((r) => setTimeout(r, 3000));
    const store = g.observedTime;
    const d = store.domain(); // {start, end, stepMs} or null (observedTime.js:121)
    // scrub away first, or the LIVE check passes on a bar that never moved
    store.set("2005-06-01T00:00:00Z");
    const scrubbed = store.get();
    store.set(null);
    await new Promise((r) => setTimeout(r, 1000));
    return {
      domainStart: d ? new Date(d.start).toISOString() : null,
      scrubbed,
      afterLive: store.get(),
    };
  });
  report(
    "live-return-with-landcover",
    live.scrubbed !== null &&
      live.afterLive === null &&
      (live.domainStart ?? "").startsWith("2001"),
    live,
  );
  // Canopy height is a 2019–2023 composite (timeless): alone it declares no extent, so the bar has no domain. A dated
  // canopy layer would declare 2019-04-18 on. Positive control: GPP alone spans 2000 on.
  const extents = await page.evaluate(async () => {
    const g = window.__godsEyeView;
    const domainWith = async (id) => {
      for (const l of g.dataManager.getAll()) if (g.dataManager.isEnabled(l.id)) await g.dataManager.setEnabled(l.id, false);
      await g.dataManager.setEnabled(id, true);
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline && !g.dataManager.layers.get(id).module.getStats().lastUpdate) await new Promise((r) => setTimeout(r, 200));
      const d = g.observedTime.domain();
      await g.dataManager.setEnabled(id, false);
      return d ? new Date(d.start).toISOString() : null;
    };
    return { canopy: await domainWith("gibs-canopy"), gpp: await domainWith("gibs-gpp") };
  });
  report("canopy-ignores-the-bar", extents.canopy === null && (extents.gpp ?? "").startsWith("2000"), extents);
  report("no-page-errors", pageErrors.length === 0, {
    errors: pageErrors.slice(0, 5),
  });
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok).length;
console.log(
  JSON.stringify({ summary: true, checks: results.length, failed }),
);
process.exit(failed ? 1 : 0);
