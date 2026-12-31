/**
 * @file test/rpc-failover-reach.test.js
 * @description
 * A failover has to move every read, not only the reads that ask where
 * to go.
 *
 * Endpoint selection lives in `src/bot/send-transaction.js`. The managed
 * read proxy resolves the selected provider on every property access and
 * retries a failover-eligible error on the next endpoint. `getPoolState`
 * reads through selection too, and its cases below pin both halves of
 * that: it asks wherever selection points, and it does not move
 * selection for a read that never failed. The can-reopen balance read
 * asks the endpoint selection names, not the first in the list
 * (src/bot/rpc-read-retry.js). Reads taken from the signer —
 * `signer.provider`, and the `signer.call` that ethers routes a contract
 * read through — retry on the next endpoint and report the refusal, so a
 * refusal inside a rebalance or a compound neither fails the move nor
 * leaves selection believing the endpoint is fine.
 *
 * These tests state the invariant as an operator would: after a
 * failover, requests go to the endpoint that was selected, and a
 * refusal on it moves to the next one.
 *
 * That ethers routes a signer-bound contract read through `signer.call`
 * and a `queryFilter` through `runner.provider.getLogs` is upstream
 * behaviour, measured against the pinned ethers rather than assumed;
 * the two seams are covered separately below for that reason.
 */

"use strict";

const { useQuickBoundedReads } = require("./helpers/quick-bounded-reads");

/** Attempts for each endpoint in this test's settings: not the figure that ships. */
const ATTEMPTS_PER_ENDPOINT = 3;

/*-
 *  Before anything under src/ loads: a millisecond, and no more, between
 *  a bounded read's own attempts. These tests assert on the ORDER
 *  endpoints are asked in, never on how long the walk took. The budget
 *  of attempts is this test's own figure, so code with the shipped
 *  figure typed in spends a different count.
 */
useQuickBoundedReads("rpc-failover-reach", {
  boundedReadAttemptsPerEndpoint: ATTEMPTS_PER_ENDPOINT,
});

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

// Before anything that reads a price loads: prices come from a fixed table.
require("./helpers/price-stand-ins");
const sendTx = require("../src/bot/send-transaction");
const rpcQueue = require("../src/bot/rpc-request-manager");
const config = require("../src/lib/config");
const { getPoolState } = require("../src/bot/rebalancer-pools");
const { createCanReopenCheck } = require("../src/bot/can-reopen");
const { createPositionRoutes } = require("../src/server/position-routes");

/** The server's re-open route over the bot's check, one set of deps for both. */
const createCanReopenHandler = (deps) =>
  createPositionRoutes({
    ...deps,
    bot: { canReopen: createCanReopenCheck(deps) },
  })["POST /api/position/can-reopen"];
const { FailoverNonceManager } = require("../src/bot/nonce-manager-wrapper");
const { condemn } = require("./helpers/send-tx-stubs");

const URLS = ["http://one.test", "http://two.test", "http://three.test"];

const FACTORY = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const TOKEN0 = "0xA0b73E1Ff0B80914AB6fe0444E65848C4C34450b";
const TOKEN1 = "0xAEbcD0F8f69ECF9587e292bdfc4d731c1abedB68";
const POOL = "0x3d3fF0F4FD039f8d94effA935678128072B72f6B";

/**
 * ethers double for the pool-state walk.  Every provider records the
 * URL it was built for, and `failing` decides which of them refuse.
 *
 * @param {Set<string>} failing  URLs whose reads should throw.
 * @returns {{lib: object, asked: string[]}}  `asked` is the url of every
 *   endpoint a read actually went to, in order. Recorded at the first
 *   contract call rather than at construction, since the rpc layer
 *   builds all of its providers up front.
 */
function poolStateEthers(failing = new Set()) {
  const asked = [];
  function JsonRpcProvider(url) {
    this.url = url;
  }
  function Contract(address, _abi, provider) {
    const refuse = () => {
      if (failing.has(provider.url)) {
        throw Object.assign(new Error("502 Bad Gateway"), {
          code: "SERVER_ERROR",
        });
      }
    };
    return {
      /*- Recorded when the read ASKS, not when the provider was built:
       *  pool state takes its endpoint from the app's failover now, so
       *  all of them exist from the moment the rpc layer is stood up
       *  and construction order says nothing about where a read went.
       *  `getPool` is the first call of every attempt, and the push
       *  precedes the refusal so a refusing endpoint still counts as
       *  asked. */
      getPool: async () => (asked.push(provider.url), refuse(), POOL),
      feeAmountTickSpacing: async () => (refuse(), 200),
      decimals: async () => (refuse(), address === TOKEN0 ? 8 : 18),
      slot0: async () => (
        refuse(),
        { sqrtPriceX96: 79228162514264337593543950336n, tick: 310280 }
      ),
    };
  }
  return {
    lib: {
      Contract,
      JsonRpcProvider,
      ZeroAddress: "0x0000000000000000000000000000000000000000",
    },
    asked,
  };
}

/** The options every `getPoolState` call in these tests uses. */
const POOL_OPTS = {
  factoryAddress: FACTORY,
  token0: TOKEN0,
  token1: TOKEN1,
  fee: 10000,
};

describe("a failover moves the pool-state read", () => {
  let savedUrls;

  beforeEach(() => {
    savedUrls = [...config.RPC_URLS];
    config.setRpcUrls([...URLS]);
    sendTx._resetForTests();
    rpcQueue._resetForTests();
  });

  afterEach(() => {
    config.setRpcUrls(savedUrls);
    sendTx._resetForTests();
    rpcQueue._resetForTests();
  });

  it("asks the endpoint selection names, not the first in the list", async () => {
    /*- The whole defect in one assertion.  Pool state is the read the
     *  bot performs most — once per position per poll — so an endpoint
     *  it keeps asking after a failover is an endpoint the failover did
     *  not move. */
    const { lib, asked } = poolStateEthers();
    /*- The rpc layer is given this mock, because the read uses the
     *  providers it holds rather than building its own. */
    sendTx.init({ urls: URLS }, lib);
    condemn(URLS[0]);
    sendTx.failoverToNextRPC();
    assert.equal(sendTx.getCurrentRPCUrl(), URLS[1], "selection moved");

    await getPoolState(lib, POOL_OPTS);

    assert.equal(
      asked[0],
      URLS[1],
      "the first endpoint asked must be the one selection named",
    );
    assert.equal(
      asked.includes(URLS[0]),
      false,
      "the endpoint we failed away from must not be asked at all",
    );
  });

  it("gives up with the operator's error when every endpoint refuses", () => {
    /*- What this does not claim: a guaranteed sweep of the whole list
     *  in order.  Pool state reads through the app's selection, and
     *  selection moves on a failure RATE rather than on each refusal —
     *  so which endpoints a spent budget touched depends on when that
     *  rate crossed, and pinning a sequence here would pin the
     *  decider's arithmetic rather than this read's contract.
     *
     *  What it does claim, and what an operator depends on: the attempt
     *  budget is finite, and running out produces the error the
     *  dashboard renders as `pool-info-unavailable` rather than a wait
     *  with no end. */
    const { lib, asked } = poolStateEthers(new Set(URLS));
    sendTx.init({ urls: URLS }, lib);
    condemn(URLS[0]);
    sendTx.failoverToNextRPC();

    return getPoolState(lib, POOL_OPTS).then(
      () => assert.fail("every endpoint refused — this must reject"),
      (err) => {
        assert.equal(err.constructor.name, "PoolStateUnavailableError");
        assert.equal(
          asked.length,
          sendTx.endpointCount() * ATTEMPTS_PER_ENDPOINT,
          "the budget is the settings' attempts for each endpoint, and it was spent",
        );
      },
    );
  });

  it("does not move selection for a read that never failed", async () => {
    /*- Reporting a failure is for failures.  The retry loop asks
     *  `failover` at the top of every attempt including the first, so a
     *  caller that arrives without one of its own — pool state has not
     *  tried anything yet — would step selection before reading, and
     *  step it unnamed, which skips the guard that stops concurrent
     *  callers each advancing the list.  Here the endpoint's rate is
     *  already over the threshold, so an unconditional report moves;
     *  the read itself then succeeds, having been moved for nothing. */
    const { lib, asked } = poolStateEthers();
    sendTx.init({ urls: URLS }, lib);
    condemn(URLS[0]);
    assert.equal(sendTx.getCurrentRPCUrl(), URLS[0], "starts at the head");

    await getPoolState(lib, POOL_OPTS);

    assert.equal(asked[0], URLS[0], "read the endpoint selection held");
    assert.equal(
      sendTx.getCurrentRPCUrl(),
      URLS[0],
      "a read that never failed must leave selection where it was",
    );
  });

  it("still starts at the first endpoint when nothing has failed over", async () => {
    /*- The ordinary case has to stay ordinary: with selection at the
     *  head of the list, the read goes there. */
    const { lib, asked } = poolStateEthers();
    sendTx.init({ urls: URLS }, lib);

    await getPoolState(lib, POOL_OPTS);

    assert.equal(asked[0], URLS[0]);
  });
});

/**
 * Minimal deps for the can-reopen handler.  `readBalance` is the
 * injection point the handler already exposes, so recording the URL of
 * the provider it is handed tells us which endpoint the walk built.
 *
 * @param {object} o
 * @param {string[]} o.seen     Collects each endpoint URL, in order.
 * @param {boolean} [o.refuse]  Make every read throw.
 * @returns {object} deps for `createCanReopenHandler`.
 */
function canReopenDeps({ seen, refuse = false }) {
  return {
    walletManager: { getAddress: () => "0x" + "1".repeat(40) },
    jsonResponse: (res, status, body) => {
      res._status = status;
      res._body = body;
    },
    readJsonBody: async () => ({ token0: TOKEN0, token1: TOKEN1 }),
    getDust: async () => ({ thresholdUsd: 1 }),
    /*-
     *  Each token has a price. The check reads no balance for a pair
     *  with no price for either token, and the read is what these cases
     *  watch.
     */
    fetchPrice: async () => 1,
    readBalance: async ({ provider }) => {
      seen.push(provider._getConnection().url);
      if (refuse) throw new Error("simulated RPC outage");
      return {
        symbol: "X",
        decimals: 18,
        raw: "1000000000000000000000",
        amount: 1000,
        usd: 5000,
        isDust: false,
      };
    },
  };
}

/*- Minimal ethers stand-in for the rpc layer in the can-reopen cases.
 *  The balance double identifies an endpoint the way real ethers exposes
 *  it, `provider._getConnection().url`, so the provider must answer
 *  that; nothing else about it is exercised. */
const CAN_REOPEN_LIB = {
  JsonRpcProvider: class {
    constructor(url) {
      this._url = url;
    }
    _getConnection() {
      return { url: this._url };
    }
  },
};

describe("a failover moves the can-reopen balance read", () => {
  let savedUrls;

  beforeEach(() => {
    savedUrls = [...config.RPC_URLS];
    config.setRpcUrls([...URLS]);
    sendTx._resetForTests();
    rpcQueue._resetForTests();
  });

  afterEach(() => {
    config.setRpcUrls(savedUrls);
    sendTx._resetForTests();
    rpcQueue._resetForTests();
  });

  it("asks the endpoint selection names, not the first in the list", async () => {
    /*- Same defect, second site.  This one is a server route rather
     *  than a poll, so it costs an operator a wrong answer rather than
     *  a wasted request: the Can-Reopen check reports on balances read
     *  from an endpoint the bot has already given up on. */
    const seen = [];
    /*- The balance read takes its provider from the rpc layer, so
     *  that layer is given the stub whose endpoint the double records. */
    sendTx.init({ urls: URLS }, CAN_REOPEN_LIB);
    condemn(URLS[0]);
    sendTx.failoverToNextRPC();

    const handler = createCanReopenHandler(canReopenDeps({ seen }));
    const res = {};
    await handler({}, res);

    assert.equal(res._status, 200, "the read itself succeeded");
    assert.equal(
      seen[0],
      URLS[1],
      "the first endpoint asked must be the one selection named",
    );
  });
});

/**
 * ethers double whose providers refuse `call` for the URLs in
 * `failing`.  Shared by the signer tests below; `failing` is read on
 * every call, so a test can change an endpoint's health mid-run.
 *
 * @param {Set<string>} failing  URLs that should throw.
 * @returns {object} an ethers-shaped library.
 */
function callingEthers(failing) {
  return {
    JsonRpcProvider: class {
      constructor(url) {
        this.url = url;
        this.call = async () => {
          await new Promise((r) => setImmediate(r));
          if (failing.has(url)) {
            throw Object.assign(new Error("502 Bad Gateway"), {
              code: "SERVER_ERROR",
            });
          }
          return `ok:${url}`;
        };
        this.getLogs = async () => {
          if (failing.has(url)) {
            throw Object.assign(new Error("502 Bad Gateway"), {
              code: "SERVER_ERROR",
            });
          }
          return [`logs:${url}`];
        };
      }
    },
  };
}

/** A wallet double: `connect` is all `FailoverNonceManager._sync` uses. */
const fakeWallet = () => ({
  connect: (provider) => ({ provider }),
});

/**
 * NonceManager double shaped like the real one's read surface: ethers'
 * `AbstractSigner.call` goes to the signer's provider, which is what
 * makes the raw provider reachable from a contract read.
 */
const nonceManagerLib = {
  NonceManager: class {
    constructor(wallet) {
      this.signer = wallet;
      this.provider = wallet.provider;
    }
    /*- ethers fills `from` here before a view call; the real one needs
     *  no network to do it, and neither does this. */
    async populateCall(tx) {
      return { from: "0x" + "1".repeat(40), ...tx };
    }
    async call(tx) {
      return this.provider.call(tx);
    }
  },
};

describe("a failover moves the reads taken from the signer", () => {
  beforeEach(() => {
    sendTx._resetForTests();
    rpcQueue._resetForTests();
  });

  afterEach(() => {
    sendTx._resetForTests();
    rpcQueue._resetForTests();
  });

  it("retries a contract read on the next endpoint and reports the refusal", async () => {
    /*- `signer.call` is the seam ethers routes a signer-bound contract
     *  read through, measured against the pinned ethers.  It is how
     *  every balance, allowance and `positions()` read inside a
     *  rebalance or compound reaches the chain, so a refusal here has
     *  to behave like a refusal anywhere else: move to the next
     *  endpoint, and say so. */
    const failing = new Set([URLS[0]]);
    sendTx.init({ urls: URLS }, callingEthers(failing));
    const nm = new FailoverNonceManager(fakeWallet(), {
      ethersLib: nonceManagerLib,
    });

    assert.equal(
      await nm.call({ to: "0x0" }),
      `ok:${URLS[1]}`,
      "the read recovered on the next endpoint",
    );
    assert.equal(
      sendTx.getCurrentRPC().url,
      URLS[1],
      "and the refusal was reported, so every other caller follows",
    );
  });

  it("retries a queryFilter read on the next endpoint", async () => {
    /*- The other seam: ethers resolves a contract's `queryFilter`
     *  through `runner.provider`, so the signer's provider carries the
     *  event scans as well as the calls. */
    const failing = new Set([URLS[0]]);
    sendTx.init({ urls: URLS }, callingEthers(failing));
    const nm = new FailoverNonceManager(fakeWallet(), {
      ethersLib: nonceManagerLib,
    });

    assert.deepEqual(await nm.provider.getLogs({}), [`logs:${URLS[1]}`]);
  });

  it("follows a failover that happens after the provider was taken", async () => {
    /*- Eleven call sites resolve `signer.provider || signer` once at
     *  the top of an operation and hold it.  A rebalance runs long
     *  enough for selection to move underneath it, and the held
     *  provider has to move with it rather than keep addressing the
     *  endpoint that was selected when the operation started. */
    sendTx.init({ urls: URLS }, callingEthers(new Set()));
    const nm = new FailoverNonceManager(fakeWallet(), {
      ethersLib: nonceManagerLib,
    });
    const held = nm.provider;

    condemn(URLS[0]);
    sendTx.failoverToNextRPC();

    assert.equal(
      await held.call({ to: "0x0" }),
      `ok:${URLS[1]}`,
      "a held provider addresses the endpoint selected NOW",
    );
  });
});
