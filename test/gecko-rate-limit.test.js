/**
 * @file test/gecko-rate-limit.test.js
 * @description Tests for the shared GeckoTerminal sliding-window rate
 *   limiter. Its budget of calls a minute and the slack it adds to a wait
 *   are settings in price-services.json, which these cases read as
 *   shipped. That the limiter runs on the settings, and on no figure
 *   written in its code, is shown at values other than the shipped ones
 *   in test/price-service-figures-moved.test.js.
 */

"use strict";

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const {
  geckoRateLimit,
  noteGecko429,
  _getPenaltyUntilMs,
  _resetForTest,
  _WINDOW_MS,
} = require("../src/bot/gecko-rate-limit");
const SHIPPED = require("../app-config/app-defaults-for-user-configurable/price-services.json");

/** The budget of calls a minute, as shipped. */
const MAX_CALLS = SHIPPED.geckoTerminal.callsPerMinute;

describe("gecko-rate-limit", () => {
  let _origSetTimeout;

  beforeEach(() => {
    _resetForTest();
    /*-
     *  TEST-ONLY global swap: a full window waits with the global
     *  `setTimeout`, which the limiter takes no seam for. Each case
     *  below that reads or skips a wait replaces it; the original is
     *  captured here and put back pristine in `afterEach`.
     */
    _origSetTimeout = global.setTimeout;
  });

  afterEach(() => {
    global.setTimeout = _origSetTimeout;
    _resetForTest();
  });

  it("ships a budget under the 30 calls a minute GeckoTerminal allows", () => {
    assert.equal(MAX_CALLS, 20);
    assert.ok(MAX_CALLS < 30);
  });

  it("allows as many calls a minute as the setting, without waiting", async () => {
    global.setTimeout = () => {
      throw new Error("should not sleep under the limit");
    };
    for (let i = 0; i < MAX_CALLS; i++) {
      await geckoRateLimit();
    }
  });

  it("waits before the call after the setting's last", async () => {
    let slept = false;
    global.setTimeout = (fn, ms) => {
      if (ms > 0) slept = true;
      return _origSetTimeout(fn, 0); // fast-forward during test
    };
    for (let i = 0; i < MAX_CALLS; i++) await geckoRateLimit();
    assert.equal(slept, false, "no sleep up to the limit");
    await geckoRateLimit();
    assert.equal(slept, true, "should have slept on the overflow call");
  });

  it("waits until the oldest call is a minute old, and the setting's slack longer", async () => {
    const waits = [];
    global.setTimeout = (fn, ms) => {
      waits.push(ms);
      return _origSetTimeout(fn, 0);
    };
    const began = Date.now();
    for (let i = 0; i < MAX_CALLS; i++) await geckoRateLimit();
    await geckoRateLimit();
    const spent = Date.now() - began;
    const whole = _WINDOW_MS + SHIPPED.rateWindow.slackMs;
    assert.equal(SHIPPED.rateWindow.slackMs, 200, "200 ms as shipped");
    assert.equal(waits.length, 1);
    assert.ok(
      waits[0] <= whole && waits[0] >= whole - spent - 5,
      `waited ${waits[0]} ms of ${whole}, ${spent} ms after the first call`,
    );
  });

  it("resets cleanly for tests", async () => {
    // Fill the window, then reset and verify budget is restored.
    global.setTimeout = (fn) => _origSetTimeout(fn, 0);
    for (let i = 0; i < MAX_CALLS; i++) await geckoRateLimit();
    _resetForTest();
    let slept = false;
    global.setTimeout = (fn, ms) => {
      if (ms > 0) slept = true;
      return _origSetTimeout(fn, 0);
    };
    for (let i = 0; i < MAX_CALLS; i++) await geckoRateLimit();
    assert.equal(slept, false, "after reset, budget should be fresh");
  });

  // ── noteGecko429 / cool-down ─────────────────────────────────────────────

  it("noteGecko429 advances the penalty timestamp", () => {
    const before = _getPenaltyUntilMs();
    noteGecko429(5_000);
    const after = _getPenaltyUntilMs();
    assert.ok(after > before, "penalty timestamp should increase");
    assert.ok(
      after >= Date.now() + 4_900,
      "penalty should be ~5s in the future",
    );
  });

  it("noteGecko429 does NOT shrink an existing longer penalty", () => {
    noteGecko429(60_000);
    const long = _getPenaltyUntilMs();
    noteGecko429(1_000);
    assert.strictEqual(
      _getPenaltyUntilMs(),
      long,
      "short penalty must not overwrite an existing longer one",
    );
  });

  it("geckoRateLimit() waits when a 429 penalty is active", async () => {
    let sleepMs = 0;
    global.setTimeout = (fn, ms) => {
      if (ms > 0) sleepMs = ms;
      return _origSetTimeout(fn, 0);
    };
    noteGecko429(2_000);
    await geckoRateLimit();
    assert.ok(sleepMs > 0, "should have slept due to 429 penalty");
    assert.ok(
      sleepMs <= 2_000,
      `sleep should be at most the penalty (~2s), got ${sleepMs}`,
    );
  });

  it("geckoRateLimit() does NOT wait once the penalty has expired", async () => {
    // Set a tiny penalty, let it expire naturally.
    noteGecko429(1);
    await new Promise((r) => _origSetTimeout(r, 5));
    let slept = false;
    global.setTimeout = (fn, ms) => {
      if (ms > 0) slept = true;
      return _origSetTimeout(fn, 0);
    };
    await geckoRateLimit();
    assert.equal(slept, false, "expired penalty should not cause a sleep");
  });
});
