"use strict";

/**
 * @file test/css-gallery-captions.test.js
 * @description The Screenshot Gallery's captions have no color of their
 *   own, so they take the page's, from the `body` rule in
 *   src/client/web/css/gallery.css. That rule names an identifier. One that
 *   none of the page's stylesheets defines would leave the captions in the
 *   browser's black, which nobody can read on the page's near-black.
 *
 *   Read from the page and its stylesheets themselves: a jsdom page does
 *   not compute the cascade.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const WEB_DIR = path.join(__dirname, "..", "src", "client", "web");
const read = (file) => fs.readFileSync(path.join(WEB_DIR, file), "utf8");

describe("the Screenshot Gallery's captions", () => {
  it("take a text color that one of the page's stylesheets defines", () => {
    const page = read("screenshot-gallery.html");
    assert.ok(page.includes("<figcaption>"), "the page has captions");
    const links = page.matchAll(/rel="stylesheet" href="\/([^"]+)"/g);
    const sheets = [...links].map(([, file]) => read(file));
    assert.ok(sheets.length > 1, "the page names its stylesheets");

    const [, rule] = read("css/gallery.css").split("\nbody {");
    const body = rule.slice(0, rule.indexOf("}"));
    const [, name] = /\scolor: var\((--[\w-]+)\);/.exec(body);
    assert.ok(
      sheets.some((css) => css.includes(`${name}:`)),
      `no stylesheet of the page defines ${name}`,
    );
  });
});
