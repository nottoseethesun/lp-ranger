/**
 * @file scripts/inline-svgs.js
 * @description Build-time SVG inliner for the web client's pages.
 *
 * A page's source holds an empty element with `data-svg="icons/…"
 * data-w=".." data-h=".."` attributes where an icon goes. `inlineSvgs`
 * replaces each with the actual `<svg>` element from disk, sized per the
 * `data-w` / `data-h` values. `scripts/cache-bust.js` runs every page
 * through it as it writes the page into `src/client/web/dist/`, which the
 * server sends. See docs/engineering.md § "SVG Assets" for the full
 * policy.
 */

"use strict";

const fs = require("fs");
const path = require("path");

/*- Pre-compiled regex table for the fixed set of placeholder attrs
 *  this script touches.  Static literals per attribute so the
 *  security-lint no-runtime-RegExp-construction rule stays green,
 *  and adding a new attr surfaces here as a table entry rather
 *  than a string-concat lurking inside a call site. */
const _ATTR_MATCHERS = {
  "data-svg": /\bdata-svg="([^"]+)"/,
  "data-w": /\bdata-w="([^"]+)"/,
  "data-h": /\bdata-h="([^"]+)"/,
};
const _ATTR_STRIPPERS = {
  "data-svg": /\s+data-svg="[^"]*"/g,
  "data-w": /\s+data-w="[^"]*"/g,
  "data-h": /\s+data-h="[^"]*"/g,
};

/*- Extract a specific attribute's value from a raw HTML attrs blob.
 *  Returns null when the attribute isn't present.  Assumes double-
 *  quoted values (matches how index.html is authored). */
function _attr(attrs, name) {
  const m = attrs.match(_ATTR_MATCHERS[name]);
  return m ? m[1] : null;
}

/*- Remove a set of attribute assignments (with leading whitespace)
 *  from an attrs blob.  Leaves the surrounding attrs intact. */
function _stripAttrs(attrs, names) {
  let out = attrs;
  for (const n of names) out = out.replace(_ATTR_STRIPPERS[n], "");
  return out;
}

/*- Load an icon file's contents.  Fails loudly (throws) when the
 *  referenced file is missing — better to break the build than to
 *  silently ship a page with a broken icon reference. */
function _readIcon(rel, webRoot) {
  const abs = path.join(webRoot, rel);
  if (!fs.existsSync(abs)) {
    throw new Error("inline-svgs: referenced icon file not found: " + rel);
  }
  return fs.readFileSync(abs, "utf8").trim();
}

/*- Inject or replace width= / height= on the root <svg> tag.
 *  The source icons don't carry width/height (only viewBox), so this
 *  is normally a straight injection right after `<svg`. */
function _sizeSvg(svgText, w, h) {
  if (!w && !h) return svgText;
  const attrs = [];
  if (w) attrs.push('width="' + w + '"');
  if (h) attrs.push('height="' + h + '"');
  const injected = attrs.join(" ");
  return svgText.replace(/^<svg\b/, "<svg " + injected);
}

/*- Match any element (span / div / button, self-closing pair) that
 *  carries a data-svg="…" attribute.  The tag name is captured and
 *  back-referenced so we only match balanced open/close pairs, and
 *  the placeholder MUST be empty (no inner text) — we're replacing
 *  the whole inner content with the inlined SVG. */
const _PLACEHOLDER_RE = /<([a-zA-Z]+)([^>]*\bdata-svg="[^"]+"[^>]*)><\/\1>/g;

/**
 * A page with each icon's placeholder filled in.
 * @param {string} html     The page's source.
 * @param {string} webRoot  The folder the icons' paths start from.
 * @returns {string}
 * @throws {Error} When an icon the page names is not there.
 */
function inlineSvgs(html, webRoot) {
  return html.replace(_PLACEHOLDER_RE, (whole, tag, attrs) => {
    const url = _attr(attrs, "data-svg");
    if (!url) return whole;
    const w = _attr(attrs, "data-w");
    const h = _attr(attrs, "data-h");
    const svgText = _sizeSvg(_readIcon(url, webRoot), w, h);
    const cleaned = _stripAttrs(attrs, ["data-svg", "data-w", "data-h"]);
    return "<" + tag + cleaned + ">" + svgText + "</" + tag + ">";
  });
}

module.exports = { inlineSvgs };
