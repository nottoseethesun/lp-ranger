/**
 * @file test/server-file-caching.test.js
 * @description What the server lets a browser keep of the web client's
 *   files: a page never, and any other file for a year. Each build writes
 *   every other file under a name of its own, with the build's stamp in it
 *   (scripts/cache-bust.js), and a page holds those names, so a browser
 *   that kept the page would go on asking for an old build's files. Both
 *   are read off the running server's own answers: for each page by its
 *   file name, for the dashboard at `/` and at a position's address, and
 *   for each other file on the server's disk by the name it has there.
 */

"use strict";

const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/*-
 *  Refused outside the test runner, before the server loads: loading
 *  src/server.js rewrites the backups of bot-config.json and the records,
 *  in the operator's own files unless `node --test` gives this process
 *  files of its own.
 */
if (process.env.NODE_TEST_CONTEXT === undefined)
  throw new Error(
    "Run test/server-file-caching.test.js with node --test: it would write the operator's settings",
  );

/*-
 *  The server's settings check, run as it loads, reads an empty folder
 *  for the operator's copies, named before the server loads, so a file
 *  of the operator's cannot stop this run (test/server.test.js does the
 *  same).
 */
process.env.LP_RANGER_USER_CONFIG_DIR = makeTestTempFolder("file-caching");

const { start, stop } = require("../src/server");
const { stampOf } = require("../src/lib/build-stamp");
const { BUILT, filesIn, sourceFiles } = require("./helpers/built-web-client");
const { freePort } = require("./helpers/free-port");

const isPage = (file) => file.endsWith(".html");
const FILES = filesIn(BUILT);
const PAGES = FILES.filter(isPage);
const OTHER_FILES = FILES.filter((file) => !isPage(file));

let origin;

before(async () => {
  const port = await freePort();
  await start(port);
  origin = `http://127.0.0.1:${port}`;
});
after(() => stop());

/**
 * The server's answer for a path: its status, its body, and what it says
 * of keeping it.
 * @param {string} at  The path, as a url writes it.
 * @returns {Promise<{status: number, body: Buffer, headers: object}>}
 */
async function answerFor(at) {
  const res = await fetch(origin + at);
  const body = Buffer.from(await res.arrayBuffer());
  const header = (name) => res.headers.get(name);
  return {
    status: res.status,
    body,
    headers: {
      type: header("content-type"),
      cacheControl: header("cache-control"),
      pragma: header("pragma"),
      expires: header("expires"),
    },
  };
}

describe("a page is never cached", () => {
  const addresses = [
    "/",
    "/pulsechain/0xABC/0xDEF/12345",
    ...PAGES.map((page) => `/${page}`),
  ];
  for (const address of addresses)
    it(address, async () => {
      const { status, headers } = await answerFor(address);
      assert.equal(status, 200);
      assert.deepEqual(headers, {
        type: "text/html; charset=utf-8",
        cacheControl: "no-cache, no-store, must-revalidate",
        pragma: "no-cache",
        expires: "0",
      });
    });
});

describe("any other file", () => {
  it("has the build's stamp in its name on the server's disk, is sent by that name, and may be kept for a year", async () => {
    assert.ok(OTHER_FILES.length > 0);
    for (const file of OTHER_FILES) {
      assert.notEqual(stampOf(file), null, `${file} carries no stamp`);
      const { status, body, headers } = await answerFor(`/${encodeURI(file)}`);
      assert.equal(status, 200, file);
      assert.ok(body.equals(fs.readFileSync(path.join(BUILT, file))), file);
      assert.equal(
        headers.cacheControl,
        "public, max-age=31536000, immutable",
        file,
      );
    }
  });

  it("is not to be had by its plain name, which every build would share", async () => {
    for (const file of [...sourceFiles(), "js/bundle.js"]) {
      if (isPage(file)) continue;
      const { status } = await answerFor(`/${encodeURI(file)}`);
      assert.equal(status, 404, file);
    }
  });
});
