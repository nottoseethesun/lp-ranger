/**
 * @file test/can-reopen-token-balance.test.js
 * @description The re-open check (`createCanReopenCheck`,
 *   src/bot/can-reopen.js) run as the app runs it: with its own reader
 *   of one coin's balance (`readTokenBalance`) and no reader handed in,
 *   on the endpoint the app's failover holds, within the budget of
 *   attempts. test/server-can-reopen.test.js hands the check a stand-in
 *   for the reader; here the reader is the real one. Covered: the
 *   balance, decimals and symbol it reads, and what the check answers
 *   for a coin with no USD price.
 *
 *   The chain is made up: an endpoint that answers a coin's `balanceOf`,
 *   `decimals` and `symbol` from a table, asked through the real ethers
 *   library, so each request is encoded as it is for a real endpoint.
 *   The dust threshold is handed to the check, as it allows, and so is
 *   each coin's price, but for the one case that leaves the app's own
 *   price lookup in place. Nothing leaves the machine.
 */

"use strict";

const { useQuickBoundedReads } = require("./helpers/quick-bounded-reads");

/** Attempts for each endpoint in this test's settings: not the figure that ships. */
const ATTEMPTS_PER_ENDPOINT = 3;

/*-
 *  Before anything under src/ loads: a refused read is asked again after
 *  a millisecond, so the cases that spend the whole budget of attempts
 *  end in milliseconds and not seconds. The budget is this test's own
 *  figure, so code with the shipped figure typed in spends a different
 *  count.
 */
useQuickBoundedReads("can-reopen-token-balance", {
  boundedReadAttemptsPerEndpoint: ATTEMPTS_PER_ENDPOINT,
});

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const ethers = require("ethers");
const { RPC_URLS } = require("../src/lib/config");
const { createCanReopenCheck } = require("../src/bot/can-reopen");
const sendTx = require("../src/bot/send-transaction");
const outOfService = require("../src/bot/rpc-out-of-service");
const {
  pausePriceLookups,
  unpausePriceLookups,
} = require("../src/bot/price-fetcher");
const { withMockRpc, TOKEN0, TOKEN1 } = require("./helpers/mock-pool-rpc");

/** The wallet whose coins the made-up chain holds. */
const WALLET = "0x1111111111111111111111111111111111111111";

/*-
 *  The functions the made-up chain answers, as a coin's contract declares
 *  them. Written out here and not taken from the bot's modules, so that a
 *  function the bot misnames is one this chain does not know.
 */
const COIN_ABI = new ethers.Interface([
  "function balanceOf(address) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
]);

/** What the made-up chain answers with, by the function asked. */
const ANSWERS = {
  balanceOf: (coin) => [coin.raw],
  decimals: (coin) => [coin.decimals],
  symbol: (coin) => [coin.symbol],
};

/*-
 *  The wallet's two coins. The first has 8 decimals, so a reader that
 *  took every coin for 18 would misstate it: 2.5 of it, at $4 a coin, are
 *  worth $10. The second has 18: 3 of it, at $3.50 a coin, are worth
 *  $10.50. Every figure is one a floating-point number holds exactly.
 *  Each coin's contract gives a symbol that the request below does not,
 *  so a case can tell which of the two an answer carries.
 */
const COINS = {
  [TOKEN0]: { raw: 250_000_000n, decimals: 8, symbol: "COIN-A" },
  [TOKEN1]: { raw: 3n * 10n ** 18n, decimals: 18, symbol: "COIN-B" },
};
const PRICES = { [TOKEN0]: 4, [TOKEN1]: 3.5 };

/** The request, as the dashboard sends it: the pair, and each coin's symbol. */
const REQUEST = {
  token0: TOKEN0,
  token1: TOKEN1,
  token0Symbol: "AAA",
  token1Symbol: "BBB",
};

/** The request with the pair alone, as the api reference describes it. */
const PAIR_ONLY = { token0: TOKEN0, token1: TOKEN1 };

/**
 * A made-up chain holding the wallet's coins.
 *
 * @param {(fn: string, coin: string) => boolean} [refuses]  Whether the
 *   chain refuses a call of that function to that coin; none unless
 *   given.
 * @returns {{lib: object, asked: object[]}}  `lib`, an ethers library
 *   whose every endpoint answers from this chain, for the app's failover
 *   to be stood up on (`withMockRpc`, test/helpers/mock-pool-rpc.js).
 *   `asked`, each call made of the chain, in order: `fn`, its function's
 *   name; `coin`, the contract it was made to; `holder`, whose balance
 *   it asked for, undefined for a call that names no holder.
 */
function madeUpCoins(refuses = () => false) {
  const asked = [];
  /** Answer one call, as an endpoint answers `eth_call`. */
  async function call(tx) {
    const selector = tx.data.slice(0, 10);
    const fragment = COIN_ABI.getFunction(selector);
    if (fragment === null)
      throw new Error(`the made-up chain has no function ${selector}`);
    const [holder] = COIN_ABI.decodeFunctionData(fragment, tx.data);
    asked.push({ fn: fragment.name, coin: tx.to, holder });
    if (refuses(fragment.name, tx.to))
      throw new Error("the made-up chain refused");
    const values = ANSWERS[fragment.name](COINS[tx.to]);
    return COIN_ABI.encodeFunctionResult(fragment, values);
  }
  /** Each endpoint the app's failover builds answers from this chain. */
  function JsonRpcProvider() {
    this.call = call;
  }
  return { lib: { JsonRpcProvider }, asked };
}

/**
 * Ask the re-open check, with its own reader, of a made-up chain.
 *
 * @param {object} chain  A chain from `madeUpCoins`.
 * @param {number} thresholdUsd  The dust threshold, in USD.
 * @param {object} [o]
 * @param {object} [o.request]  The request; the dashboard's unless given.
 * @param {object} [o.prices]  USD for one of each coin, by its address,
 *   0 for a coin with no price; every coin has a price unless given.
 *   `null` leaves the app's own price lookup in place.
 * @returns {Promise<object>}  The check's answer, with `endpointMoved`:
 *   whether the app's rpc selection sat on another endpoint after the
 *   check than before it.
 */
function askReopen(chain, thresholdUsd, o = {}) {
  const { request = REQUEST, prices = PRICES } = o;
  const deps = {
    walletManager: { getAddress: () => WALLET },
    getDust: async () => ({ thresholdUsd }),
  };
  if (prices !== null) deps.fetchPrice = async (token) => prices[token];
  const check = createCanReopenCheck(deps);
  return withMockRpc(chain.lib, async () => {
    const before = sendTx.getCurrentRPCUrl();
    const answer = await check(request);
    return { ...answer, endpointMoved: sendTx.getCurrentRPCUrl() !== before };
  });
}

/** The calls of one function the made-up chain was asked, in order. */
const callsOf = (chain, fn) => chain.asked.filter((call) => call.fn === fn);

/** The attempts a read's whole budget holds: this test's figure for each endpoint. */
const BUDGET = RPC_URLS.length * ATTEMPTS_PER_ENDPOINT;

/*-
 *  Each case starts with no failure held against any rpc endpoint. A case
 *  that spends its budget leaves every endpoint it asked over the failure
 *  rate, and a case after it that watches the rpc selection would read a
 *  move the earlier one caused.
 */
beforeEach(() => outOfService._resetForTests());

describe("the re-open check's own reader of a coin's balance", () => {
  it("reads the wallet's balance and the coin's decimals from the chain, and values the coin at its price", async () => {
    const chain = madeUpCoins();
    const answer = await askReopen(chain, 1);

    assert.equal(answer.ok, true);
    assert.deepEqual(answer.balances.token0, {
      symbol: "AAA",
      decimals: 8,
      raw: "250000000",
      amount: 2.5,
      usd: 10,
      isDust: false,
    });
    assert.deepEqual(answer.balances.token1, {
      symbol: "BBB",
      decimals: 18,
      raw: "3000000000000000000",
      amount: 3,
      usd: 10.5,
      isDust: false,
    });
    assert.equal(answer.canReopen, true);
    assert.equal(answer.dustThresholdUsd, 1);
    // Each balance asked was the wallet's own, of the coin the request names.
    assert.deepEqual(callsOf(chain, "balanceOf"), [
      { fn: "balanceOf", coin: TOKEN0, holder: WALLET },
      { fn: "balanceOf", coin: TOKEN1, holder: WALLET },
    ]);
  });

  it("calls a coin worth the dust threshold dust, and one worth more enough to re-open with", async () => {
    // The first coin is worth $10, the threshold itself; the second $10.50.
    const answer = await askReopen(madeUpCoins(), 10);
    assert.equal(answer.balances.token0.isDust, true);
    assert.equal(answer.balances.token1.isDust, false);
    assert.equal(answer.canReopen, true);
  });

  it("answers that the wallet cannot re-open when each coin is worth the threshold or less", async () => {
    const answer = await askReopen(madeUpCoins(), 10.5);
    assert.equal(answer.ok, true);
    assert.equal(answer.balances.token0.isDust, true);
    assert.equal(answer.balances.token1.isDust, true);
    assert.equal(answer.canReopen, false);
  });

  it("asks a refused balance again until the budget is spent, and then answers that the wallet read is unavailable", async () => {
    /*-
     *  A balance the chain will not give is never taken for none: the
     *  wallet may hold plenty, and "nothing to re-open with" would be a
     *  wrong answer given with confidence.
     */
    const chain = madeUpCoins(
      (fn, coin) => fn === "balanceOf" && coin === TOKEN1,
    );
    const answer = await askReopen(chain, 1);

    assert.equal(answer.ok, false);
    assert.equal(answer.reason, "unavailable");
    assert.equal(answer.error, "wallet-read-unavailable");
    assert.equal(
      answer.message,
      `Wallet read failed after ${BUDGET} attempt(s): the made-up chain refused`,
    );
    // One ask of the refused balance for each attempt of the budget.
    const refused = chain.asked.filter(
      (call) => call.fn === "balanceOf" && call.coin === TOKEN1,
    );
    assert.equal(refused.length, BUDGET);
  });

  it("answers the same when the chain will not give a coin's decimals", async () => {
    /*-
     *  Decimals the chain will not give are never taken for 18: the
     *  first coin has 8, and its balance read at 18 would be worth next
     *  to nothing.
     */
    const chain = madeUpCoins(
      (fn, coin) => fn === "decimals" && coin === TOKEN0,
    );
    const answer = await askReopen(chain, 1);

    assert.equal(answer.ok, false);
    assert.equal(answer.error, "wallet-read-unavailable");
    assert.equal(
      answer.message,
      `Wallet read failed after ${BUDGET} attempt(s): the made-up chain refused`,
    );
  });

  it("answers a request that names no symbol, with each coin's symbol read from its contract", async () => {
    /*-
     *  The pair alone is the request the api reference describes. A
     *  symbol the reader cannot ask for fails the read at every attempt,
     *  and each failure is held against an rpc endpoint that answered
     *  nothing wrong, which moves the app's rpc selection.
     */
    const chain = madeUpCoins();
    const answer = await askReopen(chain, 1, { request: PAIR_ONLY });

    assert.equal(answer.ok, true);
    assert.equal(answer.canReopen, true);
    assert.equal(answer.balances.token0.symbol, "COIN-A");
    assert.equal(answer.balances.token1.symbol, "COIN-B");
    assert.equal(answer.balances.token0.usd, 10);
    assert.equal(answer.balances.token1.usd, 10.5);
    // One attempt: each balance asked once, and nothing held against the endpoint.
    assert.equal(callsOf(chain, "balanceOf").length, 2);
    assert.equal(answer.endpointMoved, false);
  });

  it("takes the request's symbol for a coin and asks the chain only for the other's", async () => {
    const chain = madeUpCoins();
    const answer = await askReopen(chain, 1, {
      request: { ...PAIR_ONLY, token0Symbol: "AAA" },
    });

    assert.equal(answer.balances.token0.symbol, "AAA");
    assert.equal(answer.balances.token1.symbol, "COIN-B");
    assert.deepEqual(callsOf(chain, "symbol"), [
      { fn: "symbol", coin: TOKEN1, holder: undefined },
    ]);
  });

  it("names a coin ? when its contract will not say its symbol, and still reads its balance", async () => {
    /*-
     *  The symbol is only shown, so a coin that cannot say it is no
     *  reason to fail the read: the balance and the decimals are what
     *  the answer rests on.
     */
    const chain = madeUpCoins((fn, coin) => fn === "symbol" && coin === TOKEN1);
    const answer = await askReopen(chain, 1, { request: PAIR_ONLY });

    assert.equal(answer.ok, true);
    assert.equal(answer.balances.token0.symbol, "COIN-A");
    assert.equal(answer.balances.token1.symbol, "?");
    assert.equal(answer.balances.token1.amount, 3);
    assert.equal(answer.balances.token1.usd, 10.5);
    assert.equal(answer.canReopen, true);
    // One attempt: the symbol's refusal is not a failed read.
    assert.equal(callsOf(chain, "balanceOf").length, 2);
    assert.equal(answer.endpointMoved, false);
  });
});

describe("the re-open check, for a coin with no USD price", () => {
  /** What the check says of the coins it has no price for, by how it names them. */
  const noPriceFor = (names) =>
    `No USD price is available for ${names}, so the check cannot tell ` +
    "whether the wallet holds enough to re-open.";

  it("answers that it cannot say now when neither coin has a price, and reads nothing from the chain", async () => {
    /*-
     *  A coin with no price is valued at $0, at or under any dust
     *  threshold. "Nothing to re-open with" would then be the answer
     *  whatever the wallet holds: here it holds 2.5 of one coin and 3 of
     *  the other.
     */
    const chain = madeUpCoins();
    const answer = await askReopen(chain, 1, {
      prices: { [TOKEN0]: 0, [TOKEN1]: 0 },
    });

    assert.equal(answer.ok, false);
    assert.equal(answer.reason, "unavailable");
    assert.equal(answer.error, "wallet-read-unavailable");
    assert.equal(
      answer.message,
      noPriceFor(`AAA (${TOKEN0}) or BBB (${TOKEN1})`),
    );
    // No balance could change the answer, so none is asked.
    assert.deepEqual(chain.asked, []);
    assert.equal(answer.endpointMoved, false);
  });

  it("names a coin with no price by its address when the request names no symbol", async () => {
    const answer = await askReopen(madeUpCoins(), 1, {
      request: PAIR_ONLY,
      prices: { [TOKEN0]: 0, [TOKEN1]: 0 },
    });
    assert.equal(answer.message, noPriceFor(`${TOKEN0} or ${TOKEN1}`));
  });

  it("answers yes when one coin has no price and the other is worth more than the dust threshold", async () => {
    // The second coin is worth $10.50, over the threshold of $10.
    const answer = await askReopen(madeUpCoins(), 10, {
      prices: { [TOKEN0]: 0, [TOKEN1]: 3.5 },
    });

    assert.equal(answer.ok, true);
    assert.equal(answer.canReopen, true);
    assert.equal(answer.balances.token0.usd, 0);
    assert.equal(answer.balances.token1.isDust, false);
  });

  it("answers that it cannot say now when one coin has no price and the other is dust", async () => {
    /*-
     *  The second coin is worth $10.50, the threshold itself, so it is
     *  dust. The first, 2.5 coins with no price, may be worth any amount:
     *  "nothing to re-open with" would be a guess.
     */
    const chain = madeUpCoins();
    const answer = await askReopen(chain, 10.5, {
      prices: { [TOKEN0]: 0, [TOKEN1]: 3.5 },
    });

    assert.equal(answer.ok, false);
    assert.equal(answer.reason, "unavailable");
    assert.equal(answer.error, "wallet-read-unavailable");
    // Only the coin with no price is named.
    assert.equal(answer.message, noPriceFor(`AAA (${TOKEN0})`));
    // The balances were read, in one attempt, and no read failed.
    assert.equal(callsOf(chain, "balanceOf").length, 2);
    assert.equal(answer.endpointMoved, false);
  });

  it("takes the app's own price lookup's answer for a coin it has no price for the same way", async () => {
    /*-
     *  No price lookup is handed in, so the check asks the app's own
     *  (`fetchTokenPriceUsd`, src/bot/price-fetcher.js). With price
     *  lookups paused and no price kept, it answers 0 for a coin and asks
     *  no price service: one of the ways it has no price, and the one
     *  that needs no service to fail.
     */
    pausePriceLookups("the re-open check's test");
    try {
      const chain = madeUpCoins();
      const answer = await askReopen(chain, 1, { prices: null });

      assert.equal(answer.ok, false);
      assert.equal(answer.error, "wallet-read-unavailable");
      assert.equal(
        answer.message,
        noPriceFor(`AAA (${TOKEN0}) or BBB (${TOKEN1})`),
      );
      assert.deepEqual(chain.asked, []);
    } finally {
      unpausePriceLookups("the re-open check's test");
    }
  });
});
