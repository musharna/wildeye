/**
 * Which legend swatches need an edge to show on the Layers panel (critic 2026-12-08: Esri land cover's "Snow or ice" swatch, a near-white
 * dot under a 0.12 hairline ring, was invisible on the panel). A swatch whose fill has less than MIN_SWATCH_CONTRAST against the panel gets
 * the `is-light` edge (style.css); every other swatch keeps its fill alone with the hairline ring.
 */

/** The floor the critic's follow-up set for a swatch to show on the panel (QA: scripts/qa-legend-swatch-contrast.mjs). */
export const MIN_SWATCH_CONTRAST = 1.5;

/** The panel under a legend: an on row's tint, rgba(29, 58, 79, 0.035) (style.css .data-toggle-row.is-on), over the paper, #ffffff. */
export const LEGEND_PAPER = [247.1, 248.1, 248.8];

/**
 * [r, g, b, a] (0-255, alpha 0-1) of a CSS color: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba() with commas or spaces, or the first such
 * color inside a gradient (hotspots' dashed swatch). Null when none is found.
 */
export function parseCssColor(text) {
  const s = String(text ?? '').trim().toLowerCase();
  const hex = /#([0-9a-f]{3,8})\b/.exec(s);
  const fn = /rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)/.exec(s);
  // a gradient may hold both forms: take whichever comes first
  const useHex = hex && (!fn || hex.index < fn.index);
  if (useHex) {
    const h = hex[1];
    if (![3, 4, 6, 8].includes(h.length)) return null;
    const pairs = h.length <= 4 ? [...h].map((c) => c + c) : h.match(/../g);
    const [r, g, b] = pairs.slice(0, 3).map((p) => parseInt(p, 16));
    return [r, g, b, pairs[3] ? parseInt(pairs[3], 16) / 255 : 1];
  }
  if (fn) {
    const alpha = fn[4] === undefined ? 1 : fn[4].endsWith('%') ? parseFloat(fn[4]) / 100 : parseFloat(fn[4]);
    return [Number(fn[1]), Number(fn[2]), Number(fn[3]), alpha];
  }
  return null;
}

const channel = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** WCAG contrast ratio of a color (its alpha composited over `under`) against `under`. */
export function contrastOver([r, g, b, a], under) {
  const seen = [r, g, b].map((v, i) => v * a + under[i] * (1 - a));
  const [hi, lo] = [luminance(seen), luminance(under)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Whether a legend swatch of this color needs the visible edge: its fill shows at less than MIN_SWATCH_CONTRAST on the panel. A color this
 * cannot read gets the edge too, and is logged: an edge on a dark swatch costs nothing, a light swatch without one is unseen.
 */
export function swatchNeedsEdge(color, under = LEGEND_PAPER) {
  const rgba = parseCssColor(color);
  if (!rgba) {
    console.error('[legend] swatch color not parsed; drawn with an edge', { color });
    return true;
  }
  return contrastOver(rgba, under) < MIN_SWATCH_CONTRAST;
}
