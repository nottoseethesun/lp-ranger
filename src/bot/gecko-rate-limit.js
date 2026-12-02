/**
 * @file src/bot/gecko-rate-limit.js
 * @module geckoRateLimit
 * @description
 * Shared sliding-window rate limiter for ALL GeckoTerminal HTTP calls.
 *
 * GeckoTerminal's free public API enforces ~30 requests per 60-second window
 * across all endpoints (OHLCV, pool info, networks, etc.). This module keeps
 * one list of call times for the process, so every GeckoTerminal call (made
 * by `gecko-candles.js`, `price-sources-current.js` and `gecko-pool-cache.js`)
 * counts against one budget, `_MAX_CALLS` (20) per 60 seconds. We
 * deliberately stay below the hard limit to leave headroom for transient bursts.
 *
 * The limiter uses a sliding window: it tracks the timestamps of the last N
 * calls and waits until the oldest one falls outside the 60-second window
 * before allowing a new call to proceed. It is not a queue: every call that
 * finds the window full waits for the same oldest call, then all of them go,
 * so concurrent calls can take the window past `_MAX_CALLS`.
 *
 * Lives in its own module because three modules make GeckoTerminal calls
 * and none of them owns the others.
 *
 * A request made with a CoinGecko api key goes to CoinGecko's own api,
 * which counts it against the key and not against GeckoTerminal's public
 * budget. Those requests have a window of their own here
 * (`coinGeckoKeyRateLimit`), held to the pace of the key's type
 * (`callsPerMinute` in price-services.json), so a key's requests neither
 * wait on the public budget nor use it up.
 */

"use strict";

const { log } = require("../lib/log");
const {
  penaltyWaitMs,
  note429,
  _penaltyUntilMs,
  _resetForTest: _resetBackoff,
} = require("./price-source-backoff");
/** @type {number[]} Timestamps (ms) of recent GeckoTerminal API calls. */
const _callTimes = [];

/**
 * Max calls per window — leave generous margin below the 30/min hard limit.
 * The lower budget (was 25) protects against cross-restart bursts: a restart
 * clears our in-process counter but GeckoTerminal still sees the last minute
 * of calls from the previous process.
 */
const _MAX_CALLS = 20;

/** Sliding window length in milliseconds (60 seconds). */
const _WINDOW_MS = 60_000;

/*- The 429 penalty itself lives in `price-source-backoff.js`, keyed by
 *  source, because BOTH GeckoTerminal callers must share it and neither
 *  owns the other: `gecko-candles.js` fetches OHLCV, `gecko-pool-cache.js`
 *  fetches pool info, and a refusal of either is a refusal of the same
 *  service. This module keeps only the sliding window, which is
 *  GeckoTerminal's own published budget and belongs to GeckoTerminal. */
const SOURCE = "gecko";

/**
 * Wait if necessary to stay within GeckoTerminal's rate limit.
 * Call this immediately before any GeckoTerminal HTTP request.
 *
 * @returns {Promise<void>}  Resolves once it is safe to make the call.
 */
async function geckoRateLimit() {
  const now = Date.now();
  _dropExpired(_callTimes, now);
  /*- Honour the shared 429 penalty. It is owned by
   *  price-source-backoff.js because the other GeckoTerminal caller
   *  raises it too, and a refusal there is a refusal of this service. */
  const penalty = penaltyWaitMs(SOURCE);
  if (penalty > 0) {
    log.info(
      `[gecko-rate-limit] 429 cool-down: waiting ${Math.ceil(penalty / 1000)}s`,
    );
    await new Promise((r) => setTimeout(r, penalty));
  }
  await _waitForRoom(_callTimes, _MAX_CALLS, now, "window");
  _callTimes.push(Date.now());
}

/** Drop the call times that have left the window, from its front. */
function _dropExpired(callTimes, now) {
  while (callTimes.length > 0 && callTimes[0] < now - _WINDOW_MS) {
    callTimes.shift();
  }
}

/**
 * Wait until a full window's oldest call leaves it.
 *
 * @param {number[]} callTimes  The window's call times, oldest first.
 * @param {number} maxCalls     The most calls the window may hold.
 * @param {number} now          The moment the window was last trimmed.
 * @param {string} what         The window's name in the log line.
 */
async function _waitForRoom(callTimes, maxCalls, now, what) {
  if (callTimes.length < maxCalls) return;
  const waitMs = callTimes[0] + _WINDOW_MS - now + 200;
  log.info(
    `[gecko-rate-limit] waiting ${Math.ceil(waitMs / 1000)}s (${what} full: ${callTimes.length}/${maxCalls})`,
  );
  await new Promise((r) => setTimeout(r, waitMs));
}

/** @type {number[]} Timestamps (ms) of recent requests made with a CoinGecko key. */
const _keyedCallTimes = [];

/**
 * Wait if necessary to keep the requests made with a CoinGecko api key to
 * the pace of the key's type. Call this immediately before any such
 * request. A sliding window like GeckoTerminal's, with its own count.
 *
 * @param {number} callsPerMinute  The most requests a minute with the
 *   key (`callsPerMinute` in price-services.json, by the key's type).
 * @returns {Promise<void>}  Resolves once it is safe to make the call.
 */
async function coinGeckoKeyRateLimit(callsPerMinute) {
  const now = Date.now();
  _dropExpired(_keyedCallTimes, now);
  await _waitForRoom(
    _keyedCallTimes,
    callsPerMinute,
    now,
    "CoinGecko key's window",
  );
  _keyedCallTimes.push(Date.now());
}

/**
 * Signal that GeckoTerminal returned a 429.
 *
 * Thin pass-through to the shared backoff, kept so callers that already
 * know this module need not learn a second one. The escalation across
 * consecutive refusals happens there — see `note429`.
 *
 * @param {number} coolDownMs  The delay the caller was going to wait.
 */
function noteGecko429(coolDownMs) {
  note429(SOURCE, coolDownMs);
}

/**
 * The instant the shared cool-down expires, epoch ms (tests /
 * diagnostics). The deadline as stored, not a remaining duration — a
 * reading taken after it has passed still shows that a 429 was recorded.
 */
function _getPenaltyUntilMs() {
  return _penaltyUntilMs(SOURCE);
}

/** Reset call timestamps + the shared backoff state (for testing). */
function _resetForTest() {
  _callTimes.length = 0;
  _keyedCallTimes.length = 0;
  _resetBackoff();
}

module.exports = {
  geckoRateLimit,
  coinGeckoKeyRateLimit,
  noteGecko429,
  _getPenaltyUntilMs,
  _resetForTest,
  _MAX_CALLS,
  _WINDOW_MS,
};
