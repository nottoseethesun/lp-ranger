/**
 * @file dashboard-data-kpi.js — KPI calculation and display.
 *
 * Deposit Resolution: Both panels have user-editable deposit fields
 * persisted to localStorage (per-position for Current, per-pool for
 * Lifetime).  Only the Lifetime one is also saved to the server
 * (`initialDepositUsd` in bot-config.json).  The figures use the value
 * the user entered, and the Total Lifetime Deposit line shows the deposit
 * they use (`setLifetimeDepositDisplay`, dashboard-data-kpi-lifetime.js).
 *
 * Lifetime Deposit Resolution (_resolveLifetimeDeposit):
 *  ● The value the user entered for the pool.
 *  ● The bot's total (totalLifetimeDeposit) — Lifetime panel only, never
 *    Current: the money put into the position less the money taken out,
 *    each at its own block, from its LP Position Accounting Ledger.
 *  ● Otherwise null.  There is no fallback to the first closed epoch's
 *    entry value (closedEpochs[0].entryValue) or the current NFT's
 *    baseline (hodlBaseline.entryValue): each counts a single deposit.
 */
import { _fmtUsd } from "./dashboard-fmt-usd.js";
import { g, fmtDateTime, fmtDuration } from "./dashboard-helpers.js";
import { posStore } from "./dashboard-positions-store.js";
import { updateNetBreakdown as _updateNetBreakdown } from "./dashboard-data-kpi-breakdown.js";
import { currentUnclaimedFees as _currentUnclaimedFees } from "./dashboard-data-kpi-fees.js";
import {
  lifetimeNetPnl,
  setLifetimeDepositDisplay as _setDepositDisplay,
} from "./dashboard-data-kpi-lifetime.js";
import {
  loadInitialDeposit,
  loadCurDeposit,
  refreshCurDepositDisplay,
} from "./dashboard-data-deposit.js";
import { setLeadingText as _setLeadingText } from "./dashboard-kpi-dom.js";
import { ltStartDate, toMintTsSeconds } from "./dashboard-date-utils.js";

/** Cached P&L breakdowns for the info dialogs.
 *  `currentFees` is the live unclaimed-fee figure (snap.currentFeesUsd),
 *  which the Lifetime Net P&L adds; `compounded` is the historical
 *  lifetime-compounded total, shown for reference and not added, since
 *  those fees are already inside the current value. */
const _ltBreakdown = {
  currentFees: 0,
  compounded: 0,
  gas: 0,
  priceChange: 0,
  residual: 0,
  total: 0,
  currentValue: 0,
  deposit: 0,
};
const _curBreakdown = {
  fees: 0,
  compounded: 0,
  feesLeft: 0,
  gas: 0,
  priceChange: 0,
  residual: 0,
  total: 0,
  currentValue: 0,
  deposit: 0,
};
/** @returns {typeof _ltBreakdown} */
export function getLtBreakdown() {
  return _ltBreakdown;
}
/** @returns {typeof _curBreakdown} */
export function getCurBreakdown() {
  return _curBreakdown;
}

export function _isDisplayZero(val) {
  return Math.abs(val).toFixed(2) === "0.00";
}
/** Whether a figure is missing: not known, so shown as a dash. */
const _missing = (val) => val === null || val === undefined;

export function _setPctSpan(id, val, deposit) {
  const el = g(id);
  if (!el) return;
  if (_missing(val) || !deposit || deposit <= 0) {
    el.textContent = "";
    return;
  }
  const pct = (val / deposit) * 100,
    r = pct.toFixed(2),
    z = r === "0.00" || r === "-0.00";
  el.textContent = (z ? "" : pct > 0 ? "+" : "") + (z ? "0.00" : r) + "%";
}
export function _setAprSpan(id, val, deposit, firstDate) {
  const el = g(id);
  if (!el) return;
  const sec = firstDate
    ? (Date.now() - new Date(firstDate + "T00:00:00Z").getTime()) / 1000
    : 0;
  if (_missing(val) || !deposit || deposit <= 0 || sec <= 0) {
    el.textContent = "\u2014";
    el.style.color = "";
    return;
  }
  const apr = (val / deposit / (sec / (365.25 * 86400))) * 100;
  if (Math.abs(apr) < 0.005) {
    el.textContent = "APR 0.00%";
    el.style.color = "";
    return;
  }
  const sign = apr > 0 ? "APR " : "APR \u2212";
  el.textContent = sign + Math.abs(apr).toFixed(2) + "%";
  el.style.color = apr > 0 ? "#0f0" : "#f44";
}
export function resetKpis(ids) {
  for (const id of ids) {
    const el = g(id);
    if (!el) continue;
    _setLeadingText(el, "\u2014");
    // Preserve layout classes (e.g. 9mm-pos-mgr-kpi-pct-row) — only swap
    // the pos/neg/neu modifier.  Overwriting el.className drops the flex
    // layout class that spreads the trailing %/APR spans across the row.
    el.classList.remove("pos", "neg");
    el.classList.add("kpi-value", "neu");
  }
}
const _CUR_KPI_IDS = [
  "kpiValue",
  "pnlFees",
  "pnlCompounded",
  "pnlFeesLeft",
  "pnlGas",
  "pnlPrice",
  "curPoolSharePct",
  "curProfit",
  "curIL",
];
export function _resetCurrentKpis() {
  resetKpis(_CUR_KPI_IDS);
  _setDepositDisplay(0);
}
export function setKpiValue(id, val, forceClass) {
  const el = g(id);
  if (!el) return;
  // Preserve layout classes (e.g. 9mm-pos-mgr-kpi-pct-row) — only swap the
  // pos/neg/neu modifier. Overwriting el.className drops the flex layout
  // class that aligns the trailing %/APR spans across the row.
  if (val === null || val === undefined) {
    _setLeadingText(el, "\u2014");
    el.classList.remove("pos", "neg");
    el.classList.add("kpi-value", "neu");
    return;
  }
  const cls =
    forceClass || (_isDisplayZero(val) ? "neu" : val > 0 ? "pos" : "neg");
  _setLeadingText(el, _fmtUsd(val));
  el.classList.remove("pos", "neg", "neu");
  el.classList.add("kpi-value", cls);
}
/**
 * Draw the Current panel's Percent of $usd Value of Entire Pool: Current
 * Value over the value of every coin in the pool, as the bot works it out
 * (`readPoolShares`, src/bot/pool-share.js). A share too small for two
 * decimals reads "< 0.01%", as Gas reads "< $0.01". It is neither a gain
 * nor a loss, so it keeps the white it has in the page.
 * @param {number|null|undefined} pct  In percent. Null while either token
 *   has no price, undefined when the pool's coins could not be read: each
 *   shows a dash.
 */
export function setPoolSharePct(pct) {
  const el = g("curPoolSharePct");
  if (!el) return;
  if (_missing(pct)) el.textContent = "\u2014";
  else if (pct > 0 && pct < 0.01) el.textContent = "<\u00A00.01%";
  else el.textContent = pct.toFixed(2) + "%";
}
/**
 * Draw the Current panel's Net P&L card: the figure, its percent of the
 * deposit, its APR since the NFT's mint, and the dates it runs between.
 * A figure that is not known shows a dash with no percent or APR. Before
 * the first P&L snapshot, a managed position's card says it is waiting
 * for one.
 * @param {object} d  The status answer.
 * @param {number|null} total  Net P&L for this position
 *   (`_resolveKpiTotals`).
 * @param {number} curDeposit  Initial Deposit for This LP.
 */
export function _updatePnlHeader(d, total, curDeposit) {
  const pnl = g("kpiPnl"),
    pnlSub = g("kpiPnlPct");
  if (d.pnlSnapshot) {
    _setLeadingText(pnl, _fmtUsd(total));
    pnl.className =
      "kpi-value 9mm-pos-mgr-kpi-pct-row " +
      (total === null || _isDisplayZero(total)
        ? "neu"
        : total > 0
          ? "pos"
          : "neg");
    _setPctSpan("kpiPnlPctVal", total, curDeposit);
    const posStart = d.hodlBaseline?.mintDate || null;
    _setAprSpan("kpiPnlApr", total, curDeposit, posStart);
    if (posStart) {
      pnlSub.textContent =
        fmtDateTime(posStart + "T00:00:00Z", { dateOnly: true }) +
        " \u2192 " +
        fmtDateTime(d.pnlSnapshot.snapshotDateUtc + "T00:00:00Z", {
          dateOnly: true,
        });
    } else pnlSub.textContent = "cumulative";
  } else if (d.running) {
    pnlSub.textContent = "Awaiting First P\u0026L Snapshot";
  }
}
export function _updateCurIL(d, deposit) {
  const raw = d.pnlSnapshot ? d.pnlSnapshot.totalIL : undefined;
  const el = g("curIL");
  if (el) {
    if (raw === null || raw === undefined) {
      _setLeadingText(el, "\u2014");
      el.className = "kpi-value 9mm-pos-mgr-kpi-pct-row neu";
    } else {
      _setLeadingText(el, _fmtUsd(raw));
      el.className =
        "kpi-value 9mm-pos-mgr-kpi-pct-row " +
        (_isDisplayZero(raw) ? "neu" : raw > 0 ? "pos" : "neg");
    }
  }
  _setPctSpan("curILPct", raw, deposit);
}
export function _updatePosDuration(d) {
  const el = g("kpiPosDuration");
  if (!el) return;
  /*- Try numeric/ISO mint timestamps first via toMintTsSeconds; fall back
      to the YYYY-MM-DD mintDate for older positions that have no exact
      mint timestamp.  Both Unix-seconds and ISO-string shapes appear in
      live .bot-config.json files (see dashboard-date-utils.js). */
  const mtRaw = d.positionMintTimestamp || d.hodlBaseline?.mintTimestamp;
  let ms;
  let label;
  const ts = toMintTsSeconds(mtRaw);
  if (ts) {
    ms = Date.now() - ts * 1000;
    label = ts * 1000;
  } else if (d.hodlBaseline?.mintDate) {
    ms =
      Date.now() - new Date(d.hodlBaseline.mintDate + "T00:00:00Z").getTime();
    label = d.hodlBaseline.mintDate;
  } else {
    el.textContent = "\u2014";
    return;
  }
  el.textContent =
    ms > 0
      ? "Active: " + fmtDuration(ms) + " \u00B7 Minted: " + fmtDateTime(label)
      : "";
}
/**
 * Draw the Current panel's figures for a managed position from its P&L
 * snapshot: Current Value, the fee rows, Gas, Price Gain/Loss, the IL/G,
 * the position's age and Profit, and keep the parts the Net P&L dialog
 * explains (`getCurBreakdown`). Fees Left Over that is not known leaves
 * Profit and Net P&L with no figure. Percent of $usd Value of Entire Pool
 * comes from the same poll's `positionStats`.
 * @param {object} d  The status answer, with its `pnlSnapshot`.
 * @param {number} deposit  Initial Deposit for This LP.
 */
export function _applySnapshotKpis(d, deposit) {
  const ep = d.pnlSnapshot.liveEpoch,
    cv = d.pnlSnapshot.currentValue || 0;
  const val = g("kpiValue");
  if (val) val.textContent = _fmtUsd(cv);
  const curCompounded = d.pnlSnapshot.currentCompoundedUsd || 0;
  /*- Unclaimed only. The Fees Compounded row below reports what has
   *  already been swept back in, and the two are shown as separate rows
   *  and summed into Profit — so anything counted in both is counted
   *  twice. */
  const curFees = _currentUnclaimedFees(d, curCompounded);
  setKpiValue("pnlFees", curFees);
  setKpiValue("pnlCompounded", curCompounded > 0 ? curCompounded : null);
  /*- The fees this NFT's compounds collected and could not put back,
   *  waiting in the wallet: in neither row above, nor in the IL/G, so
   *  Profit adds them here, and Net P&L below. None while the position's
   *  ledger is behind, and then no Profit or Net P&L either. */
  const curLeft = d.pnlSnapshot.currentFeesLeftUsd ?? null;
  setKpiValue("pnlFeesLeft", curLeft > 0 ? curLeft : null);
  /*-
   *  Prefer the per-NFT chain-scanned `currentGasUsd` (mint + standalone
   *  compound gas for the current NFT) over the per-epoch tracker sum so
   *  Managed and Unmanaged Current panels report the same Gas figure.
   *  Falls back to liveEpoch.gas when the per-NFT cache hasn't been
   *  populated yet (first poll after a fresh start).
   */
  const curGas =
    d.pnlSnapshot.currentGasUsd !== undefined
      ? d.pnlSnapshot.currentGasUsd || 0
      : ep
        ? ep.gas || 0
        : 0;
  _renderPnlGas(curGas);
  const curPc = deposit > 0 ? cv - deposit : 0;
  setKpiValue("pnlPrice", curPc);
  setPoolSharePct(d.positionStats?.poolShareUsdPct);
  Object.assign(_curBreakdown, {
    fees: curFees,
    compounded: curCompounded,
    feesLeft: curLeft,
    gas: curGas,
    priceChange: curPc,
    /*- No subtraction: `curFees` is unclaimed only, and the compounded
     *  part is already inside `currentValue`, which `curPc` measures. The
     *  fees left in the wallet are outside it (`_resolveKpiTotals`). */
    total: curLeft === null ? null : curPc + curFees + curLeft,
    currentValue: cv,
    deposit,
  });
  _updateCurIL(d, deposit);
  _updatePosDuration(d);
  /*-
   *  Compounded fees are added, not subtracted: they are real earnings,
   *  and `totalIL` does not carry them (see `_computeIL` in
   *  src/bot/bot-pnl-il.js). Same shape as the Lifetime figure.
   */
  _setProfitKpi(
    "curProfit",
    curLeft === null ? null : curFees + curCompounded + curLeft,
    curGas,
    d.pnlSnapshot.totalIL,
  );
}
export function _botDetectedDeposit(d) {
  return d.initialDepositUsd > 0
    ? d.initialDepositUsd
    : d.hodlBaseline?.entryValue > 0
      ? d.hodlBaseline.entryValue
      : d.pnlSnapshot?.initialDeposit || 0;
}
/**
 * Resolve lifetime deposit: user override → the bot's figure → null.
 *
 * Returns null when the bot sends no Total Lifetime Deposit above zero
 * (the position's LP Position Accounting Ledger is behind, or an amount
 * in it has no price yet) AND no user override is set. The Total
 * Lifetime Deposit line then shows a dash, and so do Price Change and
 * Net P&L, rather than falling back to closedEpochs[0].entryValue or
 * hodlBaseline.entryValue, which capture only the first NFT's mint and
 * would under-report the money put in and inflate Lifetime P&L.
 *
 * A poll that finds the ledger behind asks for a scan pass, which builds
 * it (src/bot/bot-pnl-updater.js), so the figure comes back without a
 * reload.
 */
export function _resolveLifetimeDeposit(d) {
  const user = loadInitialDeposit();
  if (user > 0) return user; // manual override
  const scanTotal = d.pnlSnapshot?.totalLifetimeDeposit;
  return scanTotal > 0 ? scanTotal : null;
}

export function _resolveCurDeposit(d) {
  const saved = loadCurDeposit();
  if (saved > 0) return saved;
  return d._hasPositionData ? _detectedCurDeposit(d) : 0;
}
/**
 * Initial Deposit for This LP as the bot detects it: the coins the NFT
 * was minted with, at its mint's prices (at the prices when the bot
 * started, where those are missing), and the wallet's coins its
 * compounds took in beyond their fees, each at its compound's prices
 * (`currentDepositAddedUsd`, src/bot/current-lp-deposit.js).
 */
function _detectedCurDeposit(d) {
  const bl = d.hodlBaseline?.entryValue || 0;
  const minted = bl > 0 ? bl : d.pnlSnapshot?.liveEpoch?.entryValue || 0;
  return minted > 0 ? minted + (d.pnlSnapshot?.currentDepositAddedUsd || 0) : 0;
}
export function _priceChangePnl(d, deposit) {
  if (!d.pnlSnapshot || deposit <= 0) return 0;
  // currentValue is LP-only; the position's coins in the wallet are its
  // Wallet Residual, which Lifetime Net P&L adds apart, so they don't
  // belong here.
  const cv = d.pnlSnapshot.currentValue || 0;
  return cv - deposit;
}
export function _resolveKpiTotals(d) {
  /*-
   *  The fees still unclaimed in the position: the live reading, or the
   *  open period's fees before the first one arrives.
   */
  const ltCurrentFees =
    d.pnlSnapshot?.currentFeesUsd ?? d.pnlSnapshot?.liveEpoch?.fees ?? 0;
  const curDep = _resolveCurDeposit(d);
  const ltDep = _resolveLifetimeDeposit(d);
  /*- No Lifetime Price Change while Total Lifetime Deposit is not known:
   *  the position's ledger is behind, or one of its figures has no price
   *  yet, and the operator typed none. */
  const curPc = _priceChangePnl(d, curDep),
    ltPc = ltDep === null ? null : _priceChangePnl(d, ltDep);
  const curCompounded = d.pnlSnapshot?.currentCompoundedUsd || 0;
  const ltGas = d.pnlSnapshot?.totalGas || 0;
  /*- The Wallet Residual: the position's own coins in the wallet, from
   *  its LP Position Accounting Ledger, value it still holds outside the
   *  LP, so Lifetime Net P&L adds it; Price Change is LP-only by design
   *  (see _priceChangePnl). None while the ledger is behind, and then no
   *  Lifetime Net P&L either. */
  const ltResidual = d.pnlSnapshot?.residualValueUsd ?? null;
  /*- The fees this NFT's compounds left in the wallet: earned, and not
   *  inside `currentValue` until a later compound sweeps them in, when
   *  the deposit counts them among the coins it took (`curDep`), so they
   *  count once either way. None while the position's ledger is behind,
   *  and then no Net P&L either. */
  const curLeft = d.pnlSnapshot?.currentFeesLeftUsd ?? null;
  return {
    /*- Unclaimed fees only. Compounded ones are already inside
     *  `currentValue`, which `curPc` measures, so adding them here would
     *  count them twice — see `_currentUnclaimedFees`. */
    curTotal:
      curLeft === null
        ? null
        : curPc + _currentUnclaimedFees(d, curCompounded) + curLeft,
    ltTotal: lifetimeNetPnl({
      priceChange: ltPc,
      currentFees: ltCurrentFees,
      gas: ltGas,
      residual: ltResidual,
    }),
    curDep,
    ltDep,
    ltCurrentFees,
    ltPriceChange: ltPc,
    ltResidual,
  };
}
export function _updateLifetimeKpis(d) {
  /*- Gate lifetime rendering on BOTH scan flags.  The existing Syncing
   *  badge + top-panel blur (driven by `_syncStatus` in dashboard-data.js)
   *  is the single source of truth for "data not ready"; bailing out
   *  here keeps half-rendered values from landing on screen.  Server
   *  sets `lifetimeScanComplete = true` only when the bot's lifetime
   *  scan succeeds AND the position's LP Position Accounting Ledger can
   *  give its Lifetime figures. */
  if (
    !posStore.getActive() ||
    !d.pnlSnapshot ||
    (d.running && (!d.rebalanceScanComplete || !d.lifetimeScanComplete))
  )
    return;
  const t = _resolveKpiTotals(d);
  _updateNetReturn(
    d,
    t.ltTotal,
    t.ltDep,
    t.ltCurrentFees,
    t.ltPriceChange,
    t.ltResidual,
  );
  _setDepositDisplay(t.ltDep, d.pnlSnapshot?.depositUsedFallback);
}
/*- Render Current-panel Gas with the dust-friendly "< $0.01" label
 *  for sub-cent values. Shared by managed (_applySnapshotKpis) and
 *  unmanaged (_applyUnmanagedSnapshotOverlay). */
function _renderPnlGas(curGas) {
  if (curGas > 0 && curGas < 0.01) {
    const el = g("pnlGas");
    if (el) {
      el.textContent = "< $0.01";
      el.className = el.className.replace(/\b(pos|neg|neu)\b/g, "").trim();
      el.classList.add("neg");
    }
    return;
  }
  setKpiValue("pnlGas", curGas > 0 ? curGas : null, "neg");
}

/*- Unmanaged: phase 1 (_applyCurrentKpis) populates value/fees/price
 *  but doesn't touch Fees Compounded, Fees Left Over or Gas — those come
 *  from phase 2 and would otherwise render as dash. Fees Left Over shows
 *  a dash all the same: without the LP Position Accounting Ledger only a
 *  managed position has, which of those fees later left the position is
 *  not known (`_currentPnl`, src/bot/position-details-quick.js).
 *  Both currentCompoundedUsd and currentGasUsd are computed by the
 *  unmanaged scan from chain (mint TX + standalone compound TXs at
 *  current native price), independent of any prior Manage cycle.
 *
 *  Profit shows no figure: it needs LP
 *  Ranger's record of each compound, which fees it put back and which it
 *  left in the wallet, and that record is kept only while LP Ranger
 *  manages the position. Dashed on every answer, so a figure from before
 *  Stop Managing does not stay on screen. */
export function _applyUnmanagedSnapshotOverlay(d) {
  const profit = g("curProfit");
  if (profit) _dashProfitKpi(profit);
  if (!d.pnlSnapshot) return;
  const curComp = d.pnlSnapshot.currentCompoundedUsd || 0;
  setKpiValue("pnlCompounded", curComp > 0 ? curComp : null);
  const curLeft = d.pnlSnapshot.currentFeesLeftUsd || 0;
  setKpiValue("pnlFeesLeft", curLeft > 0 ? curLeft : null);
  _renderPnlGas(d.pnlSnapshot.currentGasUsd || 0);
}

export function _updateKpis(d) {
  if (!posStore.getActive()) return;
  const t = _resolveKpiTotals(d);
  // Current-epoch KPIs: only for managed (unmanaged sets these via quick details)
  if (d.running) {
    _updatePnlHeader(d, t.curTotal, t.curDep);
    if (d.pnlSnapshot) _applySnapshotKpis(d, t.curDep);
    else _resetCurrentKpis();
  } else _applyUnmanagedSnapshotOverlay(d);
  // Lifetime + deposit: for both managed and unmanaged
  if (d.pnlSnapshot && (!d.running || d.rebalanceScanComplete)) {
    _updateNetReturn(
      d,
      t.ltTotal,
      t.ltDep,
      t.ltCurrentFees,
      t.ltPriceChange,
      t.ltResidual,
    );
    _setDepositDisplay(t.ltDep, d.pnlSnapshot?.depositUsedFallback);
  }
  /*- Historical prices found if hodlBaseline.entryValue > 0, else the
   *  minted coins are at the prices when the bot started; and a compound
   *  whose own prices are missing is valued at today's. */
  const histOk =
    d.hodlBaseline?.entryValue > 0 &&
    d.pnlSnapshot?.currentDepositAddedFallback !== true;
  refreshCurDepositDisplay(_detectedCurDeposit(d), !histOk);
}
/** A Profit card with no figure: a dash, coloured as neither gain nor loss. */
function _dashProfitKpi(el) {
  _setLeadingText(el, "\u2014");
  el.className = "kpi-value 9mm-pos-mgr-kpi-pct-row neu";
}
export function _setProfitKpi(id, fees, gas, ilg) {
  const el = g(id);
  if (!el) return;
  if (ilg === null || ilg === undefined || fees === null) {
    _dashProfitKpi(el);
    return;
  }
  const p = (fees || 0) - (gas || 0) + ilg;
  _setLeadingText(el, _fmtUsd(p));
  el.className =
    "kpi-value 9mm-pos-mgr-kpi-pct-row " +
    (_isDisplayZero(p) ? "neu" : p > 0 ? "pos" : "neg");
}
export function _updateIL(d, ltDeposit) {
  /*- The Lifetime IL/G alone: none while the position's ledger is behind,
   *  never the Current one in its place. */
  const il = d.pnlSnapshot ? (d.pnlSnapshot.lifetimeIL ?? null) : null;
  const ilEl = g("netIL");
  if (!ilEl || !d.pnlSnapshot) return il;
  if (il === null) {
    _setLeadingText(ilEl, "\u2014");
    ilEl.className = "kpi-value 9mm-pos-mgr-kpi-pct-row neu";
  } else {
    _setLeadingText(ilEl, _fmtUsd(il));
    ilEl.className =
      "kpi-value 9mm-pos-mgr-kpi-pct-row " +
      (_isDisplayZero(il) ? "neu" : il > 0 ? "pos" : "neg");
  }
  _setPctSpan("netILPct", il, ltDeposit);
  _setAprSpan("netILApr", il, ltDeposit, ltStartDate(d));
  return il;
}
/**
 * Draw the Lifetime panel's breakdown rows and cache them for the info
 * dialog.
 *
 * `totalCompoundedUsd` arrives null while the chain has yet to be
 * classified, and is passed through as null so the row draws an em-dash.
 * A $0.00 there would read as "this position compounded nothing", which
 * is a different fact and one the app does not yet know.
 *
 * The Wallet Residual, Price Change and the total arrive null while the
 * position's ledger is behind, or Total Lifetime Deposit is not known,
 * and are drawn as dashes, here and in the info dialog.
 *
 * @param {object} d           Status payload.
 * @param {number|null} total  Lifetime net P&L.
 * @param {number|null} ltDeposit  Total lifetime deposit.
 * @param {object} parts       The remaining lifetime figures.
 */
function _renderLtBreakdown(d, total, ltDeposit, parts) {
  const ltCompounded = d.pnlSnapshot?.totalCompoundedUsd ?? null;
  const ltGas2 = d.pnlSnapshot?.totalGas || 0;
  const resid = parts.ltResidual;
  _updateNetBreakdown(parts.ltPriceChange, ltGas2, resid, ltCompounded);
  _setLtCurrentValue(d);
  // currentValue is LP-only; residuals are tracked separately.
  const cv = d.pnlSnapshot.currentValue || 0;
  Object.assign(_ltBreakdown, {
    currentFees: parts.ltCurrentFees,
    /*- The dialog explains the summation, where an unknown figure
     *  contributes nothing — so zero here, even though the row above
     *  draws a dash. */
    compounded: ltCompounded ?? 0,
    gas: ltGas2,
    priceChange: parts.ltPriceChange,
    residual: resid,
    total,
    currentValue: cv,
    deposit: ltDeposit,
  });
}

/**
 * Draw the Lifetime panel's Net P&L card, its percent and APR since the
 * Lifetime start, the days it covers, the breakdown rows, and the
 * Lifetime IL/G and Profit, and keep the parts the Lifetime dialog
 * explains (`getLtBreakdown`). A figure that is not known shows a dash
 * with no percent or APR.
 * @param {object} d  The status answer.
 * @param {number|null} total  Lifetime Net P&L (`lifetimeNetPnl`).
 * @param {number|null} ltDeposit  The deposit it is worked out from.
 * @param {number} ltCurrentFees  The fees still unclaimed in the
 *   position.
 * @param {number|null} ltPriceChange  Current Value less that deposit.
 * @param {number|null} ltResidual  The position's Wallet Residual.
 */
export function _updateNetReturn(
  d,
  total,
  ltDeposit,
  ltCurrentFees,
  ltPriceChange,
  ltResidual,
) {
  const net = g("kpiNet");
  if (d.pnlSnapshot) {
    _setLeadingText(net, _fmtUsd(total));
    net.className =
      "kpi-value 9mm-pos-mgr-kpi-pct-row " +
      (_missing(total) || _isDisplayZero(total)
        ? "neu"
        : total > 0
          ? "pos"
          : "neg");
    _setPctSpan("kpiNetPct", total, ltDeposit);
    _setAprSpan("kpiNetApr", total, ltDeposit, ltStartDate(d));
    const _ll = g("ltPnlLabel"),
      _sd = ltStartDate(d);
    if (_ll)
      _ll.textContent = _sd
        ? "Net Profit and Loss Return Over " +
          (
            (Date.now() - new Date(_sd + "T00:00:00Z").getTime()) /
            86400000
          ).toFixed(2) +
          " Days"
        : "Net Profit and Loss Return";
    _renderLtBreakdown(d, total, ltDeposit, {
      ltCurrentFees,
      ltPriceChange,
      ltResidual,
    });
  }
  const il = _updateIL(d, ltDeposit);
  const ltComp = d.pnlSnapshot?.totalCompoundedUsd || 0;
  /*- Profit = Current Fees + Fees Compounded − Gas +/− IL/G. */
  _setProfitKpi(
    "ltProfit",
    ltCurrentFees + ltComp,
    d.pnlSnapshot?.totalGas || 0,
    il,
  );
}
function _setLtCurrentValue(d) {
  const el = g("ltCurrentValue");
  if (!el) return;
  // currentValue is LP-only; residuals are tracked separately.
  const cv = d.pnlSnapshot.currentValue || 0;
  el.textContent = _fmtUsd(cv);
}
