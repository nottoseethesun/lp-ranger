/**
 * @file test/helpers/built-web-client.js
 * @description The web client as the build wrote it
 *   (scripts/cache-bust.js), for tests of what a browser is sent. It is
 *   there to read because the gate builds before it runs any test
 *   (scripts/check.js), and `npm test` does the same.
 */

"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { stampOf } = require("../../src/lib/build-stamp");

/** The web client's sources, each file by its plain name. */
const SOURCE = path.join(__dirname, "..", "..", "src", "client", "web");

/** What the build writes from them, and the server sends. */
const BUILT = path.join(SOURCE, "dist");

/**
 * Every file under a folder, as its path there, written as a url's.
 * @param {string} folder
 * @returns {string[]}
 */
function filesIn(folder) {
  return fs
    .readdirSync(folder, { recursive: true })
    .filter((file) => fs.statSync(path.join(folder, file)).isFile())
    .map((file) => file.split(path.sep).join("/"));
}

/**
 * Every source file a browser may ask for, by its plain name. The scripts'
 * sources in js/ are left out: the build bundles them, and no page asks
 * for one.
 * @returns {string[]}
 */
function sourceFiles() {
  return filesIn(SOURCE).filter((file) => !/^(?:js|dist)\//.test(file));
}

/**
 * The latest build's stamp, read off the script its dashboard page loads.
 * The folder holds the files of the build before it as well.
 * @returns {number}
 */
function builtStamp() {
  const page = fs.readFileSync(path.join(BUILT, "index.html"), "utf8");
  const [, script] = /<script src="([^"]+)"/.exec(page);
  const stamp = stampOf(script);
  assert.notEqual(stamp, null, `the dashboard loads ${script}, unstamped`);
  return stamp;
}

module.exports = { SOURCE, BUILT, filesIn, sourceFiles, builtStamp };
