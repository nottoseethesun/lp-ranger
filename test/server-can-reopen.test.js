/**
 * @file test/server-can-reopen.test.js
 * @description Unit tests for `src/bot/can-reopen.js` — the re-open
 *   check behind `POST /api/position/can-reopen`, used by the dashboard's
 *   closed-position Manage flow to verify the wallet holds enough of
 *   at least one pair token to seed a re-open rebalance.
 *
 *   Covers:
 *     - 400 when wallet not loaded
 *     - 400 when token0/token1 missing from body
 *     - 200 + canReopen=true when EITHER token > dust
 *     - 200 + canReopen=false when BOTH tokens are dust
 *     - 500 when the on-chain reader throws
 *     - response shape (balances per-token, isDust flag, threshold)
 *     - the route over the bot's interface, as the server builds it
 */

"use strict";

const { useQuickBoundedReads } = require("./helpers/quick-bounded-reads");

/** Attempts for each endpoint in this test's settings: not the figure that ships. */
const ATTEMPTS_PER_ENDPOINT = 3;

/*-
 *  Before anything under src/ loads: the wallet read is asked again
 *  after a millisecond, so the case that spends the whole budget of
 *  attempts ends in milliseconds and not seconds. The budget is this
 *  test's own figure, so code with the shipped figure typed in spends a
 *  different count.
 */
useQuickBoundedReads("server-can-reopen", {
  boundedReadAttemptsPerEndpoint: ATTEMPTS_PER_ENDPOINT,
});

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("assert");
const { createCanReopenCheck } = require("../src/bot/can-reopen");
const { createPositionRoutes } = require("../src/server/position-routes");
const {
  createPositionRoutes: createPositionRoutesOverBot,
} = require("./_bot-route-adapters");

/** The server's re-open route over the bot's check, one set of deps for both. */
const createCanReopenHandler = (deps) =>
  createPositionRoutes({
    ...deps,
    bot: { canReopen: createCanReopenCheck(deps) },
  })["POST /api/position/can-reopen"];

const config = require("../src/lib/config");
const logModule = require("../src/lib/log");
const sendTx = require("../src/bot/send-transaction");
const { condemn } = require("./helpers/send-tx-stubs");
const { format } = require("node:util");

const TOKEN0 = "0xA0b73E1Ff0B80914AB6fe0444E65848C4C34450b";
const TOKEN1 = "0xAEbcD0F8f69ECF9587e292bdfc4d731c1abedB68";
const WALLET = "0x4e44847675763D5540B32Bee8a713CfDcb4bE61A";

/*-
 *  The balance read takes its endpoint from the app's failover, so the
 *  rpc layer has to be stood up here as the bot's parts stand it up at
 *  boot (`buildBotParts`, src/bot/bot-interface.js). The provider itself
 *  is never exercised.
 *
 *  Per test, not once for the file. Each case that exhausts its retry
 *  budget reports failures, which walks selection along the endpoint list
 *  and leaves it there for whatever runs next — and a case starting from
 *  the END of the list cannot observe a further move at all, so it would
 *  pass whether or not the thing it asserts is true. The decider is reset
 *  with it, since a crossed failure rate carries over the same way.
 */
beforeEach(() => {
  sendTx._resetForTests();
  require("../src/bot/rpc-out-of-service")._resetForTests();
  /*- The real endpoint list, so the retry budget spans as many endpoints
   *  here as it does in production.  No network is reached: the stub
   *  constructor returns a bare object and every case injects both
   *  `readBalance` and `fetchPrice`. */
  sendTx.init(
    { urls: [...config.RPC_URLS] },
    {
      JsonRpcProvider: function () {
        return {};
      },
    },
  );
});
afterEach(() => {
  sendTx._resetForTests();
  require("../src/bot/rpc-out-of-service")._resetForTests();
});

function makeRes() {
  return { _status: null, _body: null };
}
function makeDeps(overrides = {}) {
  return {
    walletManager: { getAddress: () => WALLET },
    jsonResponse: (res, status, body) => {
      res._status = status;
      res._body = body;
    },
    readJsonBody: async () => overrides.body || {},
    getDust: async () => ({ thresholdUsd: 0.5 }),
    /*- Injected so no case reaches the real price fetcher, which is
     *  HTTP against a quota-limited API: the handler asks for prices
     *  itself, so the seam is stubbed here. */
    fetchPrice: async () => 1,
    readBalance: overrides.readBalance,
    ...overrides,
  };
}

describe("the re-open check", () => {
  it("returns 400 when wallet not loaded", async () => {
    const deps = makeDeps({
      walletManager: { getAddress: () => null },
      body: { token0: TOKEN0, token1: TOKEN1 },
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    await handler({}, res);
    assert.strictEqual(res._status, 400);
    assert.match(res._body.error, /wallet not loaded/);
  });

  it("returns 400 when token0 / token1 missing from body", async () => {
    for (const bad of [{}, { token0: TOKEN0 }, { token1: TOKEN1 }]) {
      const deps = makeDeps({ body: bad });
      const handler = createCanReopenHandler(deps);
      const res = makeRes();
      await handler({}, res);
      assert.strictEqual(res._status, 400);
      assert.match(res._body.error, /token0 and token1 are required/);
    }
  });

  it("returns 200 canReopen=true when EITHER token > dust", async () => {
    /*- token0 is well-funded ($10), token1 is dust ($0.01).  Wallet
     *  qualifies to re-open because >=1 token is above the threshold. */
    const deps = makeDeps({
      body: {
        token0: TOKEN0,
        token1: TOKEN1,
        token0Symbol: "CRO",
        token1Symbol: "dickwifbutt",
      },
      readBalance: async ({ address, thresholdUsd }) => {
        if (address === TOKEN0)
          return {
            symbol: "CRO",
            decimals: 8,
            raw: "1000000000",
            amount: 10,
            usd: 10.0,
            isDust: 10.0 <= thresholdUsd,
          };
        return {
          symbol: "dickwifbutt",
          decimals: 18,
          raw: "10000000000000000",
          amount: 0.01,
          usd: 0.01,
          isDust: 0.01 <= thresholdUsd,
        };
      },
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    await handler({}, res);
    assert.strictEqual(res._status, 200);
    assert.strictEqual(res._body.ok, true);
    assert.strictEqual(res._body.canReopen, true);
    assert.strictEqual(res._body.dustThresholdUsd, 0.5);
    assert.strictEqual(res._body.balances.token0.symbol, "CRO");
    assert.strictEqual(res._body.balances.token0.usd, 10);
    assert.strictEqual(res._body.balances.token0.isDust, false);
    assert.strictEqual(res._body.balances.token1.symbol, "dickwifbutt");
    assert.strictEqual(res._body.balances.token1.usd, 0.01);
    assert.strictEqual(res._body.balances.token1.isDust, true);
  });

  it("returns 200 canReopen=false when BOTH tokens are dust", async () => {
    /*- Both tokens below the $0.50 threshold → user can't re-open
     *  until they fund the wallet.  Response still includes per-token
     *  balances so the dashboard can show them in the modal. */
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1 },
      readBalance: async ({ address, thresholdUsd }) => ({
        symbol: address === TOKEN0 ? "CRO" : "dickwifbutt",
        decimals: address === TOKEN0 ? 8 : 18,
        raw: "1",
        amount: 1e-8,
        usd: 0.01,
        isDust: 0.01 <= thresholdUsd,
      }),
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    await handler({}, res);
    assert.strictEqual(res._status, 200);
    assert.strictEqual(res._body.canReopen, false);
    assert.strictEqual(res._body.balances.token0.isDust, true);
    assert.strictEqual(res._body.balances.token1.isDust, true);
  });

  it("returns 200 canReopen=true when BOTH tokens are well above dust", async () => {
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1 },
      readBalance: async () => ({
        symbol: "X",
        decimals: 18,
        raw: "1000000000000000000000",
        amount: 1000,
        usd: 5000,
        isDust: false,
      }),
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    await handler({}, res);
    assert.strictEqual(res._status, 200);
    assert.strictEqual(res._body.canReopen, true);
  });

  it("returns 503 wallet-read-unavailable after exhausting RPC retries", async () => {
    /*-
     *  A persistent on-chain read failure (an rpc outage, a contract
     *  revert on `balanceOf`) is asked again the settings' number of
     *  times for each endpoint in service.  On exhaustion the
     *  handler throws `WalletReadUnavailableError` which maps to a
     *  503 with the structured `wallet-read-unavailable` code.  The
     *  dashboard's `runReopenFlow` recognizes the code and shows
     *  the dedicated "try again in 10+ minutes" modal.
     */
    let calls = 0;
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1 },
      readBalance: async () => {
        calls++;
        throw new Error("simulated RPC outage");
      },
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    await handler({}, res);
    assert.strictEqual(res._status, 503);
    assert.strictEqual(res._body.error, "wallet-read-unavailable");
    assert.match(res._body.message, /Wallet read failed after \d+ attempt/);
    assert.match(res._body.message, /simulated RPC outage/);
    /*-
     *  Endpoints in service x this test's attempts for each x 2 tokens
     *  per attempt (one `Promise.all`).  The endpoints are read from
     *  `sendTx`, which is where the budget itself counts them, so the
     *  two cannot pass for different reasons; what is guarded is that
     *  the whole budget is spent, not any particular total.
     */
    const expected = sendTx.endpointCount() * ATTEMPTS_PER_ENDPOINT * 2;
    assert.strictEqual(
      calls,
      expected,
      `expected ${expected} readBalance calls (endpoints x ${ATTEMPTS_PER_ENDPOINT} attempts x 2 tokens), got ${calls}`,
    );
  });

  it("recovers + returns 200 when readBalance succeeds on a later attempt", async () => {
    /*- Transient RPC blip: first attempt's first token throws,
     *  retries succeed.  Verifies the orchestrator short-circuits
     *  the loop on success and doesn't waste the rest of the budget. */
    let attemptCount = 0;
    const goodReadBalance = async ({ address }) => ({
      symbol: address === TOKEN0 ? "CRO" : "dickwifbutt",
      decimals: 18,
      raw: "1000000000000000000000",
      amount: 1000,
      usd: 5000,
      isDust: false,
    });
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1 },
      readBalance: async (args) => {
        attemptCount++;
        if (attemptCount <= 2) throw new Error("transient blip");
        return goodReadBalance(args);
      },
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    /*- Each failed attempt above writes a warning, so the recovery has
     *  to write one too: a run of warnings that simply stops reads the
     *  same as giving up, and an operator is left guessing whether the
     *  balances were ever read. */
    const said = [];
    const restore = logModule._setSinkForTests({
      log: (...a) => said.push(format(...a)),
    });
    try {
      await handler({}, res);
    } finally {
      restore();
    }
    assert.strictEqual(res._status, 200);
    assert.strictEqual(res._body.canReopen, true);

    const recovery = said.filter((l) => l.includes("read ok on"));
    assert.strictEqual(recovery.length, 1, "exactly one recovery line");
    assert.ok(
      recovery[0].includes("[can-reopen]"),
      `the line must name this reader, got: ${recovery[0]}`,
    );
    assert.ok(
      recovery[0].includes("failed attempt"),
      "and how many attempts failed first",
    );
  });

  it("asks the price API once per token, not once per rpc attempt", async () => {
    /*- The price lookup takes a token address and asks an HTTP API; no
     *  provider is involved.  Inside the retried unit an rpc outage
     *  re-asked it once per attempt, against a quota the rest of the
     *  app rations with an idle pause. */
    let priceCalls = 0;
    let readCalls = 0;
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1 },
      fetchPrice: async () => {
        priceCalls++;
        return 1;
      },
      readBalance: async () => {
        readCalls++;
        throw new Error("simulated RPC outage");
      },
    });
    const res = makeRes();
    await createCanReopenHandler(deps)({}, res);

    assert.strictEqual(res._status, 503, "the rpc reads were exhausted");
    assert.ok(readCalls > 2, `the budget was spent, got ${readCalls}`);
    assert.strictEqual(
      priceCalls,
      2,
      `one lookup per token, whatever the rpc retries did; got ${priceCalls}`,
    );
  });

  it("a pair with no price is the operator's 503, and leaves the rpc endpoint alone", async () => {
    /*-
     *  The app's price lookup answers 0 for a token it has no price for.
     *  With no price for either token the check cannot tell whether the
     *  wallet holds enough, so it answers the 503 the dashboard shows as
     *  "try again later", never "nothing to re-open with". A missing
     *  price says nothing about an rpc endpoint, so no balance is asked
     *  and nothing is held against one.
     *
     *  The rate is put over the threshold first, so that a report of a
     *  failure would move selection. Without that the case passes
     *  whatever was reported, since nothing moves while the rate is
     *  under the threshold.
     */
    const before = sendTx.getCurrentRPCUrl();
    condemn(before);
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1, token0Symbol: "CRO" },
      fetchPrice: async () => 0,
      readBalance: async () => {
        throw new Error("readBalance must not be reached");
      },
    });
    const res = makeRes();
    const said = [];
    const restore = logModule._setSinkForTests({
      warn: (...a) => said.push(format(...a)),
    });
    try {
      await createCanReopenHandler(deps)({}, res);
    } finally {
      restore();
    }

    assert.strictEqual(
      sendTx.getCurrentRPCUrl(),
      before,
      "a missing price must not move rpc selection",
    );
    assert.strictEqual(res._status, 503);
    assert.strictEqual(res._body.error, "wallet-read-unavailable");
    // Each token is named: by its symbol and address, or its address alone.
    assert.strictEqual(
      res._body.message,
      `No USD price is available for CRO (${TOKEN0}) or ${TOKEN1}, so the ` +
        "check cannot tell whether the wallet holds enough to re-open.",
    );
    // The log says the same, for an operator who reads it afterwards.
    const lines = said.filter((line) => line.includes("[can-reopen]"));
    assert.strictEqual(lines.length, 1, "one line for the one answer");
    assert.ok(
      lines[0].includes(res._body.message),
      `the line must say what the answer says, got: ${lines[0]}`,
    );
  });

  it("partial failure (one token throws) counts as complete attempt failure", async () => {
    /*-
     *  If either token's read fails, the whole attempt fails.  Don't
     *  mix verified + unverified balances in the response.  Here token0
     *  always fails but token1 always succeeds — the Promise.all
     *  rejects, every attempt of the budget fails the same way, and the
     *  response is 503.
     */
    const deps = makeDeps({
      body: { token0: TOKEN0, token1: TOKEN1 },
      readBalance: async ({ address }) => {
        if (address === TOKEN0) throw new Error("token0 unreadable");
        return {
          symbol: "T1",
          decimals: 18,
          raw: "1000000000000000000",
          amount: 1,
          usd: 100,
          isDust: false,
        };
      },
    });
    const handler = createCanReopenHandler(deps);
    const res = makeRes();
    await handler({}, res);
    assert.strictEqual(res._status, 503);
    assert.strictEqual(res._body.error, "wallet-read-unavailable");
    assert.match(res._body.message, /token0 unreadable/);
  });
});

describe("the re-open check, through the bot's interface", () => {
  /**
   * The route the server builds asks the interface's `canReopen`
   * (src/bot/bot-interface.js), which the cases above stand in for.
   * These two answer before any chain or price read, so they need no
   * stand-in for either, and fail if the binding is dropped or bound to
   * another operation.
   * @param {object} overrides  Parts the case changes.
   * @returns {object}  The position routes over the bot's interface.
   */
  const routeThroughInterface = (overrides) =>
    createPositionRoutesOverBot({
      diskConfig: { global: {}, positions: {} },
      positionMgr: {},
      ...makeDeps(overrides),
    })["POST /api/position/can-reopen"];

  it("refuses with no wallet loaded", async () => {
    const res = makeRes();
    await routeThroughInterface({
      walletManager: { getAddress: () => null },
      body: { token0: TOKEN0, token1: TOKEN1 },
    })({}, res);
    assert.strictEqual(res._status, 400);
    assert.match(res._body.error, /wallet not loaded/);
  });

  it("refuses a request that names no pair", async () => {
    const res = makeRes();
    await routeThroughInterface({ body: { token0: TOKEN0 } })({}, res);
    assert.strictEqual(res._status, 400);
    assert.match(res._body.error, /token0 and token1 are required/);
  });
});
