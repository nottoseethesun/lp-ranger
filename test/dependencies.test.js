/**
 * @file test/dependencies.test.js
 * @description
 * How LP Ranger installs its dependencies under npm 12, the npm it is
 * built with (docs/engineering.md § "npm 12"). crypto-price-fetchers, the
 * owner's package of the code his projects share, comes from npm by a
 * range of its versions, as every other dependency does: npm 12 refuses
 * a dependency from git or from a url. And the install runs only the
 * install scripts `allowScripts` allows (docs/engineering.md § "Lifecycle
 * Script Controls").
 */

"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));
const pkg = readJson("package.json");

test("crypto-price-fetchers — a dependency of the app, from npm by a range of its versions from 2.2.0", () => {
  assert.equal(
    Object.hasOwn(pkg.devDependencies, "crypto-price-fetchers"),
    false,
  );
  const range = /^\^2\.(\d+)\.\d+$/.exec(
    pkg.dependencies["crypto-price-fetchers"],
  );
  assert.ok(range !== null && Number(range[1]) >= 2, "a range from 2.2.0");
});

test("every dependency — from the npm registry, by a range of versions, none from git or a url, which npm 12 refuses to install", () => {
  for (const group of ["dependencies", "devDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[group])) {
      assert.doesNotMatch(
        spec,
        /^(github:|gitlab:|bitbucket:|git\+|git:|git@|https?:|file:)|^[\w.-]+\/[\w.-]+/,
        `${group} → ${name} is ${spec}`,
      );
    }
  }
  /*- The lockfile names where each installed package was fetched from,
   *  the packages an override puts in included. */
  const lock = readJson("package-lock.json");
  for (const [where, entry] of Object.entries(lock.packages)) {
    if (where === "" || entry.resolved === undefined) continue;
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, where);
  }
});

test("allowScripts — esbuild's install script runs, and vue-demi's, which copies vue-demi's files over themselves, is refused", () => {
  assert.deepEqual(pkg.allowScripts, { esbuild: true, "vue-demi": false });
});
