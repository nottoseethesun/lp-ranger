"use strict";

/**
 * @file test/css-white-text.test.js
 * @description White text comes from one identifier, `--white-text`
 *   (src/client/web/css/style.css), whose value is a color's CSS name and
 *   never a code, and no text is given pure white. Three kinds of text wear
 *   it: the dollar amounts that are neither a gain nor a loss (Current
 *   Value and the deposit in both the Current and the Lifetime panel, and
 *   Current Value's percent of the entire pool), a Settings item under the
 *   pointer, and the critical gas warning as it blinks.
 *
 *   The rule for the dollar amounts (9mm-pos-mgr.css) is as strong as the
 *   ones for a gain's green and a loss's red (style.css), so it wins by its
 *   place: the page loads its stylesheet after theirs.
 *
 *   Read from the pages, the stylesheets and the scripts themselves: a
 *   jsdom page does not compute the cascade.
 */

require("global-jsdom/register");

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { indexHtmlDocument } = require("./helpers/index-html");

const WEB_DIR = path.join(__dirname, "..", "src", "client", "web");
const read = (file) => fs.readFileSync(path.join(WEB_DIR, file), "utf8");
const sheet = (name) => read(path.join("css", name));

const CLASS = "9mm-pos-mgr-dollar-figure";

/** The class in a stylesheet, its first character escaped, as CSS needs. */
const SELECTOR = ".kpi-value.\\39 mm-pos-mgr-dollar-figure {";

/** Pure white in any of the ways a color is written, see-through or not. */
const PURE_WHITE =
  /^(?:white|#f{3,4}|#f{6}|#f{8}|rgba?\(\s*(?:255|100%)[\s,]+(?:255|100%)[\s,]+(?:255|100%)\b.*\))$/i;

/**
 * The files of one kind in one folder of the web client.
 * @param {string} dir  The folder, within src/client/web/.
 * @param {string} ext  The extension, with its dot.
 * @returns {string[]}  Their paths within src/client/web/.
 */
function filesOf(dir, ext) {
  const names = fs.readdirSync(path.join(WEB_DIR, dir));
  return names.filter((n) => n.endsWith(ext)).map((n) => path.join(dir, n));
}

/**
 * Every place that gives text pure white: a `color` in a stylesheet or a
 * page's own `style`, an identifier that text could take it from, or a
 * `style.color` a script sets.
 * @returns {string[]}  Each as its file and what it says.
 */
function pureWhiteText() {
  const css = /(?:^|[\s;{"'])(color|--[\w-]+)\s*:\s*([^;}"']+)/g;
  const js = /\.style\.(color)\s*=\s*["'`]([^"'`]*)["'`]/g;
  const found = [];
  for (const [files, declared] of [
    [[...filesOf("css", ".css"), ...filesOf("", ".html")], css],
    [filesOf("js", ".js"), js],
  ])
    for (const file of files) {
      const text = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
      for (const [, name, value] of text.matchAll(declared))
        if (PURE_WHITE.test(value.trim()))
          found.push(`${file} ${name}: ${value.trim()}`);
    }
  return found;
}

describe("white text", () => {
  it("comes from one identifier, whose value is a color's name and not a code", () => {
    const [, value] = sheet("style.css").split("--white-text:");
    assert.match(value.slice(0, value.indexOf(";")), /^[a-z]+$/);
  });

  it("is never pure white, in any stylesheet, page or script", () => {
    assert.deepEqual(pureWhiteText(), []);
  });

  it("is a Settings item's under the pointer, and the critical gas warning's as it blinks", () => {
    const css = sheet("9mm-pos-mgr.css");
    for (const opening of [
      ".\\39 mm-pos-mgr-settings-item:hover {",
      ".\\39 mm-pos-mgr-privacy-group:hover {",
      ".\\39 mm-pos-mgr-privacy-group:hover .\\39 mm-pos-mgr-settings-item {",
      "@keyframes gas-critical-blink {\n  0%,\n  100% {",
    ]) {
      // From the start of its line: a longer selector can end the same way.
      const parts = css.split(`\n${opening}`);
      assert.equal(parts.length, 2, `one rule: ${opening}`);
      const body = parts[1].slice(0, parts[1].indexOf("}"));
      assert.ok(/\bcolor: var\(--white-text\);/.test(body), opening);
    }
  });
});

describe("the white of the dollar amounts that are neither a gain nor a loss", () => {
  it("is Current Value's and the deposit's, in both panels, and the percent's of the pool, and no other figure's", () => {
    const wearers = indexHtmlDocument().getElementsByClassName(CLASS);
    assert.deepEqual(
      [...wearers].map((e) => e.id),
      [
        "kpiValue",
        "curPoolSharePct",
        "curDepositDisplay",
        "ltCurrentValue",
        "lifetimeDepositDisplay",
      ],
    );
    for (const e of wearers) assert.ok(e.classList.contains("kpi-value"), e.id);
  });

  it("is the app's white for text", () => {
    const parts = sheet("9mm-pos-mgr.css").split(SELECTOR);
    assert.equal(parts.length, 2, "one rule for it");
    const body = parts[1].slice(0, parts[1].indexOf("}")).trim();
    assert.equal(body, "color: var(--white-text);");
  });

  it("wins over a gain's green and a loss's red, whose stylesheet loads first", () => {
    const signs = sheet("style.css");
    for (const sign of ["pos", "neg", "neu"])
      assert.ok(signs.includes(`.kpi-value.${sign}{color:`), sign);
    const links = indexHtmlDocument().querySelectorAll('[rel="stylesheet"]');
    const loaded = [...links].map((l) => l.getAttribute("href"));
    const [first, second] = ["css/style.css", "css/9mm-pos-mgr.css"].map((f) =>
      loaded.indexOf(f),
    );
    assert.ok(first >= 0, "the page loads style.css");
    assert.ok(second > first, "9mm-pos-mgr.css comes after it");
  });
});
