"use strict";

/**
 * @file test/dashboard-figures-not-known.test.js
 * @description What the dashboard draws for a figure the server sends as
 *   null, and what the Total Lifetime Deposit line shows. Driven through
 *   the real modules on the page's own markup (src/client/web/index.html)
 *   under jsdom.
 *
 *   A figure that is not known shows a dash, and no percent or APR beside
 *   it, wherever it appears: the Current panel's IL/G, managed and not;
 *   Net P&L in both panels, with a start date to work an APR from; the two
 *   P&L dialogs' rows; the Residual Above Threshold dialog; the IL/G
 *   popover's Wallet Residual; the Residual amounts and their tips.
 *
 *   The Total Lifetime Deposit line shows the deposit the Price Change and
 *   Net P&L are worked out from: the operator's typed figure when one is
 *   saved, else the bot's total.
 */

require("global-jsdom/register");

const { describe, it, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const { learnActiveChain } = require("./helpers/active-chain");
const { indexHtmlDocument } = require("./helpers/index-html");

const WALLET = "0x1111111111111111111111111111111111111111";
const PM = "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2";
const T0 = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const T1 = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";
/** A day well before the clock's, so an APR has time to be worked on. */
const START = "2025-01-01";
const DASH = "—";

let kpi;
let unmanaged;
let paramHelp;
let postReb;
let ilDebug;
let status;
let deposit;
let store;
let fmtUsd;

before(async () => {
  await learnActiveChain();
  kpi = await import("../src/client/web/js/dashboard-data-kpi.js");
  unmanaged = await import("../src/client/web/js/dashboard-unmanaged-apply.js");
  paramHelp = await import("../src/client/web/js/dashboard-param-help.js");
  postReb =
    await import("../src/client/web/js/dashboard-post-rebalance-modal.js");
  ilDebug = await import("../src/client/web/js/dashboard-il-debug.js");
  status = await import("../src/client/web/js/dashboard-data-status.js");
  deposit = await import("../src/client/web/js/dashboard-data-deposit.js");
  store = await import("../src/client/web/js/dashboard-positions-store.js");
  ({ _fmtUsd: fmtUsd } =
    await import("../src/client/web/js/dashboard-fmt-usd.js"));
});

beforeEach(() => {
  document.body.innerHTML = indexHtmlDocument().body.innerHTML;
  localStorage.clear();
  store.posStore.entries.length = 0;
  store.posStore.entries.push({
    positionType: "nft",
    walletAddress: WALLET,
    contractAddress: PM,
    tokenId: "162249",
    token0: T0,
    token1: T1,
    fee: 10000,
  });
  store.posStore.activeIdx = 0;
});

const text = (id) => document.getElementById(id).textContent;

/** A card's figure: its leading text, where `setLeadingText` writes it. */
function lead(id) {
  const el = document.getElementById(id);
  const wrap = el.firstChild?.classList?.contains("9mm-pos-mgr-kpi-val-wrap")
    ? el.firstChild
    : el;
  return wrap.firstChild.textContent;
}

/** A row of the dialog open on screen, by its template key. */
const dialogRow = (key) =>
  document
    .getElementById("9mm-param-help-modal")
    .querySelector(`[data-tpl="${key}"]`).textContent;

describe("a figure the server sends as null", () => {
  it("the Current IL/G shows a dash and no percent, for a managed position", () => {
    kpi._updateCurIL({ pnlSnapshot: { totalIL: null } }, 1000);
    assert.equal(lead("curIL"), DASH);
    assert.equal(text("curILPct"), "", "no 0.00% beside the dash");
  });

  it("the Current IL/G shows a dash and no percent, for an unmanaged one", () => {
    unmanaged._applyCurrentKpis({
      value: 1100,
      feesUsd: 1,
      priceGainLoss: 100,
      netPnl: 101,
      il: null,
      entryValue: 1000,
    });
    assert.equal(lead("curIL"), DASH);
    assert.equal(text("curILPct"), "", "no 0.00% beside the dash");
  });

  it("the Current Net P&L shows a dash, and no percent or APR beside it, though its start date is known", () => {
    kpi._updatePnlHeader(
      {
        pnlSnapshot: { snapshotDateUtc: "2026-12-01" },
        hodlBaseline: { mintDate: START },
      },
      null,
      1000,
    );
    assert.equal(lead("kpiPnl"), DASH);
    assert.ok(document.getElementById("kpiPnl").classList.contains("neu"));
    assert.equal(text("kpiPnlPctVal"), "");
    assert.equal(text("kpiPnlApr"), DASH, "no APR 0.00%");
  });

  it("the Lifetime Net P&L shows a dash, and no percent or APR beside it, though its start date is known", () => {
    kpi._updateNetReturn(
      {
        pnlSnapshot: { currentValue: 1100, lifetimeIL: 0 },
        hodlBaseline: { mintDate: START },
      },
      null,
      1000,
      0,
      100,
      null,
    );
    assert.equal(lead("kpiNet"), DASH);
    assert.ok(document.getElementById("kpiNet").classList.contains("neu"));
    assert.equal(text("kpiNetPct"), "");
    assert.equal(text("kpiNetApr"), DASH, "no APR 0.00%");
  });

  it("the Lifetime P&L dialog shows a dash for the Wallet Residual and for Net P&L", () => {
    kpi._updateNetReturn(
      { pnlSnapshot: { currentValue: 1100, lifetimeIL: 0 } },
      null,
      1000,
      2,
      100,
      null,
    );
    paramHelp.showNetPnlBreakdown();
    assert.equal(dialogRow("residual"), DASH);
    assert.equal(dialogRow("total"), DASH);
    assert.equal(dialogRow("priceChange"), fmtUsd(100), "a known row shows");
  });

  it("the Current P&L dialog shows a dash for Fees Left Over and for Net P&L", () => {
    kpi._applySnapshotKpis(
      {
        pnlSnapshot: {
          currentFeesUsd: 1,
          currentFeesLeftUsd: null,
          currentValue: 1100,
        },
      },
      1000,
    );
    paramHelp.showCurPnlBreakdown();
    assert.equal(dialogRow("feesLeft"), DASH);
    assert.equal(dialogRow("total"), DASH);
    assert.equal(dialogRow("priceChange"), fmtUsd(100), "a known row shows");
  });

  it("the Residual Above Threshold dialog shows a dash for a Wallet Residual with no price", () => {
    postReb._resetPostRebalanceModalState();
    const shown = [];
    const warning = (at, walletResidualUsd) => ({
      k: {
        residualWarning: {
          at,
          walletResidualUsd,
          imbalanceUsd: 3,
          thresholdUsd: 1,
          iterations: 5,
        },
      },
    });
    const show = (states) =>
      postReb.showPostRebalanceWarnings(
        states,
        (_id, _cls, _title, html) => shown.push(html),
        () => "",
      );
    show(warning(1, null));
    show(warning(2, 12.5));
    assert.match(shown[0], /\(its Wallet Residual\): <strong>—<\/strong>/);
    assert.match(
      shown[1],
      /\(its Wallet Residual\): <strong>\$12\.50<\/strong>/,
    );
  });

  it("the Lifetime IL/G popover shows a dash for the Wallet Residual and the LP side it is added to", () => {
    ilDebug.updateILDebugData({
      pnlSnapshot: {
        totalIL: 0,
        lifetimeIL: -2,
        ilInputs: {
          lpValue: 100,
          price0: 1,
          price1: 1,
          residualValueUsd: null,
          cur: { hodlAmount0: 50, hodlAmount1: 50, compoundedRemoved: 0 },
          lt: { hodlAmount0: 50, hodlAmount1: 50 },
        },
      },
    });
    ilDebug.showILDebug("lt");
    const figure = (key) =>
      document
        .getElementById("9mm-il-debug-popover")
        .querySelector(`[data-tpl="${key}"]`).textContent;
    assert.equal(figure("residualValue"), DASH);
    assert.equal(figure("lpPlusResidual"), DASH);
    assert.equal(figure("lpValue"), "$100.00", "a known figure shows");
    ilDebug.dismissILDebug();
  });

  it("the Residual amounts and their tips show a dash while the position's ledger is behind", () => {
    const answer = (snap) => ({
      positionStats: { compositionRatio: 0.5 },
      pnlSnapshot: snap,
    });
    status._updateComposition(
      answer({
        residualAmount0: null,
        residualAmount1: null,
        residualUsd0: null,
        residualUsd1: null,
      }),
    );
    for (const side of ["0", "1"]) {
      assert.equal(text("sResidual" + side), DASH);
      assert.match(
        text("sResidual" + side + "Tip"),
        /^Coins left liquid on the wallet: —\. The position's LP Position Accounting Ledger is behind/,
      );
    }
    status._updateComposition(
      answer({
        residualAmount0: 1.23456,
        residualAmount1: 0,
        residualUsd0: 4.5,
        residualUsd1: 0,
      }),
    );
    assert.equal(text("sResidual0"), "1.235");
    assert.equal(
      text("sResidual0Tip"),
      "Coins left liquid on the wallet; ~ $usd 4.50.",
    );
    assert.equal(text("sResidual1"), "0.000", "nothing is not a dash");
  });
});

describe("the Total Lifetime Deposit line", () => {
  /** A status answer for the active position: its bot total is $5,000. */
  const answer = (snap = {}) => ({
    running: true,
    rebalanceScanComplete: true,
    lifetimeScanComplete: true,
    hodlBaseline: { mintDate: START },
    pnlSnapshot: {
      currentValue: 5200,
      totalLifetimeDeposit: 5000,
      currentFeesUsd: 0,
      totalGas: 0,
      residualValueUsd: 0,
      lifetimeIL: 0,
      ...snap,
    },
  });

  it("shows the deposit the operator typed, the one Net P&L is worked out from, over the bot's total", () => {
    localStorage.setItem(deposit._poolKey("9mm_deposit_pool_"), "4000");
    kpi._updateLifetimeKpis(answer());
    assert.equal(text("lifetimeDepositDisplay"), fmtUsd(4000));
    assert.equal(kpi.getLtBreakdown().deposit, 4000);
    // 5200 - 4000, with no fees, gas or Wallet Residual.
    assert.equal(lead("kpiNet"), fmtUsd(1200));
    assert.match(text("ltDepositPriceInfoText"), /^Manually entered value\./);
  });

  it("shows the bot's total, valued at each amount's own block, when none is typed", () => {
    kpi._updateLifetimeKpis(answer());
    assert.equal(text("lifetimeDepositDisplay"), fmtUsd(5000));
    assert.equal(lead("kpiNet"), fmtUsd(200));
    assert.match(
      text("ltDepositPriceInfoText"),
      /^Valued using the historical price when each amount/,
    );
  });

  it("shows a dash while neither is known", () => {
    kpi._updateLifetimeKpis(answer({ totalLifetimeDeposit: null }));
    assert.equal(text("lifetimeDepositDisplay"), DASH);
    assert.equal(lead("kpiNet"), DASH);
  });
});
