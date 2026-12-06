"use strict";

/**
 * @file test/dashboard-activity-filter-switch.test.js
 * @description With the Activity Log's "Current Pair Only" box ticked
 *   (src/client/web/js/dashboard-activity-filter.js), a switch to a position
 *   in another pool shows that pool's Rebalance and Compound entries and
 *   hides the first pool's, as the status answer that follows the switch
 *   is shown (`applyActivityPairFilter` in
 *   src/client/web/js/dashboard-data.js). The log keeps every entry across
 *   a switch, and the live event check draws every managed position's
 *   latest compound whichever position is on screen, so without it the
 *   first pool's entries would stay in view.
 *
 *   Two managed positions in two pools, each with one compound. Driven
 *   through the page's own switch (`activateByTokenId`) and poll
 *   (`pollNow`), on its markup from src/client/web/index.html, with the
 *   server's status answers scripted and the box ticked by its change
 *   event. The pool on screen is given to the filter as the entry point
 *   gives it (src/client/web/js/dashboard-init.js).
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const { learnActiveChain } = require("./helpers/active-chain");
const { learnUiSettings } = require("./helpers/ui-settings");
const { indexHtmlDocument } = require("./helpers/index-html");
const { poolKey } = require("../src/lib/pool-key");

const WALLET = "0x1111111111111111111111111111111111111111";
const PM = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";

/** The two positions, each in a pool of its own, as the store holds them. */
const A = {
  walletAddress: WALLET,
  contractAddress: PM,
  positionType: "nft",
  tokenId: "101",
  token0: "0x" + "a1".repeat(20),
  token1: "0x" + "a2".repeat(20),
  token0Symbol: "AAA",
  token1Symbol: "AAB",
  fee: 2500,
  tickLower: -100,
  tickUpper: 100,
  liquidity: "1000",
};
const B = {
  ...A,
  tokenId: "202",
  token0: "0x" + "b1".repeat(20),
  token1: "0x" + "b2".repeat(20),
  token0Symbol: "BBA",
  token1Symbol: "BBB",
  fee: 10000,
};

/** A position's latest compound, as the bot recorded it. */
const compoundOf = (pos, minute, tx) => ({
  timestamp: `2026-12-06T00:${String(minute).padStart(2, "0")}:00.000Z`,
  txHash: "0x" + tx.repeat(32),
  tokenId: pos.tokenId,
  usdValue: minute,
  price0: 0.002,
  price1: 0.003,
  trigger: "auto",
});

/** A managed position's state, once the server has read it. */
function stateOf(pos, compound) {
  return {
    status: "running",
    running: true,
    rebalanceScanComplete: true,
    lifetimeScanComplete: true,
    walletAddress: WALLET,
    compoundHistory: [compound],
    lastCompoundAt: compound.timestamp,
    activePosition: {
      tokenId: pos.tokenId,
      token0: pos.token0,
      token1: pos.token1,
      token0Symbol: pos.token0Symbol,
      token1Symbol: pos.token1Symbol,
      fee: pos.fee,
    },
    // The server's key for the pool (`attachPoolKeys`).
    poolKey: poolKey("pulsechain", PM, WALLET, pos.token0, pos.token1, pos.fee),
  };
}

const keyOf = (pos) => `pulsechain-${WALLET}-${PM}-${pos.tokenId}`;

/** The scripted status answer: both positions managed. */
function statusAnswer() {
  return {
    global: {
      walletAddress: WALLET,
      managedPositions: [
        { tokenId: A.tokenId, status: "running" },
        { tokenId: B.tokenId, status: "running" },
      ],
    },
    positions: {
      [keyOf(A)]: stateOf(A, compoundOf(A, 10, "a0")),
      [keyOf(B)]: stateOf(B, compoundOf(B, 20, "b0")),
    },
  };
}

const answer = (body) => ({
  ok: true,
  status: 200,
  json: async () => body,
  clone() {
    return this;
  },
});

let positions, poll;

/** Let every request under way be answered and shown. */
async function settled() {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
}

/** One status poll, answered. */
async function polled() {
  poll.pollNow();
  await settled();
}

before(async () => {
  /*-
   *  TEST-ONLY global swap: the dashboard asks the server through the
   *  browser's fetch and takes no stand-in for it. This answers for the
   *  server for the whole file, so it stays in place: the file runs in a
   *  process of its own, which no other file shares.
   */
  globalThis.fetch = async (url) => {
    if (url === "/api/status") return answer(statusAnswer());
    if (url === "/api/wallet/status")
      return answer({ loaded: true, locked: false, address: WALLET });
    if (url.startsWith("/api/is-position-managed"))
      return answer({ managed: true });
    return answer({ ok: false });
  };
  await learnActiveChain("pulsechain", "PulseChain");
  await learnUiSettings();
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    ...[...page.body.childNodes].map((n) => document.importNode(n, true)),
  );
  const store =
    await import("../src/client/web/js/dashboard-positions-store.js");
  const data = await import("../src/client/web/js/dashboard-data.js");
  poll = await import("../src/client/web/js/dashboard-data-poll.js");
  positions = await import("../src/client/web/js/dashboard-positions.js");
  const unmanaged = await import("../src/client/web/js/dashboard-unmanaged.js");
  const closed = await import("../src/client/web/js/dashboard-closed-pos.js");
  const walletModule = await import("../src/client/web/js/dashboard-wallet.js");
  const manageUi = await import("../src/client/web/js/dashboard-manage-ui.js");
  const filter =
    await import("../src/client/web/js/dashboard-activity-filter.js");
  await walletModule.checkWalletLocked();
  walletModule.wallet.address = WALLET;
  positions.injectPositionDeps({
    fetchUnmanagedDetails: unmanaged.fetchUnmanagedDetails,
    enterClosedPosView: closed.enterClosedPosView,
    exitClosedPosView: closed.exitClosedPosView,
    isViewingClosedPos: closed.isViewingClosedPos,
    resetHistoryFlag: data.resetHistoryFlag,
    pollNow: poll.pollNow,
  });
  filter.injectActivityPoolInView(() =>
    manageUi._poolKeyOf(store.posStore.getActive()),
  );
  filter.bindActivityPairFilter();
  filter.restoreActivityPairFilter();
  store.posStore.add(A);
  store.posStore.add(B);
  positions.activateByTokenId(A.tokenId);
  await settled();
  await polled();
  const box = document.getElementById("actPairOnly");
  box.checked = true;
  box.dispatchEvent(new window.Event("change"));
});

/** The lines of the log's entries that show, newest first. */
function shownLines() {
  return [...document.querySelectorAll("#actList .ai")]
    .filter((el) => !el.hidden)
    .map((el) => el.querySelector('[data-tpl="main"]').firstChild.textContent);
}

describe("the box ticked, across a switch to a position in another pool", () => {
  it("shows the position on screen's compound alone, not the other pool's", () => {
    assert.deepEqual(shownLines(), [
      "NFT #101 — $usd 10.00 (historical $usd) reinvested (Auto)",
    ]);
  });

  it("shows the new pool's compound, and hides the first pool's, once the status answer after the switch is shown", async () => {
    positions.activateByTokenId(B.tokenId);
    await settled();
    await polled();
    assert.deepEqual(shownLines(), [
      "NFT #202 — $usd 20.00 (historical $usd) reinvested (Auto)",
    ]);
  });
});
