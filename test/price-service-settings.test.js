"use strict";

/**
 * @file test/price-service-settings.test.js
 * @description The numbers price-services.json holds for the price
 *   services, read when a request needs one and held to its range
 *   (src/lib/price-service-settings.js).
 *
 *   The pace LP Ranger keeps to with a service, how long it backs off
 *   from one that refuses, and how far from a past moment a price may be
 *   are settings in that file, each with a range in setting-bounds.json.
 *   These cases hold the reader to that: an operator's copy of the file
 *   outranks the shipped one, and a value outside its range is refused
 *   by name, here as at startup. That each module which uses a figure
 *   takes it from the reader, and has none written in its own code, is
 *   test/price-service-figures-moved.test.js's to show.
 *
 *   The operator's copy these cases write goes to a temp folder of this
 *   test's own, named to the loader before it loads
 *   (`LP_RANGER_USER_CONFIG_DIR`), and each case loads the reader afresh,
 *   since the file is read once for the life of a process.
 */

const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/** The folder the operator's copy is written to. */
const USER_DIR = makeTestTempFolder("price-service-settings");
process.env.LP_RANGER_USER_CONFIG_DIR = USER_DIR;

const SHIPPED = require("../app-config/app-defaults-for-user-configurable/price-services.json");
const BOUNDS = require("../app-config/app-defaults-for-user-configurable/setting-bounds.json");

const COPY = path.join(USER_DIR, "price-services.json");

/**
 * The reader, loaded afresh over an operator's copy of the file.
 * @param {object} [copy]  The operator's price-services.json; left out,
 *   there is none.
 * @returns {{priceServiceNumber: Function, priceServiceNumbers: Function}}
 */
function readerOver(copy) {
  fs.rmSync(COPY, { force: true });
  if (copy !== undefined) fs.writeFileSync(COPY, JSON.stringify(copy));
  for (const mod of ["load-merged-defaults", "price-service-settings"])
    delete require.cache[require.resolve(`../src/lib/${mod}`)];
  return require("../src/lib/price-service-settings");
}

afterEach(() => {
  fs.rmSync(COPY, { force: true });
});

describe("a number a price service is asked by", () => {
  it("is the shipped file's, with no copy of the operator's", () => {
    const { priceServiceNumber } = readerOver();
    for (const [at, shipped] of [
      ["geckoTerminal.callsPerMinute", SHIPPED.geckoTerminal.callsPerMinute],
      ["backoff.maxPenaltyMs", SHIPPED.backoff.maxPenaltyMs],
      ["rateWindow.slackMs", SHIPPED.rateWindow.slackMs],
      ["dexTools.requestTimeoutSec", SHIPPED.dexTools.requestTimeoutSec],
      ["coinGecko.paid.callsPerMinute", SHIPPED.coinGecko.paid.callsPerMinute],
      ["defiLlama.atTheMinuteSec", SHIPPED.defiLlama.atTheMinuteSec],
    ])
      assert.equal(priceServiceNumber(at), shipped, at);
  });

  it("is the operator's, where their copy of the file gives one", () => {
    const { priceServiceNumber } = readerOver({
      geckoTerminal: { callsPerMinute: 12 },
    });
    assert.equal(priceServiceNumber("geckoTerminal.callsPerMinute"), 12);
    assert.equal(
      priceServiceNumber("rateWindow.slackMs"),
      SHIPPED.rateWindow.slackMs,
      "a setting their copy leaves out stays the shipped one",
    );
  });

  it("is refused outside its range, naming the setting and the range", () => {
    const { priceServiceNumber } = readerOver({
      rateWindow: { slackMs: 99999 },
    });
    assert.throws(
      () => priceServiceNumber("rateWindow.slackMs"),
      (err) =>
        err.message ===
        "[config] price-services.json → rateWindow.slackMs must be a whole " +
          "number from 0 to 5000; it is 99999.",
    );
  });

  it("is refused where setting-bounds.json gives it no range", () => {
    const { priceServiceNumber } = readerOver();
    assert.throws(
      () => priceServiceNumber("moralis.baseUrl"),
      /setting-bounds\.json gives moralis\.baseUrl no range/,
    );
  });
});

describe("a list of numbers a price service is asked by", () => {
  it("is the shipped file's, in its order", () => {
    const { priceServiceNumbers } = readerOver();
    assert.deepEqual(
      priceServiceNumbers("backoff.retryDelaysMs"),
      SHIPPED.backoff.retryDelaysMs,
    );
  });

  it("is the operator's whole list, where their copy gives one", () => {
    const { priceServiceNumbers } = readerOver({
      backoff: { retryDelaysMs: [5000] },
    });
    assert.deepEqual(priceServiceNumbers("backoff.retryDelaysMs"), [5000]);
  });

  it("is refused when it is empty, is no list, or holds a number out of range", () => {
    for (const bad of [[], 10000, [10000, 0], [10000, "30000"]]) {
      const { priceServiceNumbers } = readerOver({
        backoff: { retryDelaysMs: bad },
      });
      assert.throws(
        () => priceServiceNumbers("backoff.retryDelaysMs"),
        (err) =>
          err.message ===
          "[config] price-services.json → backoff.retryDelaysMs must be a " +
            "list of at least one, each a whole number from 1 to 600000; " +
            `it is ${JSON.stringify(bad)}.`,
        JSON.stringify(bad),
      );
    }
  });
});

describe("every figure the price services are asked by", () => {
  /** Each number in a file, by its path with dots, urls and lists apart. */
  function numbersIn(node, at = "") {
    return Object.entries(node).flatMap(([key, value]) => {
      if (key.startsWith("_")) return [];
      const here = at === "" ? key : `${at}.${key}`;
      if (Array.isArray(value)) return [[here, value]];
      if (value !== null && typeof value === "object")
        return numbersIn(value, here);
      return typeof value === "number" ? [[here, value]] : [];
    });
  }

  /** The range setting-bounds.json keeps at a path, or undefined. */
  const rangeAt = (at) =>
    at.split(".").reduce((node, key) => node?.[key], BOUNDS);

  it("has a range in setting-bounds.json, which the shipped figure is within", () => {
    const { priceServiceNumber, priceServiceNumbers } = readerOver();
    const figures = numbersIn(SHIPPED);
    assert.ok(figures.length >= 15, `${figures.length} figures found`);
    for (const [at, shipped] of figures) {
      assert.notEqual(rangeAt(at), undefined, `${at} has no range`);
      const read = Array.isArray(shipped)
        ? priceServiceNumbers(at)
        : priceServiceNumber(at);
      assert.deepEqual(read, shipped, at);
    }
  });
});
