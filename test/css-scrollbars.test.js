"use strict";

/**
 * @file test/css-scrollbars.test.js
 * @description Every scrollbar in the app is in the electric blue of the
 *   buttons and controls (src/client/web/css/style.css, which every page
 *   loads): its thumb a darker shade of `--accent` at rest, and `--accent`
 *   itself on hover or while dragged.
 *
 *   Chromium (Brave, Chrome) and Safari style a scrollbar by the
 *   `::-webkit-scrollbar` pseudo-elements, the only way to give its thumb
 *   a hover and an active state. Chromium ignores them on a box whose
 *   `scrollbar-color` or `scrollbar-width` is set, and `scrollbar-color`
 *   is inherited, so it is set only where they are not understood:
 *   Firefox, where the thumb keeps the darker shade. The track is
 *   transparent, so the thumb is seen against the box it scrolls, and the
 *   darker shade keeps the 3:1 contrast of WCAG 1.4.11 or more against
 *   each of the app's backgrounds. The lightest is a panel with the
 *   densest part of a drifting cloud behind it, seen through the panel's
 *   translucency.
 *
 *   Read from the stylesheets themselves: a jsdom page does not compute
 *   the cascade, so this checks the rules the browser applies, in every
 *   stylesheet the pages load, however a rule is written.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const WEB_DIR = path.join(__dirname, "..", "src", "client", "web");
const CSS_DIR = path.join(WEB_DIR, "css");

/** Every stylesheet in the css folder, by its file name. */
const SHEETS = Object.freeze(
  Object.fromEntries(
    fs
      .readdirSync(CSS_DIR)
      .filter((f) => f.endsWith(".css"))
      .sort()
      .map((f) => [f, fs.readFileSync(path.join(CSS_DIR, f), "utf8")]),
  ),
);

/*- The pseudo-elements, each matched alone: `-track` not `-track-piece`. */
const BAR = /::-webkit-scrollbar(?![\w-])/;
const THUMB = /::-webkit-scrollbar-thumb(?![\w-])/;
const TRACK = /::-webkit-scrollbar-track(?![\w-])/;
const FILL = ["background", "background-color"];

/*-
 *  The app's backgrounds: the page's, the dialogs', the panels' and their
 *  nested surfaces' (the Activity Log rows, the Position Stats cells).
 */
const BACKGROUNDS = ["--bg", "--bg2", "--card", "--bg3"];

/*-
 *  A drifting cloud's own rule (src/client/web/css/9mm-pos-mgr.css): each
 *  cloud is an image that crosses the window behind the panels, at its
 *  own opacity.
 */
const CLOUD = /mm-pos-mgr-cloud-[a-z]+$/;

/**
 * A block's declarations as [property, value] pairs, each value with its
 * spaces collapsed.
 * @param {string} body
 * @returns {string[][]}
 */
function declarationsOf(body) {
  return body
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const at = d.indexOf(":");
      const value = d.slice(at + 1).replace(/\s+/g, " ");
      return [d.slice(0, at).trim(), value.trim()];
    });
}

/**
 * Every block in `css`, comments left out: its head (a selector list or
 * an at-rule's prelude, its spaces collapsed), the heads of the blocks
 * around it, and its declarations when it holds no other block.
 * @param {string} css
 * @returns {{head: string, around: string[], declarations: string[][]}[]}
 */
function blocks(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [];
  const open = [];
  let mark = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "{") {
      if (open.length > 0) open[open.length - 1].leaf = false;
      const head = text.slice(mark, i).replace(/\s+/g, " ").trim();
      const around = open.map((b) => b.head);
      open.push({ head, around, start: i + 1, leaf: true });
      mark = i + 1;
    } else if (text[i] === "}") {
      const b = open.pop();
      const body = b.leaf ? text.slice(b.start, i) : "";
      const declarations = declarationsOf(body);
      out.push({ head: b.head, around: b.around, declarations });
      mark = i + 1;
    } else if (text[i] === ";") mark = i + 1;
  }
  return out;
}

/**
 * Every declaration of one of `properties` in `sheets`, in a rule one of
 * whose selectors matches `selector` when one is given: the sheet, the
 * at-rules around the rule, its selectors, the property and the value.
 * @param {Object<string, string>} sheets  Stylesheets by name.
 * @param {string[]} properties
 * @param {RegExp} [selector]
 * @returns {object[]}
 */
function declared(sheets, properties, selector) {
  const found = [];
  for (const [sheet, css] of Object.entries(sheets))
    for (const b of blocks(css)) {
      const selectors = b.head.split(",").map((s) => s.trim());
      if (selector && !selectors.some((s) => selector.test(s))) continue;
      for (const [property, value] of b.declarations)
        if (properties.includes(property))
          found.push({ sheet, around: b.around, selectors, property, value });
    }
  return found;
}

/** The custom properties style.css sets in its `:root`. */
function rootProperties() {
  const root = blocks(SHEETS["style.css"]).find(
    (b) => b.head === ":root" && b.around.length === 0,
  );
  return new Map(root.declarations.filter(([p]) => p.startsWith("--")));
}

/**
 * A `#rrggbb` color's channels, 0 to 255.
 * @param {string} hex
 * @returns {number[]}
 */
function channels(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  assert.ok(m, `a #rrggbb color: ${hex}`);
  return m.slice(1).map((h) => parseInt(h, 16));
}

/**
 * `color-mix(in srgb, a p, b)`: each channel the part `p` of the way from
 * b to a.
 * @param {number[]} a
 * @param {number[]} b
 * @param {number} p  0 to 1.
 * @returns {number[]}
 */
function mix(a, b, p) {
  return a.map((c, i) => c * p + b[i] * (1 - p));
}

/**
 * A color's relative luminance, from its channels.
 * @param {number[]} rgb
 * @returns {number}
 */
function luminance(rgb) {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The contrast ratio of two colors, from their channels.
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number}
 */
function contrast(a, b) {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/**
 * A top-level panel's color where a drifting cloud is densest behind it,
 * one for each cloud: the cloud taken as solid white, which no pixel of
 * its image outshines, at the cloud's opacity over the page background,
 * and seen through the panel's fill at `--panel-translucency`.
 * @param {Map<string, string>} vars  The root's custom properties.
 * @returns {{name: string, rgb: number[]}[]}
 */
function cloudsBehindPanels(vars) {
  const bg = channels(vars.get("--bg"));
  const seeThrough = parseFloat(vars.get("--panel-translucency")) / 100;
  const fill = declared(SHEETS, FILL, /^\.card$/)
    .map((d) =>
      /^rgb\((\d+) (\d+) (\d+) \/ var\(--panel-opacity\)\)$/.exec(d.value),
    )
    .find(Boolean);
  assert.ok(fill, "the panels' translucent fill");
  const panel = fill.slice(1, 4).map(Number);
  return declared(SHEETS, ["opacity"], CLOUD).map((d) => ({
    name: `${d.selectors.join(", ")} behind a panel`,
    rgb: mix(mix([255, 255, 255], bg, Number(d.value)), panel, seeThrough),
  }));
}

/** A rule of style.css's own, outside any at-rule. */
const own = (selectors, property, value) => ({
  sheet: "style.css",
  around: [],
  selectors,
  property,
  value,
});

describe("a scrollbar's thumb in Chromium and Safari", () => {
  it("is the darker shade at rest and --accent on hover and while dragged, and no other rule fills it", () => {
    assert.equal(
      rootProperties().get("--scrollbar-thumb-active"),
      "var(--accent)",
    );
    assert.deepEqual(declared(SHEETS, FILL, THUMB), [
      own(
        ["::-webkit-scrollbar-thumb"],
        "background",
        "var(--scrollbar-thumb)",
      ),
      own(
        ["::-webkit-scrollbar-thumb:hover", "::-webkit-scrollbar-thumb:active"],
        "background",
        "var(--scrollbar-thumb-active)",
      ),
    ]);
  });

  it("sits on a transparent track, in a scrollbar of a set size, without which the browser draws its own", () => {
    assert.deepEqual(declared(SHEETS, FILL, TRACK), [
      own(["::-webkit-scrollbar-track"], "background", "transparent"),
    ]);
    assert.deepEqual(declared(SHEETS, ["width", "height"], BAR), [
      own(["::-webkit-scrollbar"], "width", "6px"),
      own(["::-webkit-scrollbar"], "height", "6px"),
    ]);
  });
});

describe("a scrollbar in Firefox", () => {
  it("takes the darker shade by scrollbar-color, set only where the pseudo-elements are not understood, and neither standard property is set anywhere else", () => {
    assert.deepEqual(declared(SHEETS, ["scrollbar-color", "scrollbar-width"]), [
      {
        sheet: "style.css",
        around: ["@supports not selector(::-webkit-scrollbar)"],
        selectors: ["*"],
        property: "scrollbar-color",
        value: "var(--scrollbar-thumb) transparent",
      },
    ]);
  });
});

describe("the darker shade", () => {
  it("is --accent mixed toward the page background, darker than --accent, with a contrast of 3:1 or more against each of the app's backgrounds, a panel with a drifting cloud behind it included", () => {
    const vars = rootProperties();
    const m =
      /^color-mix\(in srgb, var\(--accent\) (\d+(?:\.\d+)?)%, var\(--bg\)\)$/.exec(
        vars.get("--scrollbar-thumb"),
      );
    assert.ok(
      m,
      `a mix of --accent toward --bg: ${vars.get("--scrollbar-thumb")}`,
    );
    const accent = channels(vars.get("--accent"));
    const shade = mix(accent, channels(vars.get("--bg")), Number(m[1]) / 100);
    assert.ok(luminance(shade) < luminance(accent), "darker than --accent");
    const clouds = cloudsBehindPanels(vars);
    assert.ok(clouds.length > 0, "the clouds are found");
    const behind = [
      ...BACKGROUNDS.map((name) => ({ name, rgb: channels(vars.get(name)) })),
      ...clouds,
    ];
    for (const { name, rgb } of behind) {
      const ratio = contrast(shade, rgb);
      assert.ok(ratio >= 3, `${name}: ${ratio.toFixed(2)}:1`);
    }
  });

  it("is measured by a contrast ratio of 21:1 for white on black and 1:1 for a color on itself", () => {
    assert.equal(contrast([255, 255, 255], [0, 0, 0]).toFixed(6), "21.000000");
    assert.equal(contrast([0, 229, 255], [0, 229, 255]), 1);
    assert.equal(contrast([0, 0, 0], [255, 255, 255]).toFixed(6), "21.000000");
  });
});

describe("the stylesheet that holds these rules", () => {
  it("is loaded by every page", () => {
    const pages = fs.readdirSync(WEB_DIR).filter((f) => f.endsWith(".html"));
    assert.ok(pages.includes("index.html"), "the dashboard is among them");
    for (const page of pages)
      assert.match(
        fs.readFileSync(path.join(WEB_DIR, page), "utf8"),
        /<link rel="stylesheet" href="\/?css\/style\.css(\?v=\d+)?">/,
        page,
      );
  });
});

describe("the reading of the stylesheets", () => {
  it("finds a rule however it is written: in an at-rule, in a list, after another on its line, and never in a comment", () => {
    const sample = [
      "/* .x::-webkit-scrollbar-thumb{background:red} */",
      "@media (width > 1px) { .a::-webkit-scrollbar-thumb { background: red } }",
      ".b, .c::-webkit-scrollbar-thumb:hover{background-color:blue}",
      ".d{color:red}.e::-webkit-scrollbar-thumb{background:green;border-radius:0}",
    ].join("\n");
    const at = (around, selectors, property, value) => ({
      sheet: "sample.css",
      around,
      selectors,
      property,
      value,
    });
    assert.deepEqual(declared({ "sample.css": sample }, FILL, THUMB), [
      at(
        ["@media (width > 1px)"],
        [".a::-webkit-scrollbar-thumb"],
        "background",
        "red",
      ),
      at(
        [],
        [".b", ".c::-webkit-scrollbar-thumb:hover"],
        "background-color",
        "blue",
      ),
      at([], [".e::-webkit-scrollbar-thumb"], "background", "green"),
    ]);
  });

  it("tells a pseudo-element from a longer one that starts with its name", () => {
    const piece = {
      "sample.css": ".g::-webkit-scrollbar-track-piece{background:red}",
    };
    assert.deepEqual(declared(piece, FILL, TRACK), []);
    assert.equal(
      declared(piece, FILL, /::-webkit-scrollbar-track-piece/).length,
      1,
    );
  });
});
