"use strict";

/**
 * @file test/build-api-doc.test.js
 * @description The API reference is built from the spec, `docs/openapi.json`
 *   (scripts/build-api-doc.js), and `npm run api-doc` serves what was built
 *   (scripts/api-doc.js). That a full build is what builds it, and a watch
 *   does not, is tested in test/build.test.js.
 *
 *   Each test builds into a folder of its own, and serves on a free port.
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { OUT_DIR, buildApiDoc } = require("../scripts/build-api-doc");
const { serveApiDoc } = require("../scripts/api-doc");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const { freePort } = require("./helpers/free-port");

const ROOT = path.join(__dirname, "..");
const SPEC = fs.readFileSync(path.join(ROOT, "docs", "openapi.json"), "utf8");

/** The files built, each with the type it is sent as. */
const FILES = {
  "index.html": "text/html; charset=utf-8",
  "openapi.json": "application/json; charset=utf-8",
  "scalar-standalone.js": "application/javascript; charset=utf-8",
};

describe("building the API reference", () => {
  it("writes the spec, the script that shows it, and a page that loads both", () => {
    const dir = path.join(makeTestTempFolder("api-doc"), "new");
    buildApiDoc(dir);
    assert.deepEqual(fs.readdirSync(dir).sort(), Object.keys(FILES));
    const built = (file) => fs.readFileSync(path.join(dir, file), "utf8");
    assert.equal(built("openapi.json"), SPEC);
    assert.match(built("scalar-standalone.js"), /api-reference/);
    const page = built("index.html");
    assert.match(page, /id="api-reference"\s+data-url="\/openapi\.json"/);
    assert.match(page, /<script src="\/scalar-standalone\.js"><\/script>/);
  });

  it("writes it again over the last one, from the spec as it is now", () => {
    const dir = makeTestTempFolder("api-doc");
    const spec = path.join(dir, "spec.json");
    for (const text of ['{ "openapi": "3.0.3" }', '{ "openapi": "3.1.0" }']) {
      fs.writeFileSync(spec, text);
      buildApiDoc(path.join(dir, "out"), spec);
      assert.equal(
        fs.readFileSync(path.join(dir, "out", "openapi.json"), "utf8"),
        text,
      );
    }
  });

  it("fails on a spec that is not valid JSON, naming it, and leaves the last one", () => {
    const dir = makeTestTempFolder("api-doc");
    buildApiDoc(dir);
    const spec = path.join(makeTestTempFolder("api-doc"), "broken.json");
    fs.writeFileSync(spec, '{ "openapi": ');
    assert.throws(() => buildApiDoc(dir, spec), /broken\.json: .*JSON/);
    assert.equal(fs.readFileSync(path.join(dir, "openapi.json"), "utf8"), SPEC);
  });

  it("goes into tmp/, which neither git nor a release's download holds", () => {
    assert.equal(path.relative(ROOT, OUT_DIR), path.join("tmp", "api-doc"));
  });
});

describe("npm run api-doc", () => {
  let server;
  afterEach(() => new Promise((resolve) => server.close(resolve)));

  it("builds the reference, then sends its files and nothing else", async () => {
    const dir = path.join(makeTestTempFolder("api-doc"), "not-built-yet");
    const port = await freePort();
    server = await serveApiDoc(port, dir);
    assert.equal(server.address().address, "127.0.0.1");
    const get = (url) => fetch(`http://127.0.0.1:${port}${url}`);
    for (const [url, file] of [
      ["/", "index.html"],
      ["/index.html", "index.html"],
      ["/openapi.json?again", "openapi.json"],
      ["/scalar-standalone.js", "scalar-standalone.js"],
    ]) {
      const res = await get(url);
      assert.equal(res.status, 200, url);
      assert.equal(res.headers.get("content-type"), FILES[file], url);
      assert.equal(
        await res.text(),
        fs.readFileSync(path.join(dir, file), "utf8"),
        url,
      );
    }
    assert.equal((await get("/package.json")).status, 404);
  });

  it("sends the reference a full build has written since", async () => {
    const dir = makeTestTempFolder("api-doc");
    const port = await freePort();
    server = await serveApiDoc(port, dir);
    fs.writeFileSync(path.join(dir, "openapi.json"), '{ "built": "again" }');
    const res = await fetch(`http://127.0.0.1:${port}/openapi.json`);
    assert.deepEqual(await res.json(), { built: "again" });
  });
});
