"use strict";

/**
 * @file test/dust-unit-price-file-failure.test.js
 * @description A dust-threshold.json that cannot be read is told by its
 *   real cause.
 *
 *   The dust unit's price is read from the tokens dust-threshold.json
 *   lists (`fetchDustUnitPriceUsd`, src/bot/price-fetcher.js). LP Ranger
 *   ships that file, so one that is missing or is not valid JSON is a
 *   file failure, told as every one is (src/lib/file-problem.js): the
 *   words say what is wrong with the file, from the error the loader
 *   met, and what to do about that. The price then has no source and is
 *   0, and no price service is asked.
 *
 *   The cases damage a copy of the shipped folder, which the loader
 *   reads in place of the tracked one.
 */

const fs = require("node:fs");
const path = require("node:path");
const { useShippedDefaultsCopy } = require("./helpers/shipped-defaults-copy");

const _FILE = path.join(useShippedDefaultsCopy(), "dust-threshold.json");

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const { handleFileProblemsWith } = require("../src/lib/file-problem");
const { _resetMemoForTests } = require("../src/lib/load-merged-defaults");
const {
  fetchDustUnitPriceUsd,
  _resetDustUnitPriceCache,
} = require("../src/bot/price-fetcher");

const _SHIPPED_TEXT = fs.readFileSync(_FILE, "utf8");

let _originalFetch;
let _asked;
let _told;

beforeEach(() => {
  /*-
   *  TEST-ONLY global swap: the price sources ask their services through
   *  the global `fetch` and offer no seam for another. Here it only
   *  counts the requests, of which there must be none. The original is
   *  captured here and restored pristine in `afterEach`.
   */
  _originalFetch = globalThis.fetch;
  _asked = 0;
  globalThis.fetch = async () => {
    _asked += 1;
    return { ok: false, status: 500, json: async () => ({}) };
  };
  _told = [];
  handleFileProblemsWith((words) => _told.push(words));
  _resetDustUnitPriceCache();
  _resetMemoForTests();
});

afterEach(() => {
  globalThis.fetch = _originalFetch;
  handleFileProblemsWith(null);
  fs.writeFileSync(_FILE, _SHIPPED_TEXT);
  _resetDustUnitPriceCache();
  _resetMemoForTests();
});

describe("a dust-threshold.json that cannot be read", () => {
  it("is told as JSON that is not valid, and the dust unit has no price", async () => {
    fs.writeFileSync(_FILE, "{ not valid json");
    assert.strictEqual(await fetchDustUnitPriceUsd(), 0);
    assert.strictEqual(_asked, 0, "no price service is asked");
    assert.strictEqual(_told.length, 1);
    assert.match(
      _told[0],
      /^LP Ranger could not read .*dust-threshold\.json: it is not valid JSON \(.+\)\.\n\nCorrect the file, or restore it from a backup\./,
    );
  });

  it("is told as not there when it is missing, since LP Ranger ships it", async () => {
    fs.unlinkSync(_FILE);
    assert.strictEqual(await fetchDustUnitPriceUsd(), 0);
    assert.strictEqual(_asked, 0, "no price service is asked");
    assert.strictEqual(_told.length, 1);
    assert.match(
      _told[0],
      /^LP Ranger could not read .*dust-threshold\.json: it is not there\.\n\nRestore the file\.$/,
    );
  });
});
