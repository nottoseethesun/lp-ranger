"use strict";

/**
 * @file test/web-page-files.test.js
 * @description Every file the web client's pages and stylesheets load sits
 *   where they name it, and by exactly that name, in the folder the server
 *   sends (`src/client/web/dist/`, scripts/cache-bust.js): each page's own
 *   links (stylesheets, the favicon, images, scripts, other pages) from
 *   the folder's top, and each stylesheet's url() from its own folder. The
 *   scripts sit in js/, the stylesheets in css/ and the images in images/,
 *   so a link still naming an old place fails here. The gallery's
 *   screenshots are on the published site alone: the Pages build puts them
 *   there, in the same images/, from docs/images/.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { addStamp } = require("../src/lib/build-stamp");
const {
  SOURCE,
  BUILT,
  filesIn,
  sourceFiles,
  builtStamp,
} = require("./helpers/built-web-client");

const STAMP = builtStamp();
const FILES = new Set(filesIn(BUILT));

/** Each gallery screenshot, by the name the built gallery gives it. */
const SCREENSHOTS = new Set(
  filesIn(path.join(__dirname, "..", "docs", "images")).map((file) =>
    addStamp(`images/${file}`, STAMP),
  ),
);

/**
 * The files a page links to, as paths under the folder the server sends:
 * each local href or src naming a file, its leading slash dropped.
 * @param {string} html
 * @returns {string[]}
 */
function pageRefs(html) {
  return [...html.matchAll(/\b(?:href|src)="([^"#]+)"/g)]
    .map((m) => m[1].replace(/^\//, ""))
    .filter((ref) => !/^(https?:|mailto:|data:)/.test(ref))
    .filter((ref) => /\.[a-z0-9]+$/i.test(ref));
}

describe("the web client's pages", () => {
  const pages = fs.readdirSync(SOURCE).filter((f) => f.endsWith(".html"));

  it("are the four pages, alone at the top of the folder", () => {
    assert.deepEqual(pages.sort(), [
      "disclosure.html",
      "help-and-user-manual.html",
      "index.html",
      "screenshot-gallery.html",
    ]);
  });

  for (const page of pages) {
    it(`${page}: every file it loads is where it names it`, () => {
      const refs = pageRefs(fs.readFileSync(path.join(BUILT, page), "utf8"));
      assert.ok(refs.length > 0, `${page} names no file`);
      for (const ref of refs)
        assert.ok(
          FILES.has(ref) ||
            (page === "screenshot-gallery.html" && SCREENSHOTS.has(ref)),
          `${page}: missing ${ref}`,
        );
    });
  }
});

describe("the web client's stylesheets", () => {
  for (const sheet of sourceFiles().filter((f) => f.startsWith("css/"))) {
    it(`${sheet}: every url() it names is where it names it`, () => {
      const css = fs.readFileSync(
        path.join(BUILT, addStamp(sheet, STAMP)),
        "utf8",
      );
      for (const m of css.matchAll(/url\((["']?)([^"')]+)\1\)/g)) {
        const ref = m[2].split("#")[0];
        if (/^(data:|https?:)/.test(ref)) continue;
        assert.ok(
          FILES.has(path.posix.join("css", ref)),
          `${sheet}: missing ${ref}`,
        );
      }
    });
  }
});
