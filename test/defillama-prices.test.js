"use strict";

/**
 * @file test/defillama-prices.test.js
 * @description How LP Ranger asks DefiLlama for a coin's price, and what
 *   it makes of the answer (src/bot/defillama-prices.js).
 *
 *   DefiLlama is a price service that takes no key. It keeps a coin's
 *   price as records taken minutes to hours apart, and each answer says
 *   when its record is of. The module asks for a price now, or for the
 *   record nearest a past moment, naming each coin `<chain>:<address>`,
 *   and hands back the price with the record's time, so the lookups can
 *   decide what the record counts as. How far a record may be from a
 *   past moment is two figures in price-services.json.
 *
 *   Each case answers the request itself, in DefiLlama's own shape, so
 *   none reaches the network. The operator's settings folder is a
 *   scratch one, set before anything under src/lib/ loads, because the
 *   loader reads its path at load; one case writes a copy of
 *   price-services.json there.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const _USER_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "defillama-prices-"));
process.env.LP_RANGER_USER_CONFIG_DIR = _USER_DIR;

const { describe, it, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");

const mergedLoader = require("../src/lib/load-merged-defaults");
const { settingsProblems } = require("../src/lib/settings-check");
const { priceServiceBaseUrl } = require("../src/lib/price-service-urls");
const {
  defiLlamaCurrent,
  defiLlamaRecordsNear,
  defiLlamaWindows,
  priceWithin,
} = require("../src/bot/defillama-prices");
const backoff = require("../src/bot/price-source-backoff");
const SHIPPED =
  require("../app-config/app-defaults-for-user-configurable/price-services.json").defiLlama;

const BASE = priceServiceBaseUrl("defiLlama");
const CHAIN = "somellama";
const COIN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
const OTHER = "0x" + "b".repeat(40);
const MOMENT = 1_788_337_050;

const _REAL_DELAYS = backoff._getDelays();
let realFetch;
let realSetTimeout;
let asked;
let waits;

/** An answer in the shape `fetch` resolves to. */
const answer = (status, body) => ({
  ok: status === 200,
  status,
  json: async () => body,
});

/** One coin's record as DefiLlama gives it. */
const record = (price, timestamp) => ({
  decimals: 18,
  symbol: "COIN",
  price,
  timestamp,
  confidence: 0.99,
});

/** Answer every request with the next of `answers`, the last one after. */
function answerWith(...answers) {
  let n = 0;
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const next = answers[Math.min(n, answers.length - 1)];
    n += 1;
    if (next instanceof Error) throw next;
    return next;
  };
}

beforeEach(() => {
  /*-
   *  TEST-ONLY global swaps: DefiLlama is asked with the global `fetch`,
   *  and a refused request waits with the global `setTimeout`; the module
   *  takes no seam for either. Both originals are captured here and put
   *  back pristine in `afterEach`. The waits are noted and made to pass
   *  at once, so a case that is refused does not take the seconds a real
   *  wait would.
   */
  realFetch = globalThis.fetch;
  realSetTimeout = global.setTimeout;
  waits = [];
  global.setTimeout = (fn, ms) => {
    waits.push(ms);
    return realSetTimeout(fn, 0);
  };
  backoff._setDelays([1, 1]);
  backoff._resetForTest();
  asked = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
  global.setTimeout = realSetTimeout;
  backoff._setDelays(_REAL_DELAYS);
  backoff._resetForTest();
});

after(() => fs.rmSync(_USER_DIR, { recursive: true, force: true }));

describe("a coin's price now at DefiLlama", () => {
  it("is asked for by chain and address, and comes with when its record is of", async () => {
    answerWith(
      answer(200, { coins: { [`${CHAIN}:${COIN}`]: record(1.25, MOMENT) } }),
    );
    assert.deepEqual(await defiLlamaCurrent(CHAIN, COIN), {
      price: 1.25,
      timestamp: MOMENT,
    });
    assert.deepEqual(asked, [`${BASE}/prices/current/${CHAIN}:${COIN}`]);
  });

  it("is read whatever the case DefiLlama writes the coin's name in", async () => {
    const named = `${CHAIN.toUpperCase()}:${COIN.toLowerCase()}`;
    answerWith(answer(200, { coins: { [named]: record(1.25, MOMENT) } }));
    assert.equal((await defiLlamaCurrent(CHAIN, COIN)).price, 1.25);
  });

  it("is none for a coin left out of the answer, which is no error", async () => {
    answerWith(answer(200, { coins: {} }));
    assert.equal(await defiLlamaCurrent(CHAIN, COIN), null);
    answerWith(
      answer(200, { coins: { [`${CHAIN}:${OTHER}`]: record(9, MOMENT) } }),
    );
    assert.equal(await defiLlamaCurrent(CHAIN, COIN), null);
    answerWith(
      answer(200, { coins: { [`otherchain:${COIN}`]: record(9, MOMENT) } }),
    );
    assert.equal(await defiLlamaCurrent(CHAIN, COIN), null);
  });

  it("is none for a record with no price above zero, or with no time", async () => {
    for (const bad of [
      record(0, MOMENT),
      record(-1, MOMENT),
      record("n/a", MOMENT),
      record(null, MOMENT),
      record(1.25, undefined),
      record(1.25, "soon"),
    ]) {
      answerWith(answer(200, { coins: { [`${CHAIN}:${COIN}`]: bad } }));
      assert.equal(
        await defiLlamaCurrent(CHAIN, COIN),
        null,
        JSON.stringify(bad),
      );
    }
  });

  it("is none when DefiLlama answers an error, nothing it can read, or not at all", async () => {
    for (const failure of [
      answer(500, {}),
      answer(429, {}),
      answer(200, null),
      answer(200, { coins: "none" }),
      new Error("connection refused"),
    ]) {
      answerWith(failure);
      assert.equal(await defiLlamaCurrent(CHAIN, COIN), null);
    }
  });
});

describe("the records nearest a past moment at DefiLlama", () => {
  it("are asked for in one request for every coin, and come by address", async () => {
    answerWith(
      answer(200, {
        coins: {
          [`${CHAIN}:${COIN}`]: record(1.25, MOMENT - 531),
          [`${CHAIN}:${OTHER}`]: record(0.5, MOMENT + 359),
        },
      }),
    );
    assert.deepEqual(
      await defiLlamaRecordsNear(CHAIN, [COIN, OTHER], MOMENT + 0.75),
      {
        [COIN.toLowerCase()]: { price: 1.25, timestamp: MOMENT - 531 },
        [OTHER]: { price: 0.5, timestamp: MOMENT + 359 },
      },
    );
    assert.deepEqual(asked, [
      `${BASE}/prices/historical/${MOMENT}/${CHAIN}:${COIN},${CHAIN}:${OTHER}`,
    ]);
  });

  it("leave out a coin DefiLlama has no record for", async () => {
    answerWith(
      answer(200, { coins: { [`${CHAIN}:${OTHER}`]: record(0.5, MOMENT) } }),
    );
    assert.deepEqual(await defiLlamaRecordsNear(CHAIN, [COIN, OTHER], MOMENT), {
      [OTHER]: { price: 0.5, timestamp: MOMENT },
    });
  });

  it("are not asked for with no coin to price, or a moment that is not a number", async () => {
    answerWith(answer(200, { coins: {} }));
    assert.deepEqual(await defiLlamaRecordsNear(CHAIN, [], MOMENT), {});
    assert.deepEqual(await defiLlamaRecordsNear(CHAIN, [COIN], NaN), {});
    assert.deepEqual(asked, []);
  });

  it("are asked for again when DefiLlama refuses for asking too often", async () => {
    answerWith(
      answer(429, {}),
      answer(200, { coins: { [`${CHAIN}:${COIN}`]: record(1.25, MOMENT) } }),
    );
    assert.deepEqual(await defiLlamaRecordsNear(CHAIN, [COIN], MOMENT), {
      [COIN.toLowerCase()]: { price: 1.25, timestamp: MOMENT },
    });
    assert.equal(asked.length, 2, "the first request, and one more");
  });

  it("are none once DefiLlama has refused every retry, or answers an error", async () => {
    answerWith(answer(429, {}));
    assert.deepEqual(await defiLlamaRecordsNear(CHAIN, [COIN], MOMENT), {});
    assert.equal(asked.length, 3, "the first request, and two retries");
    asked.length = 0;
    answerWith(answer(500, {}));
    assert.deepEqual(await defiLlamaRecordsNear(CHAIN, [COIN], MOMENT), {});
    assert.equal(asked.length, 1, "an error is not asked again");
  });
});

describe("while DefiLlama's cool-down after a refusal stands", () => {
  /** A refusal a minute's cool-down follows, as the shared backoff keeps it. */
  const refused = () => backoff.note429("defillama", 60_000);

  it("a price now is not asked for, so the next service answers", async () => {
    refused();
    assert.ok(backoff.penaltyWaitMs("defillama") > 0, "a cool-down stands");
    answerWith(
      answer(200, { coins: { [`${CHAIN}:${COIN}`]: record(1.25, MOMENT) } }),
    );
    assert.equal(await defiLlamaCurrent(CHAIN, COIN), null);
    assert.deepEqual(asked, [], "DefiLlama was not asked");
  });

  it("a past lookup waits it out, and its answer ends it for every lookup", async () => {
    refused();
    const coolDownMs = backoff.penaltyWaitMs("defillama");
    assert.ok(coolDownMs > 59_000, "about a minute stands");
    answerWith(
      answer(200, { coins: { [`${CHAIN}:${COIN}`]: record(1.25, MOMENT) } }),
    );
    waits.length = 0;
    const records = await defiLlamaRecordsNear(CHAIN, [COIN], MOMENT);
    assert.equal(
      waits.filter((ms) => ms > coolDownMs - 1000 && ms <= coolDownMs).length,
      1,
      `waited ${waits.join(", ")} ms of a cool-down of ${coolDownMs}`,
    );
    assert.equal(asked.length, 1, "asked once, after the wait");
    assert.equal(records[COIN.toLowerCase()].price, 1.25);
    assert.equal(backoff.penaltyWaitMs("defillama"), 0);
    assert.equal((await defiLlamaCurrent(CHAIN, COIN)).price, 1.25);
  });
});

describe("how far from a past moment a record may be", () => {
  it("is read from price-services.json: a minute, and six hours", () => {
    assert.deepEqual(defiLlamaWindows(), {
      atTheMinuteSec: SHIPPED.atTheMinuteSec,
      estimateWithinSec: SHIPPED.estimateWithinSec,
    });
    assert.equal(SHIPPED.atTheMinuteSec, 60);
    assert.equal(SHIPPED.estimateWithinSec, 6 * 3600);
  });

  it("is measured either side of the moment, the edge included", () => {
    const near = { price: 2, timestamp: MOMENT + 60 };
    assert.equal(priceWithin(near, MOMENT, 60), 2);
    assert.equal(priceWithin(near, MOMENT + 120, 60), 2);
    assert.equal(priceWithin(near, MOMENT - 1, 60), 0);
    assert.equal(priceWithin(near, MOMENT + 121, 60), 0);
    assert.equal(priceWithin(undefined, MOMENT, 60), 0);
  });

  it("is refused outside its range, when read and at startup", () => {
    const copy = path.join(_USER_DIR, "price-services.json");
    fs.writeFileSync(
      copy,
      JSON.stringify({ defiLlama: { atTheMinuteSec: 0 } }),
    );
    mergedLoader._resetMemoForTests();
    try {
      assert.throws(
        defiLlamaWindows,
        /price-services\.json → defiLlama\.atTheMinuteSec must be .*; it is 0\./,
      );
      const problems = settingsProblems({
        userDir: _USER_DIR,
        envFile: path.join(_USER_DIR, ".env"),
        botConfigFile: path.join(_USER_DIR, "bot-config.json"),
        recordsFile: path.join(_USER_DIR, "position-records.json"),
        env: {},
      });
      assert.equal(problems.length, 1, problems.join("\n"));
      assert.match(
        problems[0],
        /^price-services\.json → defiLlama\.atTheMinuteSec must be /,
      );
    } finally {
      fs.rmSync(copy, { force: true });
      mergedLoader._resetMemoForTests();
    }
  });
});
