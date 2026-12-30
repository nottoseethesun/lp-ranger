"use strict";

/**
 * @file test/dashboard-pool-share.test.js
 * @description The Current panel's Percent of $usd Value of Entire Pool:
 *   where it is, what it shows for a managed, an unmanaged and a closed
 *   position, the white it has in common with Current Value, its help, and
 *   its Edit, which opens the Token Prices dialog that Current Value's
 *   Edit opens.
 *
 *   Driven on the page's own markup (src/client/web/index.html) through
 *   its own switch (`activateByTokenId`), poll (`pollNow`) and click
 *   handlers, with the server's answers scripted. How the percent is
 *   worked out is the bot's (test/pool-share.test.js).
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const { learnActiveChain } = require("./helpers/active-chain");
const { learnUiSettings } = require("./helpers/ui-settings");
const { indexHtmlDocument } = require("./helpers/index-html");
const { shippedFigures } = require("../scripts/build-manual-content");

const WALLET = "0x1111111111111111111111111111111111111111";
const PM = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const LABEL = "Percent of $usd Value of Entire Pool";
const DASH = "—";

const entry = (tokenId, liquidity) => ({
  walletAddress: WALLET,
  contractAddress: PM,
  positionType: "nft",
  tokenId,
  token0: "0x" + "a1".repeat(20),
  token1: "0x" + "a2".repeat(20),
  token0Symbol: "AAA",
  token1Symbol: "BBB",
  fee: 2500,
  tickLower: -100,
  tickUpper: 100,
  liquidity,
});
const MANAGED = entry("101", "1000");
const CLOSED = entry("301", "0");

/**
 * The scripted server: each position's percent, set by the tests, and the
 * last settings a save sent it.
 */
const server = {
  managedPct: 2.3456,
  details: async () => answer(detailsWith(7.891)),
  saved: null,
};

const answer = (body) => ({
  ok: true,
  status: 200,
  json: async () => body,
  clone() {
    return this;
  },
});

/** The details answer of an open, unmanaged position in range. */
const detailsWith = (poolShareUsdPct) => ({
  ok: true,
  poolState: { price: 1, tick: 0 },
  lowerPrice: 0.99,
  upperPrice: 1.01,
  amounts: { amount0: 1, amount1: 1 },
  value: 2,
  price0: 1,
  price1: 1,
  feesUsd: 0,
  poolShareUsdPct,
});

/**
 * The status answer: one managed position, its scans done, with its last
 * poll's figures.
 */
const statusAnswer = () => ({
  global: {
    walletAddress: WALLET,
    managedPositions: [{ tokenId: MANAGED.tokenId, status: "running" }],
  },
  positions: {
    [`pulsechain-${WALLET}-${PM}-${MANAGED.tokenId}`]: {
      status: "running",
      running: true,
      rebalanceScanComplete: true,
      lifetimeScanComplete: true,
      pnlSnapshot: { currentValue: 1206.46, snapshotDateUtc: "2026-12-01" },
      positionStats: {
        compositionRatio: 0.5,
        balance0: "1.000000",
        balance1: "1.000000",
        poolShare0Pct: 1,
        poolShare1Pct: 3,
        poolShareUsdPct: server.managedPct,
      },
    },
  },
});

let store, positions, poll, kpi;

before(async () => {
  /*-
   *  TEST-ONLY global swap: the dashboard asks the server through the
   *  browser's fetch and takes no stand-in for it. This answers for the
   *  server for the whole file, so it stays in place: the file runs in a
   *  process of its own, which no other file shares.
   */
  globalThis.fetch = async (url, request) => {
    if (url === "/api/status") return answer(statusAnswer());
    if (url === "/api/position/details") return server.details();
    if (url === "/api/config") {
      server.saved = JSON.parse(request.body);
      return answer({ ok: true });
    }
    if (/^\/api\/position\/\d+\/history$/.test(url))
      return answer({ exitValueUsd: 10, entryValueUsd: 9 });
    if (url === "/api/wallet/status")
      return answer({ loaded: true, locked: false, address: WALLET });
    if (url.startsWith("/api/is-position-managed"))
      return answer({ managed: url.endsWith(`-${MANAGED.tokenId}`) });
    return answer({ ok: false });
  };
  await learnActiveChain("pulsechain", "PulseChain");
  await learnUiSettings();
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...[...page.body.childNodes].map((n) => document.importNode(n, true)),
  );
  store = await import("../src/client/web/js/dashboard-positions-store.js");
  const data = await import("../src/client/web/js/dashboard-data.js");
  const unmanaged = await import("../src/client/web/js/dashboard-unmanaged.js");
  const closed = await import("../src/client/web/js/dashboard-closed-pos.js");
  const wallet = await import("../src/client/web/js/dashboard-wallet.js");
  const events = await import("../src/client/web/js/dashboard-events.js");
  const help = await import("../src/client/web/js/dashboard-param-help.js");
  const prices =
    await import("../src/client/web/js/dashboard-price-override.js");
  const figures =
    await import("../src/client/web/js/dashboard-help-figures.js");
  poll = await import("../src/client/web/js/dashboard-data-poll.js");
  positions = await import("../src/client/web/js/dashboard-positions.js");
  kpi = await import("../src/client/web/js/dashboard-data-kpi.js");
  await wallet.checkWalletLocked();
  wallet.wallet.address = WALLET;
  // As dashboard-init.js joins them, and binds the page's clicks.
  positions.injectPositionDeps({
    fetchUnmanagedDetails: unmanaged.fetchUnmanagedDetails,
    enterClosedPosView: closed.enterClosedPosView,
    exitClosedPosView: closed.exitClosedPosView,
    isViewingClosedPos: closed.isViewingClosedPos,
    resetHistoryFlag: data.resetHistoryFlag,
    pollNow: poll.pollNow,
    resetCurrentKpis: kpi._resetCurrentKpis,
  });
  prices.injectPriceOverrideDeps({
    refetchUnmanaged: (pos) => {
      unmanaged.resetLastFetchedId();
      unmanaged.fetchUnmanagedDetails(pos);
    },
  });
  events.bindAllEvents();
  help.bindParamHelpButtons();
  // A dialog of help opens once the figures it quotes have arrived.
  await figures.loadHelpFigures({
    fetchFn: async () => answer({ figures: shippedFigures(), botDefaults: {} }),
    warnFn: () => assert.fail("answered at once"),
    onUnanswered: () => {},
    onAnswered: () => {},
  });
  for (const p of [MANAGED, CLOSED]) store.posStore.add(p);
  // The page learns which positions are managed, as its first poll does.
  await polled();
});

/** Let every request under way be answered and shown. */
async function settled() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

/** One status poll, answered. */
async function polled() {
  poll.pollNow();
  await settled();
}

/** Switch to a position, as the position browser does, and let it settle. */
async function switchTo(p) {
  positions.activateByTokenId(p.tokenId);
  await settled();
}

let lastId = 200;

/** An unmanaged position of a test's own: none rests on another's visit. */
function newUnmanaged() {
  lastId += 1;
  const p = entry(String(lastId), "1000");
  store.posStore.add(p);
  return p;
}

/**
 * Run `work` with every details answer held back until it calls the
 * `release` it is given, as a slow server's are; each then says `pct`.
 */
async function withDetailsHeld(pct, work) {
  const real = server.details;
  const held = [];
  server.details = () => new Promise((resolve) => held.push(resolve));
  const release = async () => {
    for (const give of held.splice(0)) give(answer(detailsWith(pct)));
    await settled();
  };
  try {
    await work(release);
  } finally {
    server.details = real;
  }
}

const el = (id) => document.getElementById(id);
const figure = () => el("curPoolSharePct");
const shown = () => figure().textContent;
const isOpen = (id) => !el(id).classList.contains("hidden");

/** The classes of Current Value's white: neither a gain's nor a loss's. */
const WHITE = ["9mm-pos-mgr-dollar-figure", "kpi-value", "neu"];
const classesOf = (e) => [...e.classList].sort();

describe("the row", () => {
  it("comes right after Price Gain/Loss, under the label it was given", () => {
    const row = figure().parentElement;
    assert.equal(el("pnlPrice").parentElement.nextElementSibling, row);
    const [label] = row.firstElementChild.childNodes;
    assert.equal(label.textContent.trim(), LABEL);
  });

  it("is in Current Value's white before any figure is in", () => {
    const page = indexHtmlDocument();
    for (const id of ["curPoolSharePct", "kpiValue", "ltCurrentValue"])
      assert.deepEqual(classesOf(page.getElementById(id)), WHITE, id);
  });
});

describe("the figure", () => {
  it("is a managed position's from its last poll, an unmanaged one's from its details", async () => {
    await switchTo(MANAGED);
    assert.equal(shown(), "2.35%");
    await switchTo(newUnmanaged());
    assert.equal(shown(), "7.89%");
  });

  it("is white, as Current Value is in both panels, whoever manages the position", async () => {
    for (const [position, value] of [
      [MANAGED, "$usd 1,206.46"],
      [newUnmanaged(), "$usd 2.00"],
      [MANAGED, "$usd 1,206.46"],
    ]) {
      await switchTo(position);
      assert.equal(el("kpiValue").textContent, value);
      assert.equal(el("ltCurrentValue").textContent, value);
      for (const id of ["curPoolSharePct", "kpiValue", "ltCurrentValue"])
        assert.deepEqual(classesOf(el(id)), WHITE, `${id} at ${value}`);
    }
  });

  it("is a dash from a switch until the new position's own figure is in", async () => {
    await withDetailsHeld(7.891, async (release) => {
      await switchTo(MANAGED);
      assert.equal(shown(), "2.35%");
      await switchTo(newUnmanaged());
      assert.equal(shown(), DASH);
      await release();
      assert.equal(shown(), "7.89%");
    });
  });

  it("is a dash for a closed position", async () => {
    await switchTo(MANAGED);
    assert.equal(shown(), "2.35%");
    await switchTo(CLOSED);
    assert.equal(shown(), DASH);
  });

  it("is a dash while a token has no price, or the pool could not be read", async () => {
    await switchTo(MANAGED);
    for (const none of [null, undefined]) {
      server.managedPct = none;
      await polled();
      assert.equal(shown(), DASH, String(none));
      server.managedPct = 2.3456;
      await polled();
      assert.equal(shown(), "2.35%");
    }
  });

  it("is a dash for a managed position whose figures are taken off the panel", async () => {
    // As after a rebalance, before the new NFT's first poll.
    await switchTo(MANAGED);
    assert.equal(shown(), "2.35%");
    kpi._resetCurrentKpis();
    assert.equal(shown(), DASH);
  });

  it("keeps two decimals, and says so when a share is too small for them", () => {
    for (const [pct, text] of [
      [0, "0.00%"],
      [0.0042, "<\u00A00.01%"],
      [0.01, "0.01%"],
      [12.3, "12.30%"],
      [100, "100.00%"],
    ]) {
      kpi.setPoolSharePct(pct);
      assert.equal(shown(), text);
    }
  });
});

describe("its Edit", () => {
  it("opens the dialog that Current Value's opens, for the same two prices", async () => {
    await switchTo(MANAGED);
    for (const link of ["editPricesLink", "editPricesLinkPool"]) {
      assert.equal(isOpen("priceOverrideModal"), false, link);
      el(link).click();
      assert.equal(isOpen("priceOverrideModal"), true, link);
      el("priceOverrideClose").click();
    }
    assert.equal(isOpen("priceOverrideModal"), false);
  });

  it("brings the percent at the price saved, a dash until it is in", async () => {
    const position = newUnmanaged();
    await switchTo(position);
    assert.equal(shown(), "7.89%");
    await withDetailsHeld(4.5678, async (release) => {
      el("editPricesLinkPool").click();
      el("priceOverrideInput0").value = "0.5";
      el("priceOverrideSave").click();
      await settled();
      assert.equal(server.saved.priceOverride0, 0.5);
      assert.equal(
        server.saved.positionKey,
        `pulsechain-${WALLET}-${PM}-${position.tokenId}`,
      );
      assert.equal(shown(), DASH);
      await release();
      assert.equal(shown(), "4.57%");
    });
  });
});

describe("its circle-i", () => {
  it("opens help that says what the percent is, for the pool on screen", async () => {
    await switchTo(MANAGED);
    figure().parentElement.querySelector("[data-param-help]").click();
    const dialog = el("9mm-param-help-modal");
    const text = dialog.textContent.replace(/\s+/g, " ");
    assert.equal(dialog.querySelector("h3").textContent, LABEL);
    assert.match(text, /Current Value divided by the value of the entire/);
    assert.match(text, /all the AAA and all the BBB the pool holds/);
    assert.match(text, /Edit, here or beside Current Value/);
    dialog.remove();
  });
});
