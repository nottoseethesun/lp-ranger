"use strict";

/**
 * @file test/dextools-key.test.js
 * @description The DexTools api key: the plans a key belongs to, how a
 *   key's plan is found, the pace every request to DexTools keeps, and
 *   how DexTools is asked about the key held (src/lib/dextools-key.js).
 *
 *   DexTools answers only with a key. A key belongs to one of its plans,
 *   each asked at an address of its own, and a key sent to another
 *   plan's address is refused. The key file keeps no plan, so LP Ranger
 *   asks each plan's address about the key in turn. Each plan allows so
 *   many requests a second and so many at one time, which every request
 *   waits its turn for.
 *
 *   A stand-in answers as DexTools does
 *   (test/helpers/price-service-stand-in.js), and the cases that read a
 *   pace run under a mocked clock (test/helpers/mocked-clock.js), so no
 *   case reaches the network or waits out a real second.
 */

const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const { format } = require("node:util");

const {
  DEXTOOLS_API_URL,
  DEXTOOLS_KEY_HEADER,
} = require("crypto-price-fetchers/dex-prices/dextools");
const {
  dexToolsPlanNames,
  dexToolsPlanFigures,
  inDexToolsTurn,
  dexToolsRequest,
  dexToolsPlanOf,
  heldDexToolsPlan,
  pingDexTools,
  _resetForTest: _resetDexTools,
} = require("../src/lib/dextools-key");
const holder = require("../src/lib/api-key-holder");
const { _setSinkForTests } = require("../src/lib/log");
const { standInForPriceServices } = require("./helpers/price-service-stand-in");
const { mockedClock } = require("./helpers/mocked-clock");
const SHIPPED =
  require("../app-config/app-defaults-for-user-configurable/price-services.json").dexTools;
const BOUNDS =
  require("../app-config/app-defaults-for-user-configurable/setting-bounds.json").dexTools;

const KEY = "a-dextools-key-nobody-holds";
const CHECK = "/blockchain?sort=name&order=asc";
const CHECK_KIND = "DexTools plan check";

/** What DexTools itself allows each plan: requests a second, and at once. */
const PLAN_LIMITS = Object.freeze({
  trial: [1, 1],
  standard: [2, 2],
  advanced: [5, 5],
  pro: [15, 10],
});

let services;
let started;
let logged;
let restoreLog;

/** Stand in for DexTools, noting each request's address and when it began. */
function serve(answers) {
  services = standInForPriceServices(answers);
  /*-
   *  TEST-ONLY global swap: DexTools is asked with the global `fetch`,
   *  which the module takes no seam for. This wraps the stand-in's own,
   *  to note when each request began; `services.restore()` in
   *  `afterEach` puts the real one back pristine.
   */
  const standIn = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    started.push({ url: String(url), at: Date.now() });
    return standIn(url, options);
  };
}

/** The plans asked about a key, in the order asked. */
const plansAsked = () => services.asked.map((a) => a.plan);

/** The time between each request's start and the one before it. */
const gaps = () => started.slice(1).map((s, i) => s.at - started[i].at);

/** The least time a plan's pace keeps between two starts, in ms. */
const paceMs = (plan) => 1000 / SHIPPED.plans[plan].requestsPerSecond;

beforeEach(() => {
  _resetDexTools();
  holder.setApiKey("dextools", null);
  holder.setServiceEnabled("dextools", true);
  started = [];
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
  _resetDexTools();
});

describe("the plans a DexTools key belongs to", () => {
  it("are the four the settings name, asked about a key from the smallest up", () => {
    assert.deepEqual(dexToolsPlanNames(), [
      "trial",
      "standard",
      "advanced",
      "pro",
    ]);
    assert.deepEqual(Object.keys(SHIPPED.plans), dexToolsPlanNames());
  });

  it("have a range for every figure, and no range for a plan the settings do not name", () => {
    assert.deepEqual(Object.keys(BOUNDS.plans), dexToolsPlanNames());
    for (const plan of dexToolsPlanNames())
      assert.deepEqual(
        Object.keys(BOUNDS.plans[plan]),
        Object.keys(SHIPPED.plans[plan]),
        plan,
      );
  });

  it("each have a pace under the plan's own limit, and the plan's own number at once", () => {
    for (const plan of dexToolsPlanNames()) {
      const figures = dexToolsPlanFigures(plan);
      const [aSecond, atOnce] = PLAN_LIMITS[plan];
      assert.deepEqual(figures, SHIPPED.plans[plan], plan);
      assert.ok(figures.requestsPerSecond < aSecond, `${plan}: under its pace`);
      assert.equal(figures.requestsAtOnce, atOnce, plan);
    }
  });

  it("have no pace for a plan DexTools does not have, or for none", () => {
    for (const plan of [null, undefined, "", "free", "basic"])
      assert.equal(dexToolsPlanFigures(plan), null, String(plan));
  });

  it("are asked at the address the owner's own DexTools client asks", () => {
    assert.equal(SHIPPED.baseUrl, DEXTOOLS_API_URL);
  });
});

describe("finding the plan of a DexTools key", () => {
  it("asks each plan's address about the key in turn, and stops at the one that takes it", async (t) => {
    const clock = mockedClock(t);
    serve({ dexToolsPlan: "advanced" });
    assert.equal(await clock.run(() => dexToolsPlanOf(KEY)), "advanced");
    assert.deepEqual(
      services.asked.map((a) => [a.what, a.plan, a.key]),
      [
        ["plan check", "trial", KEY],
        ["plan check", "standard", KEY],
        ["plan check", "advanced", KEY],
      ],
    );
    assert.deepEqual(
      started.map((s) => s.url),
      ["trial", "standard", "advanced"].map(
        (plan) => `${SHIPPED.baseUrl}/${plan}/v2${CHECK}`,
      ),
    );
    assert.ok(
      started.every((s) => !s.url.includes(KEY)),
      "the key is in a header, never in an address",
    );
  });

  it("keeps to the slowest plan's pace while the plan is not known", async (t) => {
    const clock = mockedClock(t, 1);
    serve({ dexToolsPlan: "pro" });
    await clock.run(() => dexToolsPlanOf(KEY));
    assert.equal(started.length, 4);
    for (const gap of gaps())
      assert.ok(
        gap >= Math.floor(paceMs("trial")) && gap <= paceMs("trial") + 2,
        `${gap} ms between two requests`,
      );
  });

  it("is none when every plan's address refuses the key, with either refusal", async (t) => {
    const clock = mockedClock(t);
    serve();
    assert.equal(await clock.run(() => dexToolsPlanOf(KEY)), null);
    assert.deepEqual(plansAsked(), dexToolsPlanNames());
    services.restore();
    _resetDexTools();
    serve({ dexToolsPlan: "trial", failing: { [CHECK_KIND]: 401 } });
    assert.equal(await clock.run(() => dexToolsPlanOf(KEY)), null);
  });

  it("logs each plan's refusal with DexTools's reply, which says why, the key taken out", async (t) => {
    const clock = mockedClock(t);
    serve({
      failing: { [CHECK_KIND]: 401 },
      failingBody: { [CHECK_KIND]: { message: `key ${KEY} is not valid` } },
    });
    assert.equal(await clock.run(() => dexToolsPlanOf(KEY)), null);
    const refusals = logged.filter((l) =>
      l.includes("plan's address does not take the key"),
    );
    assert.equal(
      refusals.length,
      dexToolsPlanNames().length,
      logged.join("\n"),
    );
    for (const line of refusals)
      assert.match(
        line,
        /\(status 401, its reply: \{"message":"key \[key\] is not valid"\}\)/,
      );
    assert.ok(
      logged.every((l) => !l.includes(KEY)),
      logged.join("\n"),
    );
  });

  it("cannot tell when DexTools answers neither way, and says with what status", async (t) => {
    const clock = mockedClock(t);
    for (const status of [429, 500]) {
      serve({ failing: { [CHECK_KIND]: status } });
      await assert.rejects(
        clock.run(() => dexToolsPlanOf(KEY)),
        (err) =>
          err.status === status &&
          err.message === `DexTools answered with status ${status}`,
      );
      assert.equal(services.asked.length, 1, "it asks no further");
      services.restore();
      _resetDexTools();
    }
  });

  it("cannot tell when DexTools is unreachable", async (t) => {
    const clock = mockedClock(t);
    serve({ failing: { [CHECK_KIND]: "unreachable" } });
    await assert.rejects(
      clock.run(() => dexToolsPlanOf(KEY)),
      /connection refused/,
    );
  });
});

describe("the pace of requests to DexTools", () => {
  /** One request at a plan's address. */
  const request = (plan) => dexToolsRequest({ plan, path: CHECK, key: KEY });

  it("starts each request no sooner after the last than the plan's pace allows", async (t) => {
    const clock = mockedClock(t, 1);
    serve({ dexToolsPlan: "standard" });
    await clock.run(() =>
      Promise.all([1, 2, 3, 4].map(() => request("standard"))),
    );
    assert.equal(started[0].at, 0, "the first starts at once");
    for (const gap of gaps())
      assert.ok(
        gap >= Math.floor(paceMs("standard")) && gap <= paceMs("standard") + 2,
        `${gap} ms between two requests`,
      );
  });

  it("has no more requests under way at once than the plan allows", async (t) => {
    const clock = mockedClock(t);
    /*-
     *  TEST-ONLY global swap: DexTools holds every answer until the case
     *  lets it go, which the stand-in cannot do. `afterEach` puts the
     *  real `fetch` back through the stand-in's own `restore`.
     */
    serve();
    const letGo = [];
    globalThis.fetch = () =>
      new Promise((resolve) => {
        started.push({ at: Date.now() });
        letGo.push(() => resolve(new Response("{}", { status: 200 })));
      });
    const all = Promise.all([1, 2, 3].map(() => request("standard")));
    await clock.pass(10_000);
    assert.equal(started.length, 2, "Standard allows two at once");
    letGo.shift()();
    await clock.pass(10_000);
    assert.equal(started.length, 3, "one ended, so the third began");
    letGo.forEach((answer) => answer());
    assert.equal((await clock.run(() => all)).length, 3);
  });

  it("ends a turn only once its caller has read the answer", async (t) => {
    /*-
     *  The first caller takes five seconds over its answer. On the Trial
     *  plan, one request at a time, the second's turn waits for that, so
     *  what the first learned is known before the second decides whether
     *  to send. The second sends nothing.
     */
    const clock = mockedClock(t);
    serve({ dexToolsPlan: "trial" });
    const order = [];
    const turn = { plan: "trial", key: KEY };
    const both = Promise.all([
      inDexToolsTurn(turn, async (send) => {
        const answer = await send(CHECK);
        await new Promise((resolve) => setTimeout(resolve, 5000));
        order.push("the first read its answer");
        return answer.status;
      }),
      inDexToolsTurn(turn, async () => {
        order.push(`the second's turn came at ${clock.now()} ms`);
        return "sent nothing";
      }),
    ]);
    assert.deepEqual(await clock.run(() => both), [200, "sent nothing"]);
    assert.deepEqual(order, [
      "the first read its answer",
      "the second's turn came at 5000 ms",
    ]);
    assert.equal(started.length, 1);
  });

  it("gives its turn up when DexTools cannot be reached", async (t) => {
    const clock = mockedClock(t);
    serve({ failing: { [CHECK_KIND]: "unreachable" } });
    await assert.rejects(clock.run(() => request("trial")));
    services.restore();
    serve({ dexToolsPlan: "trial" });
    const answer = await clock.run(() => request("trial"));
    assert.equal(answer.status, 200, "the next request has its turn");
  });

  it("reads an answer's status and body, and the text of one that is not JSON, for the log", async (t) => {
    const clock = mockedClock(t);
    serve({ dexToolsPlan: "trial" });
    assert.deepEqual(await clock.run(() => request("trial")), {
      ok: true,
      status: 200,
      body: { statusCode: 200, data: { results: [] } },
    });
    /*-
     *  TEST-ONLY global swap: an answer that is not JSON is the case,
     *  and the stand-in gives none. `services.restore()` in `afterEach`
     *  puts the real `fetch` back pristine.
     */
    globalThis.fetch = async () => new Response("<html>", { status: 502 });
    assert.deepEqual(await clock.run(() => request("trial")), {
      ok: false,
      status: 502,
      body: "<html>",
    });
  });

  it("sends the key in the header the owner's own client sends it in", async (t) => {
    const clock = mockedClock(t);
    serve({ dexToolsPlan: "trial" });
    await clock.run(() => request("trial"));
    assert.equal(services.sent[0].headers[DEXTOOLS_KEY_HEADER], KEY);
    assert.equal(services.sent[0].url.includes(KEY), false);
  });

  it("follows no redirect, which would carry the key to another address", async (t) => {
    const clock = mockedClock(t);
    serve({ dexToolsPlan: "trial" });
    await clock.run(() => request("trial"));
    assert.equal(services.sent[0].redirect, "error");
  });
});

describe("the time a request to DexTools is given to answer", () => {
  it("is thirty seconds as shipped, after which the request is given up", async (t) => {
    /*-
     *  TEST-ONLY global swap: the time limit is `AbortSignal.timeout`'s,
     *  which no mocked clock moves. For this case it is replaced by one
     *  that notes the time asked for and is up at once; `t.after` puts
     *  the real one back.
     */
    const realTimeout = AbortSignal.timeout;
    let limitMs;
    AbortSignal.timeout = (ms) => {
      limitMs = ms;
      return AbortSignal.abort(new DOMException("timed out", "TimeoutError"));
    };
    t.after(() => {
      AbortSignal.timeout = realTimeout;
    });
    serve();
    /*-
     *  TEST-ONLY global swap: as `fetch` does once its signal is up, this
     *  one rejects with the signal's reason, which the stand-in does not.
     *  `services.restore()` in `afterEach` puts the real one back
     *  pristine.
     */
    globalThis.fetch = (_url, options) => Promise.reject(options.signal.reason);
    await assert.rejects(
      dexToolsRequest({ plan: "trial", path: CHECK, key: KEY }),
      (err) =>
        err.message ===
        `DexTools gave no answer within ${SHIPPED.requestTimeoutSec} seconds`,
    );
    assert.equal(limitMs, SHIPPED.requestTimeoutSec * 1000);
    assert.equal(SHIPPED.requestTimeoutSec, 30, "thirty seconds as shipped");
  });
});

describe("the plan of the DexTools key held", () => {
  it("is none with no key held, and nothing is asked", async () => {
    serve({ dexToolsPlan: "trial" });
    assert.equal(await heldDexToolsPlan(), null);
    assert.deepEqual(started, []);
  });

  it("is found once for every asker at the same moment, and held with the key", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve({ dexToolsPlan: "standard" });
    const plans = await clock.run(() =>
      Promise.all([heldDexToolsPlan(), heldDexToolsPlan(), heldDexToolsPlan()]),
    );
    assert.deepEqual(plans, ["standard", "standard", "standard"]);
    assert.deepEqual(plansAsked(), ["trial", "standard"], "asked about once");
    assert.equal(holder.getApiKeyType("dextools"), "standard");
    assert.equal(holder.getApiKey("dextools"), KEY);
  });

  it("is not asked for again once it is held", async () => {
    holder.setApiKey("dextools", KEY, "advanced");
    serve({ dexToolsPlan: "advanced" });
    assert.equal(await heldDexToolsPlan(), "advanced");
    assert.deepEqual(started, []);
  });

  it("is not held for a key another has taken the place of meanwhile", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve({ dexToolsPlan: "standard" });
    const finding = heldDexToolsPlan();
    holder.setApiKey("dextools", "another-key");
    assert.equal(await clock.run(() => finding), "standard");
    assert.equal(holder.getApiKey("dextools"), "another-key");
    assert.equal(holder.getApiKeyType("dextools"), null);
  });

  it("is asked for again by the next asker when DexTools could not be asked", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve({ failing: { [CHECK_KIND]: 500 } });
    await assert.rejects(clock.run(() => heldDexToolsPlan()));
    services.restore();
    serve({ dexToolsPlan: "trial" });
    assert.equal(await clock.run(() => heldDexToolsPlan()), "trial");
  });
});

describe("asking DexTools about the key held", () => {
  it("answers nothing with no key held, and asks nothing", async () => {
    serve({ dexToolsPlan: "trial" });
    assert.equal(await pingDexTools(), null);
    assert.deepEqual(started, []);
  });

  it("finds the key's plan, holds it, and calls the key valid", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve({ dexToolsPlan: "standard" });
    assert.equal(await clock.run(() => pingDexTools()), "valid");
    assert.equal(holder.getApiKeyType("dextools"), "standard");
    assert.ok(
      logged.some((l) => l.includes("Key valid, on the standard plan")),
      logged.join("\n"),
    );
  });

  it("asks only the plan held, once the plan is known", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY, "advanced");
    serve({ dexToolsPlan: "advanced" });
    assert.equal(await clock.run(() => pingDexTools()), "valid");
    assert.deepEqual(plansAsked(), ["advanced"]);
  });

  it("finds the plan again when the plan held no longer takes the key", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY, "trial");
    serve({ dexToolsPlan: "standard" });
    assert.equal(await clock.run(() => pingDexTools()), "valid");
    assert.deepEqual(plansAsked(), ["trial", "trial", "standard"]);
    assert.equal(holder.getApiKeyType("dextools"), "standard");
  });

  it("calls a key no plan's address takes invalid", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve();
    assert.equal(await clock.run(() => pingDexTools()), "invalid");
    assert.equal(holder.getApiKeyType("dextools"), null);
  });

  it("calls a key that has had too many requests out of them, not invalid", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY, "trial");
    serve({ failing: { [CHECK_KIND]: 429 } });
    assert.equal(await clock.run(() => pingDexTools()), "quota");
    assert.equal(holder.getApiKeyType("dextools"), "trial", "its plan is kept");
  });

  it("does not answer when DexTools cannot be asked", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve({ failing: { [CHECK_KIND]: "unreachable" } });
    await assert.rejects(clock.run(() => pingDexTools()));
    services.restore();
    serve({ failing: { [CHECK_KIND]: 503 } });
    await assert.rejects(
      clock.run(() => pingDexTools()),
      /DexTools answered with status 503/,
    );
  });

  it("puts the key in no log line", async (t) => {
    const clock = mockedClock(t);
    holder.setApiKey("dextools", KEY);
    serve({ dexToolsPlan: "pro" });
    await clock.run(() => pingDexTools());
    assert.ok(
      logged.every((l) => !l.includes(KEY)),
      logged.join("\n"),
    );
  });
});
