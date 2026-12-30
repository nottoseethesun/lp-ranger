"use strict";

/**
 * @file test/helpers/css-rules.js
 * @description For the tests that read a rule out of one of the web
 *   client's stylesheets: the stylesheet's text made plain (`plainCss`),
 *   what a pair of braces holds (`inside`), a rule's declarations by its
 *   whole selector (`ruleOf`), the value of one of them (`valueOf`) and
 *   its pixels (`px`).
 *
 *   A jsdom page computes neither the cascade nor the width of a
 *   container, so a test of what the stylesheet lays out reads the text.
 */

const fs = require("fs");
const path = require("path");

const CSS_DIR = path.join(__dirname, "..", "..", "src", "client", "web", "css");

/**
 * A stylesheet of the web client with its comments gone, a space each
 * side of every opening brace and each run of spaces and line ends as one
 * space. A selector then reads the same however its stylesheet wraps and
 * spaces it: `.row.c2,` over `.row.c3{` reads `.row.c2, .row.c3 {`.
 * @param {string} name  The file's name in src/client/web/css/.
 * @returns {string}
 */
function plainCss(name) {
  return fs
    .readFileSync(path.join(CSS_DIR, name), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\{/g, " { ")
    .replace(/\s+/g, " ");
}

/**
 * What is inside a pair of braces.
 * @param {string} css
 * @param {number} from  Where the text after the opening brace starts.
 * @returns {string}
 */
function inside(css, from) {
  let depth = 1;
  let at = from;
  for (; depth > 0 && at < css.length; at++) {
    if (css[at] === "{") depth++;
    else if (css[at] === "}") depth--;
  }
  return css.slice(from, at - 1);
}

/**
 * The declarations of the rule in `css` whose whole selector is
 * `selector`: one that starts the text or follows a brace, and is not the
 * end of a longer selector.
 * @param {string} css
 * @param {string} selector
 * @returns {string|null}  Null when there is no such rule.
 */
function ruleOf(css, selector) {
  const head = `${selector} {`;
  let at = css.indexOf(head);
  while (at !== -1) {
    if (/(^|[{}])\s*$/.test(css.slice(0, at)))
      return inside(css, at + head.length);
    at = css.indexOf(head, at + 1);
  }
  return null;
}

/**
 * What a rule gives a property.
 * @param {string} css
 * @param {string} selector  The rule's whole selector.
 * @param {string} property
 * @returns {string|null}  Null when there is no such rule, or it does not
 *   set the property.
 */
function valueOf(css, selector, property) {
  const rule = ruleOf(css, selector);
  if (rule === null) return null;
  for (const declaration of rule.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon !== -1 && declaration.slice(0, colon).trim() === property)
      return declaration.slice(colon + 1).trim();
  }
  return null;
}

/**
 * The pixels a rule gives a property.
 * @param {string} css
 * @param {string} selector  The rule's whole selector.
 * @param {string} property
 * @returns {number|null}  Null when there is no such rule, or it gives
 *   the property no whole number of pixels.
 */
function px(css, selector, property) {
  const value = valueOf(css, selector, property);
  const pixels = value === null ? null : /^(-?\d+)px$/.exec(value);
  return pixels === null ? null : Number(pixels[1]);
}

module.exports = { plainCss, inside, ruleOf, valueOf, px };
