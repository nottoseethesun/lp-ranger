/**
 * @file test/rebalancer-pools-retry.test.js
 * @description Validation and retry coverage for `getPoolState` in
 *   `src/bot/rebalancer-pools.js`.  Covers:
 *
 *   - `_getPoolStateOnce` throws `PoolStateInvalidError` on the first
 *     failing field (decimals0=NaN, tick=undefined, etc.)
 *   - A success on an early attempt returns the validated state
 *   - Spending the whole attempt budget throws
 *     `PoolStateUnavailableError`, carrying the most recent `cause` and
 *     the total attempt count
 *   - Every outcome is reported to the failover decider, which is what
 *     lets selection advance — the evidence being that it did
 *
 * Endpoints come from the app's failover rather than from anything
 * `getPoolState` keeps, so these tests stand that layer up with a
 * mocked ethersLib the way the app stands it up at boot.  Providers are
 * therefore built once per endpoint, not once per attempt, and the mock
 * returns Contract instances whose method behaviour each test scripts.
 */

"use strict";

const { useQuickBoundedReads } = require("./helpers/quick-bounded-reads");

/** Attempts for each endpoint in this test's settings: not the figure that ships. */
const ATTEMPTS_PER_ENDPOINT = 3;

/*-
 *  Before anything under src/ loads: a failed read is asked again after
 *  a millisecond, so the case that spends the whole budget of attempts
 *  ends in milliseconds and not seconds. The budget is this test's own
 *  figure, so code with the shipped figure typed in spends a different
 *  count.
 */
useQuickBoundedReads("rebalancer-pools-retry", {
  boundedReadAttemptsPerEndpoint: ATTEMPTS_PER_ENDPOINT,
});

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  _getPoolStateOnce,
  getPoolState,
} = require("../src/bot/rebalancer-pools");
const {
  PoolStateInvalidError,
  PoolStateUnavailableError,
} = require("../src/bot/pool-state-validate");

const {
  withMockRpc,
  makeMockEthers,
  FACTORY,
  TOKEN0,
  TOKEN1,
  POOL,
  ZERO,
} = require("./helpers/mock-pool-rpc");

// ── _getPoolStateOnce: validation throws ────────────────────────────────────

test("_getPoolStateOnce returns validated state on a good RPC response", async () => {
  const { lib } = makeMockEthers();
  const ps = await _getPoolStateOnce(
    {}, // provider — irrelevant (Contract mock doesn't use it)
    lib,
    {
      factoryAddress: FACTORY,
      token0: TOKEN0,
      token1: TOKEN1,
      fee: 10000,
      _rpcUrl: "http://primary",
    },
  );
  assert.equal(ps.decimals0, 8);
  assert.equal(ps.decimals1, 18);
  assert.equal(ps.tickSpacing, 200);
  assert.equal(ps.tick, 310280);
  assert.equal(ps.poolAddress, POOL);
  assert.ok(ps.price > 0);
  assert.ok(typeof ps.sqrtPriceX96 === "bigint");
});

test("_getPoolStateOnce throws PoolStateInvalidError when decimals0 is undefined", async () => {
  const { lib } = makeMockEthers({ decimals0: undefined });
  await assert.rejects(
    () =>
      _getPoolStateOnce({}, lib, {
        factoryAddress: FACTORY,
        token0: TOKEN0,
        token1: TOKEN1,
        fee: 10000,
        _rpcUrl: "http://primary",
      }),
    (err) =>
      err instanceof PoolStateInvalidError &&
      err.field === "decimals0" &&
      err.rpcUrl === "http://primary",
  );
});

test("_getPoolStateOnce rejects decimals out of [0, 77]", async () => {
  const cases = [
    { decimals0: -1, field: "decimals0" },
    { decimals0: 78, field: "decimals0" },
    { decimals0: 18.5, field: "decimals0" },
    { decimals1: NaN, field: "decimals1" },
  ];
  for (const c of cases) {
    const { lib } = makeMockEthers(c);
    await assert.rejects(
      () =>
        _getPoolStateOnce({}, lib, {
          factoryAddress: FACTORY,
          token0: TOKEN0,
          token1: TOKEN1,
          fee: 10000,
          _rpcUrl: "http://x",
        }),
      (err) => err instanceof PoolStateInvalidError && err.field === c.field,
      `expected throw for ${JSON.stringify(c)}`,
    );
  }
});

test("_getPoolStateOnce rejects null / non-string / empty / no-0x / ZeroAddress poolAddress", async () => {
  /*- Validator is intentionally relaxed (datatype + not-null + starts
   *  with 0x + not ZeroAddress) so that test sentinels like
   *  `0xPOOL…` pass.  These cases are the ones that SHOULD still be
   *  rejected. */
  const cases = [
    { poolAddress: ZERO },
    { poolAddress: null },
    { poolAddress: undefined },
    { poolAddress: "" },
    { poolAddress: "not-an-address" }, // missing 0x prefix
  ];
  for (const c of cases) {
    const { lib } = makeMockEthers(c);
    await assert.rejects(
      () =>
        _getPoolStateOnce({}, lib, {
          factoryAddress: FACTORY,
          token0: TOKEN0,
          token1: TOKEN1,
          fee: 10000,
          _rpcUrl: "http://x",
        }),
      (err) =>
        err instanceof PoolStateInvalidError && err.field === "poolAddress",
      `case ${JSON.stringify(c)}`,
    );
  }
});

test("_getPoolStateOnce rejects sqrtPriceX96 = 0n / null / non-bigint-ish", async () => {
  for (const bad of [0n, null, undefined, "garbage"]) {
    const { lib } = makeMockEthers({ sqrtPriceX96: bad });
    await assert.rejects(
      () =>
        _getPoolStateOnce({}, lib, {
          factoryAddress: FACTORY,
          token0: TOKEN0,
          token1: TOKEN1,
          fee: 10000,
          _rpcUrl: "http://x",
        }),
      (err) =>
        err instanceof PoolStateInvalidError && err.field === "sqrtPriceX96",
    );
  }
});

test("_getPoolStateOnce rejects non-integer tick", async () => {
  const { lib } = makeMockEthers({ tick: undefined });
  await assert.rejects(
    () =>
      _getPoolStateOnce({}, lib, {
        factoryAddress: FACTORY,
        token0: TOKEN0,
        token1: TOKEN1,
        fee: 10000,
        _rpcUrl: "http://x",
      }),
    (err) => err instanceof PoolStateInvalidError && err.field === "tick",
  );
});

// ── Retry orchestrator ──────────────────────────────────────────────────────

test("getPoolState exhausts every RPC then throws PoolStateUnavailableError", async () => {
  /*-
   *  Every attempt fails the same way — decimals0 undefined.  The
   *  expected count is derived from the configured endpoint list and
   *  this test's own setting rather than pinned: the contract is the
   *  settings' attempts for each endpoint, and hard-coding the product
   *  means the test fails for the wrong reason the next time an endpoint
   *  is added.
   */
  const expectedAttempts =
    require("../src/lib/config").RPC_URLS.length * ATTEMPTS_PER_ENDPOINT;
  const { lib, constructed } = makeMockEthers({ decimals0: undefined });
  await withMockRpc(lib, () =>
    assert.rejects(
      () =>
        getPoolState(lib, {
          factoryAddress: FACTORY,
          token0: TOKEN0,
          token1: TOKEN1,
          fee: 10000,
        }),
      (err) => {
        if (!(err instanceof PoolStateUnavailableError)) return false;
        assert.equal(
          err.attempts,
          expectedAttempts,
          `expected ${expectedAttempts} attempts (${ATTEMPTS_PER_ENDPOINT} for each endpoint)`,
        );
        assert.ok(
          err.cause instanceof PoolStateInvalidError,
          "cause should be the last invalid-error",
        );
        assert.equal(err.cause.field, "decimals0");
        return true;
      },
    ),
  );
  /*- One provider per endpoint, built once when failover was set up —
   *  not one per attempt.  Attempts now reuse the app's providers, which
   *  is the whole point of reading through its selection. */
  assert.equal(
    constructed.length,
    require("../src/lib/config").RPC_URLS.length,
    "one provider per endpoint, built once",
  );
});

test("getPoolState succeeds on first try when the RPC returns valid data", async () => {
  const { lib } = makeMockEthers();
  const ps = await withMockRpc(lib, () =>
    getPoolState(lib, {
      factoryAddress: FACTORY,
      token0: TOKEN0,
      token1: TOKEN1,
      fee: 10000,
    }),
  );
  assert.equal(ps.decimals0, 8);
  assert.equal(ps.decimals1, 18);
  /*- Nothing to assert about provider construction any more: they are
   *  the app's, built once up front.  That the budget was not spent is
   *  the exhaustion case's job above. */
});

test("getPoolState reports what it sees to the decider", async () => {
  /*- Replaces a rule that said the opposite — that pool state must
   *  never touch shared failover state.  It had to stay silent while
   *  one report was the same act as retiring an endpoint for the whole
   *  process: this walk produces up to six failures per call, across
   *  ten positions.  A rate decides now, so the most frequent read in
   *  the bot can say what it sees. */
  const decider = require("../src/bot/rpc-out-of-service");
  const sendTx = require("../src/bot/send-transaction");
  const { RPC_URLS } = require("../src/lib/config");
  decider._resetForTests();
  try {
    const { lib } = makeMockEthers({ tick: undefined });
    let endedOn = null;
    await withMockRpc(lib, async () => {
      await assert.rejects(() =>
        getPoolState(lib, {
          factoryAddress: FACTORY,
          token0: TOKEN0,
          token1: TOKEN1,
          fee: 10000,
        }),
      );
      /*- Read before `withMockRpc` tears the list down. */
      endedOn = sendTx.getCurrentRPCUrl();
    });
    /*- Selection moving IS the proof the reports landed, and is a
     *  stronger claim than asking the decider directly: engaging a
     *  failover clears the samples for the endpoint it leaves, so
     *  `decideIfCurrentRPCIsOutOfService` reads false for every
     *  endpoint already walked past.  What survives as evidence is
     *  that the walk ended somewhere other than where it started —
     *  which only a crossed failure rate can cause. */
    assert.notEqual(
      endedOn,
      RPC_URLS[0],
      "failures were reported, the rate crossed, and selection advanced",
    );
    assert.ok(
      RPC_URLS.includes(endedOn),
      "and it advanced within the configured list",
    );
  } finally {
    decider._resetForTests();
  }
});
