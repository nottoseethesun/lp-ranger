"use strict";

/**
 * @file test/dextools-prices.test.js
 * @description A token's price now, from DexTools
 *   (src/bot/dextools-prices.js).
 *
 *   DexTools answers only with the operator's api key, at the address of
 *   the key's plan and at that plan's pace. A refusal of the key rests
 *   the key, and a request DexTools does not answer rests DexTools
 *   itself, so the lookups waiting their turn behind it are not each
 *   sent to wait out a request of their own. Either way the lookup goes
 *   on to the next price service.
 *
 *   A stand-in answers as DexTools does
 *   (test/helpers/price-service-stand-in.js), and the clock is the test
 *   runner's mock (test/helpers/mocked-clock.js), so no case reaches the
 *   network or waits out a real rest.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const {
  currentUsdPrice,
  dexToolsSettings,
  DEXTOOLS_KEY_HEADER,
} = require("crypto-price-fetchers/dex-prices/dextools");
const {
  dexToolsCurrent,
  dexToolsUsable,
} = require("../src/bot/dextools-prices");
const { usableKey } = require("../src/bot/price-key-rest");
const backoff = require("../src/bot/price-source-backoff");
const { _resetForTest: _resetDexTools } = require("../src/lib/dextools-key");
const holder = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");
const { mockedClock } = require("./helpers/mocked-clock");

const TOKEN = "0xAbCdEf0123456789AbCdEf0123456789AbCdEf01";
const KEY = "a-dextools-key-nobody-holds";
const CHAIN = "somechain";
const PRICE_KIND = "DexTools price now";

let services;
let sent;
let logged;
let restoreLog;

/** Stand in for DexTools, noting each request's address and headers. */
function serve(answers) {
  services = standInForPriceServices(answers);
  /*-
   *  TEST-ONLY global swap: DexTools is asked with the global `fetch`,
   *  which the module takes no seam for. This wraps the stand-in's own,
   *  to note each request; `services.restore()` in `afterEach` puts the
   *  real one back pristine.
   */
  const standIn = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    sent.push({ url: String(url), headers: options.headers });
    return standIn(url, options);
  };
}

/** Hold a DexTools key, switched on, with its plan when the case names one. */
function holdKey(plan = null) {
  holder.setApiKey("dextools", KEY, plan);
  holder.setServiceEnabled("dextools", true);
}

/** The token's price from DexTools. */
const price = () => dexToolsCurrent(CHAIN, TOKEN);

beforeEach(() => {
  backoff._resetForTest();
  _resetDexTools();
  sent = [];
  logged = [];
  restoreLog = _setSinkForTests({
    log: (...a) => logged.push(format(...a)),
    warn: (...a) => logged.push(format(...a)),
  });
});

afterEach(() => {
  restoreLog();
  services?.restore();
  services = undefined;
  holder.setApiKey("dextools", null);
  backoff._resetForTest();
  _resetDexTools();
});

describe("a token's price now, from DexTools", () => {
  it("is asked for at the address of the key's plan, by DexTools's own name for the chain", async () => {
    holdKey("standard");
    serve({ dexToolsPlan: "standard", now: { DexTools: { [TOKEN]: 1.5 } } });
    assert.equal(await price(), 1.5);
    assert.deepEqual(services.asked, [
      {
        service: "DexTools",
        plan: "standard",
        key: KEY,
        what: "price now",
        chain: CHAIN,
        token: TOKEN.toLowerCase(),
      },
    ]);
    // A redirect to another address would carry the key there.
    assert.equal(services.sent[0].redirect, "error");
  });

  it("is the request the owner's own DexTools client makes", async () => {
    let theirs;
    await currentUsdPrice(
      { chain: CHAIN, token: TOKEN.toLowerCase() },
      KEY,
      dexToolsSettings({
        plan: "standard",
        retryDelaysMs: [],
        fetch: async (url, options) => {
          theirs = { url: String(url), headers: options.headers };
          return new Response('{"data":{"price":1.5}}', { status: 200 });
        },
      }),
    );
    holdKey("standard");
    serve({ dexToolsPlan: "standard", now: { DexTools: { [TOKEN]: 1.5 } } });
    await price();
    assert.equal(sent[0].url, theirs.url);
    assert.equal(sent[0].headers[DEXTOOLS_KEY_HEADER], KEY);
    assert.equal(theirs.headers[DEXTOOLS_KEY_HEADER], KEY);
  });

  it("is read from inside the wrapper DexTools's client reads, and with no wrapper as its reference shows", async (t) => {
    const clock = mockedClock(t);
    holdKey("pro");
    serve({ dexToolsPlan: "pro" });
    for (const body of [
      { statusCode: 200, data: { price: 2.25, priceChain: 9 } },
      { price: 2.25, priceChain: 9 },
      { data: { price: "2.25" } },
    ]) {
      /*-
       *  TEST-ONLY global swap: the answer's own shape is the case, and
       *  the stand-in answers in one shape only. `services.restore()` in
       *  `afterEach` puts the real `fetch` back pristine.
       */
      globalThis.fetch = async () =>
        new Response(JSON.stringify(body), { status: 200 });
      assert.equal(await clock.run(price), 2.25, JSON.stringify(body));
    }
  });

  it("is none for a token DexTools has no price for, or prices at nothing", async (t) => {
    const clock = mockedClock(t);
    holdKey("pro");
    serve({ dexToolsPlan: "pro" });
    assert.equal(await clock.run(price), 0, "a token it does not know");
    for (const body of [
      { data: { price: 0 } },
      { data: { price: "n/a" } },
      { data: {} },
      {},
    ]) {
      /*-
       *  TEST-ONLY global swap: as in the case above, for the answer's
       *  shape. `services.restore()` in `afterEach` puts the real
       *  `fetch` back pristine.
       */
      globalThis.fetch = async () =>
        new Response(JSON.stringify(body), { status: 200 });
      assert.equal(await clock.run(price), 0, JSON.stringify(body));
    }
    assert.equal(dexToolsUsable(), true, "none of these rests anything");
  });

  it("is not asked for with no key, or with the key's switch off", async () => {
    serve({ dexToolsPlan: "trial", now: { DexTools: { [TOKEN]: 1.5 } } });
    assert.equal(dexToolsUsable(), false);
    assert.equal(await price(), 0);
    holdKey("trial");
    holder.setServiceEnabled("dextools", false);
    assert.equal(dexToolsUsable(), false);
    assert.equal(await price(), 0);
    assert.deepEqual(sent, []);
  });

  it("puts the key in no address and no log line", async (t) => {
    const clock = mockedClock(t);
    holdKey();
    serve({ failing: { [PRICE_KIND]: 401 }, dexToolsPlan: "standard" });
    await clock.run(price);
    for (const text of [...sent.map((s) => s.url), ...logged])
      assert.ok(!text.includes(KEY), text);
  });
});

describe("a DexTools key whose plan is not yet known", () => {
  it("has its plan found first, and the price asked for at that plan's address", async (t) => {
    const clock = mockedClock(t);
    holdKey();
    serve({ dexToolsPlan: "standard", now: { DexTools: { [TOKEN]: 1.5 } } });
    assert.equal(await clock.run(price), 1.5);
    assert.deepEqual(
      services.asked.map((a) => [a.what, a.plan]),
      [
        ["plan check", "trial"],
        ["plan check", "standard"],
        ["price now", "standard"],
      ],
    );
    assert.equal(holder.getApiKeyType("dextools"), "standard");
  });

  it("is asked about once, however many lookups need its plan at the same moment", async (t) => {
    const clock = mockedClock(t);
    holdKey();
    serve({ dexToolsPlan: "standard", now: { DexTools: { [TOKEN]: 1.5 } } });
    const prices = await clock.run(() =>
      Promise.all([price(), price(), price()]),
    );
    assert.deepEqual(prices, [1.5, 1.5, 1.5]);
    assert.deepEqual(services.names(), [
      "DexTools plan check",
      "DexTools plan check",
      "DexTools price now",
      "DexTools price now",
      "DexTools price now",
    ]);
  });

  it("rests when no plan's address takes it, once for all the lookups that waited", async (t) => {
    const clock = mockedClock(t);
    holdKey();
    serve();
    const prices = await clock.run(() =>
      Promise.all([price(), price(), price()]),
    );
    assert.deepEqual(prices, [0, 0, 0]);
    assert.equal(usableKey("dextools"), null, "the key rests");
    const rests = logged.filter((l) => l.includes("refused its API key"));
    assert.equal(rests.length, 1, logged.join("\n"));
    assert.match(
      rests[0],
      /DexTools refused its API key \(status 403\): the key rests for 10 s/,
    );
    sent.length = 0;
    assert.equal(await clock.run(price), 0);
    assert.deepEqual(sent, [], "and DexTools is not asked meanwhile");
  });

  it("rests DexTools once when it could not be asked about the key", async (t) => {
    const clock = mockedClock(t);
    holdKey();
    serve({ failing: { "DexTools plan check": "unreachable" } });
    const prices = await clock.run(() =>
      Promise.all([price(), price(), price()]),
    );
    assert.deepEqual(prices, [0, 0, 0]);
    assert.notEqual(usableKey("dextools"), null, "the key does not rest");
    assert.equal(dexToolsUsable(), false, "DexTools does");
    assert.equal(
      logged.filter((l) => l.includes("DexTools could not be asked")).length,
      1,
      logged.join("\n"),
    );
  });

  it("rests the key when it has had too many requests to be asked about", async (t) => {
    const clock = mockedClock(t);
    holdKey();
    serve({ failing: { "DexTools plan check": 429 } });
    assert.equal(await clock.run(price), 0);
    assert.equal(usableKey("dextools"), null);
  });
});

describe("a refusal of the DexTools key", () => {
  for (const status of [401, 403, 429])
    it(`rests the key on http ${status}, and DexTools is asked again once the rest is over`, async (t) => {
      const clock = mockedClock(t);
      holdKey("standard");
      serve({ dexToolsPlan: "standard", failing: { [PRICE_KIND]: status } });
      assert.equal(await clock.run(price), 0);
      assert.equal(usableKey("dextools"), null, "the key rests");
      assert.equal(dexToolsUsable(), false);
      assert.equal(await clock.run(price), 0);
      assert.equal(sent.length, 1, "it is not asked while the key rests");
      await clock.pass(10_050);
      assert.equal(dexToolsUsable(), true);
      await clock.run(price);
      assert.equal(sent.length, 2, "and is asked again after ten seconds");
    });

  it("rests longer after each refusal in a row, and starts the count again once DexTools takes the key", async (t) => {
    const clock = mockedClock(t);
    holdKey("standard");
    const restsSec = () =>
      logged
        .filter((l) => l.includes("refused its API key"))
        .map((l) => Number(/rests for (\d+) s/.exec(l)[1]));
    const refusing = {
      dexToolsPlan: "standard",
      failing: { [PRICE_KIND]: 401 },
    };
    serve(refusing);
    await clock.run(price);
    await clock.pass(10_050);
    await clock.run(price);
    assert.deepEqual(restsSec(), [10, 20], "twice as long the second time");
    await clock.pass(20_050);
    services.restore();
    serve({ dexToolsPlan: "standard", now: { DexTools: { [TOKEN]: 1.5 } } });
    assert.equal(await clock.run(price), 1.5, "DexTools takes the key again");
    services.restore();
    serve(refusing);
    await clock.run(price);
    assert.deepEqual(restsSec(), [10, 20, 10], "and the count starts again");
  });

  it("is known to the lookups waiting their turn, which are then not sent", async (t) => {
    const clock = mockedClock(t);
    holdKey("trial");
    serve({ dexToolsPlan: "trial", failing: { [PRICE_KIND]: 429 } });
    const prices = await clock.run(() =>
      Promise.all([price(), price(), price()]),
    );
    assert.deepEqual(prices, [0, 0, 0]);
    assert.equal(
      sent.length,
      1,
      "one refusal, and the two in line are not sent",
    );
  });
});

describe("a request DexTools does not answer", () => {
  it("rests DexTools, not its key, and says for how long", async (t) => {
    const clock = mockedClock(t);
    holdKey("standard");
    serve({ failing: { [PRICE_KIND]: "unreachable" } });
    assert.equal(await clock.run(price), 0);
    assert.notEqual(usableKey("dextools"), null, "the key does not rest");
    assert.equal(dexToolsUsable(), false, "DexTools does");
    const line = logged.find((l) => l.includes("DexTools could not be asked"));
    assert.match(line, /connection refused/);
    assert.match(line, /it is not asked for 10 s/);
  });

  it("is not repeated by the lookups waiting their turn behind it", async (t) => {
    const clock = mockedClock(t);
    holdKey("trial");
    /*-
     *  TEST-ONLY global swap: DexTools holds the request until the case
     *  fails it, which the stand-in cannot do. `afterEach` puts the real
     *  `fetch` back through the stand-in's own `restore`.
     */
    serve();
    let calls = 0;
    let failIt;
    globalThis.fetch = () => {
      calls += 1;
      return new Promise((_resolve, reject) => {
        failIt = () => reject(new Error("socket hang up"));
      });
    };
    const all = Promise.all([price(), price(), price()]);
    await clock.pass(5000);
    assert.equal(calls, 1, "Trial allows one at a time: two wait their turn");
    failIt();
    assert.deepEqual(await clock.run(() => all), [0, 0, 0]);
    assert.equal(calls, 1, "the two in line were not sent");
  });

  it("is tried again once the rest is over, and an answer ends the rest", async (t) => {
    const clock = mockedClock(t);
    holdKey("standard");
    serve({ failing: { [PRICE_KIND]: "unreachable" } });
    await clock.run(price);
    await clock.run(price);
    assert.equal(sent.length, 1, "not asked while it rests");
    await clock.pass(10_050);
    await clock.run(price);
    assert.equal(sent.length, 2, "asked again after ten seconds");
    const rests = logged
      .map((l) => /it is not asked for (\d+) s/.exec(l))
      .filter((m) => m !== null)
      .map((m) => Number(m[1]));
    assert.deepEqual(rests, [10, 20], "longer after each failure in a row");
    services.restore();
    serve({ dexToolsPlan: "standard", now: { DexTools: { [TOKEN]: 1.5 } } });
    await clock.pass(20_050);
    assert.equal(await clock.run(price), 1.5);
    services.restore();
    serve({ failing: { [PRICE_KIND]: "unreachable" } });
    await clock.run(price);
    assert.match(logged.at(-1), /it is not asked for 10 s/, "from ten again");
  });

  it("rests nothing when DexTools answers with a failure of its own", async (t) => {
    const clock = mockedClock(t);
    holdKey("standard");
    serve({ dexToolsPlan: "standard", failing: { [PRICE_KIND]: 500 } });
    assert.equal(await clock.run(price), 0);
    assert.notEqual(usableKey("dextools"), null);
    assert.equal(dexToolsUsable(), true);
  });
});
