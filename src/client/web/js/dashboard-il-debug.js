/**
 * @file dashboard-il-debug.js
 * @description IL/G (Impermanent Loss/Gain) debug popover for the LP
 * Ranger dashboard.  Shows the actual values used in the HODL
 * comparison calculation so the user can verify the IL/G result.
 *
 * The IL formulas (`ilFigures` in src/bot/bot-pnl-il.js, which calls
 * `computeHodlIL` in src/bot/il-calculator.js):
 *   hodlValue = hodlAmount0 × currentPrice0 + hodlAmount1 × currentPrice1
 *   IL = (lpValue − compounded + residual) − hodlValue
 * `compounded` is the fees compounded into the liquidity, priced now;
 * `residual` is the Wallet Residual, which only the Lifetime figure
 * counts.
 *
 * Two IL values are shown:
 *   - **Current position** (totalIL): uses baseline deposited amounts from
 *     the IncreaseLiquidity event on the current NFT's mint TX, plus the
 *     wallet's coins its compounds took in since, and counts no coin in
 *     the wallet (src/bot/bot-pnl-il.js), so it shows no Wallet Residual.
 *   - **Lifetime** (lifetimeIL): uses the deposited amounts of the whole
 *     rebalance chain, from its first mint on, and credits the Wallet
 *     Residual to the LP side.
 *
 * The amounts arrive in `ilInputs` already summed, so the popover shows
 * the coins each figure was measured against.
 *
 * Depends on: dashboard-helpers.js (cloneTpl),
 * dashboard-events-manage.js (reapplyPrivacyBlur).
 */

import { cloneTpl } from "./dashboard-helpers.js";
import { reapplyPrivacyBlur } from "./dashboard-events-manage.js";

/*- Build a label DOM containing a token symbol wrapped in the shared
 *  ellipsize utility span (see `.9mm-pos-mgr-ellipsize` in
 *  9mm-pos-mgr.css — defaults to `max-width: 11ch`).  Sets the
 *  target `<td>`'s contents to `[before][<span>tok</span>][after]`.
 *  Passing an empty string for `before` or `after` omits the
 *  corresponding text node.
 *  Built with DOM calls, not innerHTML, and a utility CSS class, not a
 *  per-usage class or a JS ellipsize function. */
function _setTokLabel(frag, key, before, tok, after) {
  const el = frag.querySelector(`[data-tpl="${key}"]`);
  if (!el) return;
  el.replaceChildren();
  if (before !== "") el.appendChild(document.createTextNode(before));
  const span = document.createElement("span");
  span.className = "9mm-pos-mgr-ellipsize";
  span.textContent = tok;
  el.appendChild(span);
  if (after !== "") el.appendChild(document.createTextNode(after));
}

/*-
 *  The figures the popover shows: the IL/G inputs of the position on
 *  screen, as its answer brought them. Null until that answer arrives,
 *  and again from the moment another position comes on screen.
 */
let _lastData = null;
let _posStore = null;

/**
 * Keep the IL/G figures the answer about the position on screen brought,
 * for the popover: each status poll of a managed position
 * (dashboard-data.js), or an unmanaged position's details when they
 * carry a baseline (dashboard-unmanaged-apply.js).
 * @param {object} data  The answer, with its `pnlSnapshot` and
 *   `positionStats`.
 * @param {object} [posStore]  Position store (for token symbols).
 */
export function updateILDebugData(data, posStore) {
  _lastData = data;
  if (posStore) _posStore = posStore;
}

/**
 * Close the popover and forget its figures, as another position comes on
 * screen: both belong to the position leaving. The next position's
 * figures arrive with its own answer, and one whose answer brings none
 * opens no popover.
 */
export function forgetILDebugData() {
  dismissILDebug();
  _lastData = null;
}

/** Format a number for display (up to 6 decimals, trim trailing zeros). */
function _fmt(v, decimals = 6) {
  if (v === null || v === undefined) return "\u2014";
  return Number(v)
    .toFixed(decimals)
    .replace(/\.?0+$/, "");
}

/**
 * Format a USD value to the cent. Below one cent, scientific notation to
 * four significant digits, trailing zeros dropped, so a coin priced in
 * billionths of a dollar still fits its row.
 */
function _usd(v) {
  if (v === null || v === undefined) return "\u2014";
  const abs = Math.abs(v);
  const figure =
    abs > 0 && abs < 0.01
      ? abs.toExponential(3).replace(/\.?0+e/, "e")
      : abs.toFixed(2);
  return (v < 0 ? "-" : "") + "$" + figure;
}

/** Format USD to nearest hundredth of a cent (4 decimal places). */
function _usdPrecise(v) {
  if (v === null || v === undefined) return "\u2014";
  const abs = Math.abs(v);
  return (v < 0 ? "-" : "") + "$" + abs.toFixed(4);
}

/** Format a percentage with 2 decimals; em-dash for invalid. */
function _pct(now, hodl) {
  if (!Number.isFinite(now) || !Number.isFinite(hodl) || hodl <= 0)
    return "\u2014";
  return (100 * (now / hodl)).toFixed(2) + "%";
}

/**
 * Build the "Coin Count: Now vs <baseline>" comparison block. Shows current
 * LP token amounts and what percentage they represent of the baseline
 * (Initial Deposit for the current NFT, or HODL for lifetime). Marked off by
 * a subtle gray divider line above and below.
 *
 * @param {number} now0       Current LP amount of token0.
 * @param {number} now1       Current LP amount of token1.
 * @param {number} base0      Baseline deposited amount of token0.
 * @param {number} base1      Baseline deposited amount of token1.
 * @param {string} t0sym      Token0 symbol.
 * @param {string} t1sym      Token1 symbol.
 * @param {string} baseLabel  Baseline label ("HODL" or "Initial Deposit for This LP").
 * @returns {DocumentFragment|null} The block; null when the current amounts
 *   are not numbers or the template is missing.
 */
function _buildNowVsHodl(now0, now1, base0, base1, t0sym, t1sym, baseLabel) {
  if (!Number.isFinite(now0) || !Number.isFinite(now1)) return null;
  const frag = cloneTpl("tplIlDebugNowVsHodl");
  if (!frag) return null;
  const set = (key, val) => {
    const el = frag.querySelector(`[data-tpl="${key}"]`);
    if (el) el.textContent = val;
  };
  set("heading", "Coin Count: Now vs " + baseLabel);
  _setTokLabel(frag, "lblNow0", "Now ", t0sym, "");
  set("now0", _fmt(now0));
  _setTokLabel(frag, "lblBase0", baseLabel + " ", t0sym, "");
  set("base0", _fmt(base0));
  _setTokLabel(frag, "lblRatio0", "", t0sym, " Now / " + baseLabel);
  set("ratio0", _pct(now0, base0));
  _setTokLabel(frag, "lblNow1", "Now ", t1sym, "");
  set("now1", _fmt(now1));
  _setTokLabel(frag, "lblBase1", baseLabel + " ", t1sym, "");
  set("base1", _fmt(base1));
  _setTokLabel(frag, "lblRatio1", "", t1sym, " Now / " + baseLabel);
  set("ratio1", _pct(now1, base1));
  return frag;
}

/**
 * Build the HTML content for one IL calculation section.
 * @param {string} label       Section heading.
 * @param {object} inputs      { hodlAmount0, hodlAmount1 } for this section.
 * @param {number} lpValue     Current LP position value (USD).
 * @param {number} price0      Current token0 USD price.
 * @param {number} price1      Current token1 USD price.
 * @param {number|null} ilResult  Computed IL value.
 * @param {string} t0sym       Token0 symbol.
 * @param {string} t1sym       Token1 symbol.
 * @returns {DocumentFragment|null} The section; null when the template is
 *   missing.
 */
/*- One-line explanatory blurb shown directly below the heading.  It
 *  covers only the Lifetime IL/G case; the Current Position IL/G section
 *  keeps the heading-only layout. */
const _LIFETIME_IL_BLURB =
  "Lifetime Impermanent Gain/Loss tells you how much you've gained or " +
  "lost by putting your coins in this Liquidity Position, as compared " +
  'to just holding them ("hodl") instead.';

/** Reveal + populate the blurb slot when rendering the Lifetime section.
 *  Extracted from `_buildSection` to keep its complexity under the cap. */
function _applyLifetimeBlurb(frag) {
  const blurbEl = frag.querySelector('[data-tpl="blurb"]');
  if (!blurbEl) return;
  blurbEl.textContent = _LIFETIME_IL_BLURB;
  blurbEl.hidden = false;
}

/*- The Current Position IL/G counts no coin in the wallet, so that it
 *  compares evenly (src/bot/bot-pnl-il.js): its section shows no Wallet
 *  Residual row, and its labels leave the residual out. */
function _applyCurrentLabels(frag) {
  const row = frag.querySelector('[data-tpl="residualRow"]');
  if (row) row.hidden = true;
  const lp = frag.querySelector('[data-tpl="lblLpSide"]');
  if (lp) lp.textContent = "LP Value − Compounded";
  const result = frag.querySelector('[data-tpl="lblResult"]');
  if (result) result.textContent = "IL/G ((LP − Compounded) − HODL)";
}

/** Compute the derived display values for a single IL section, apart
 *  from `_buildSection`, which keeps that function's complexity under
 *  the 17 cap. The Wallet Residual, and the LP side it is added to, are
 *  null while the position's LP Position Accounting Ledger is behind,
 *  shown as dashes. */
function _ilSectionVals(inputs, lpValue, price0, price1, residualValueUsd) {
  const a0 = inputs?.hodlAmount0,
    a1 = inputs?.hodlAmount1;
  const hasData = a0 > 0 || a1 > 0;
  const hodlValue = hasData ? a0 * price0 + a1 * price1 : 0;
  const rUsd =
    typeof residualValueUsd === "number" && Number.isFinite(residualValueUsd)
      ? residualValueUsd
      : null;
  /*-
   *  Compounded fees are taken out of the LP side: they are earnings,
   *  not divergence, and Profit counts them separately. See `_computeIL`
   *  in src/bot/bot-pnl-il.js.
   */
  const comp = Number(inputs?.compoundedRemoved) || 0;
  return {
    a0,
    a1,
    hasData,
    hodlValue,
    rUsd,
    comp,
    lpPlusResidual: rUsd === null ? null : lpValue - comp + rUsd,
  };
}

function _buildSection(
  label,
  inputs,
  lpValue,
  price0,
  price1,
  ilResult,
  t0sym,
  t1sym,
  residualValueUsd,
  isLifetime,
) {
  const v = _ilSectionVals(inputs, lpValue, price0, price1, residualValueUsd);
  const d = "\u2014";
  const frag = cloneTpl("tplIlDebugSection");
  if (!frag) return null;
  const set = (key, val) => {
    const el = frag.querySelector(`[data-tpl="${key}"]`);
    if (el) el.textContent = val;
  };
  set("heading", label);
  if (isLifetime) _applyLifetimeBlurb(frag);
  else _applyCurrentLabels(frag);
  set("lpValue", _usd(lpValue));
  set("residualValue", _usd(v.rUsd));
  set("compoundedRemoved", _usd(v.comp));
  set("lpPlusResidual", _usd(v.lpPlusResidual));
  _setTokLabel(frag, "lblA0", "HODL ", t0sym, " deposited");
  set("a0", v.hasData ? _fmt(v.a0) : d);
  _setTokLabel(frag, "lblA1", "HODL ", t1sym, " deposited");
  set("a1", v.hasData ? _fmt(v.a1) : d);
  _setTokLabel(frag, "lblP0", "Current ", t0sym, " price");
  set("p0", v.hasData ? _usd(price0) : d);
  _setTokLabel(frag, "lblP1", "Current ", t1sym, " price");
  set("p1", v.hasData ? _usd(price1) : d);
  set("hodlValue", v.hasData ? _usd(v.hodlValue) : d);
  const ilCell = frag.querySelector('[data-tpl="ilResult"]');
  if (ilCell) {
    ilCell.textContent = v.hasData
      ? (ilResult > 0 ? "+" : "") + _usdPrecise(ilResult)
      : d;
    if (ilResult > 0) ilCell.className = "kpi-value pos";
    else if (ilResult < 0) ilCell.className = "kpi-value neg";
  }
  return frag;
}

/** Resolve token symbols from posStore (has symbols) or activePosition (addresses only). */
function _tokenSymbols() {
  const p = _posStore?.getActive();
  const a = _lastData?.activePosition;
  return {
    t0:
      p?.token0Symbol || a?.token0Symbol || a?.token0?.slice(0, 6) || "Token0",
    t1:
      p?.token1Symbol || a?.token1Symbol || a?.token1?.slice(0, 6) || "Token1",
  };
}

/**
 * Show the IL debug popover, a dialog centred over the dimmed page.
 * Nothing is shown when the position's answer carries no
 * `pnlSnapshot.ilInputs`.
 * @param {'cur'|'lt'} panel  Which panel's icon was clicked.
 */
export function showILDebug(panel) {
  dismissILDebug();
  const snap = _lastData?.pnlSnapshot;
  const inputs = snap?.ilInputs;
  if (!inputs) return;

  const { t0: t0sym, t1: t1sym } = _tokenSymbols();
  const isCur = panel === "cur";
  const sectionInputs = isCur ? inputs.cur : inputs.lt;
  const ilResult = isCur ? snap.totalIL : snap.lifetimeIL;
  const label = isCur ? "Current Position IL/G" : "Lifetime IL/G";

  const ps = _lastData?.positionStats;
  const now0 = ps?.balance0 !== undefined ? Number(ps.balance0) : NaN;
  const now1 = ps?.balance1 !== undefined ? Number(ps.balance1) : NaN;
  const baseLabel = isCur ? "Initial Deposit for This LP" : "HODL";
  const nowVsHodl = _buildNowVsHodl(
    now0,
    now1,
    sectionInputs?.hodlAmount0,
    sectionInputs?.hodlAmount1,
    t0sym,
    t1sym,
    baseLabel,
  );

  const el = document.createElement("div");
  el.className = "9mm-pos-mgr-il-popover";
  el.id = "9mm-il-debug-popover";
  const frag = _buildPopoverFrag({
    isCur,
    label,
    sectionInputs,
    inputs,
    ilResult,
    t0sym,
    t1sym,
    nowVsHodl,
  });
  if (!frag) return;
  el.appendChild(frag);
  el.querySelector("[data-dismiss-il]").addEventListener(
    "click",
    dismissILDebug,
  );
  el.addEventListener("click", (e) => {
    if (e.target === el) dismissILDebug();
  });
  document.body.appendChild(el);
  /*- Re-run the privacy sweep so the newly-added `data-privacy` cells
   *  (see tplIlDebugSection + tplIlDebugNowVsHodl in index.html) get
   *  blurred immediately.  Without this the user sees plain figures
   *  for up to one poll cycle (~3 s) before the periodic reapply from
   *  dashboard-data.js catches them. */
  reapplyPrivacyBlur();
}

/**
 * Assemble the IL-debug popover fragment from templates.
 * Kept separate from showILDebug to keep complexity under the 17 cap.
 */
function _buildPopoverFrag(o) {
  const frag = cloneTpl("tplIlDebugPopover");
  if (!frag) return null;
  const inner = frag.querySelector('[data-tpl="inner"]');
  if (o.isCur) inner.classList.add("9mm-pos-mgr-il-popover-wide");
  const sectionFrag = _buildSection(
    o.label,
    o.sectionInputs,
    o.inputs.lpValue,
    o.inputs.price0,
    o.inputs.price1,
    o.ilResult,
    o.t0sym,
    o.t1sym,
    o.isCur ? 0 : o.inputs.residualValueUsd,
    !o.isCur,
  );
  const sectionSlot = frag.querySelector('[data-tpl="sectionSlot"]');
  if (sectionSlot && sectionFrag) sectionSlot.replaceWith(sectionFrag);
  const lpSide = o.isCur
    ? "(LP Value − Compounded)"
    : "(LP Value − Compounded + Wallet Residual)";
  frag.querySelector('[data-tpl="formula"]').textContent =
    "IL = " +
    lpSide +
    " \u2212 (" +
    o.t0sym +
    " deposited \u00D7 " +
    o.t0sym +
    " price + " +
    o.t1sym +
    " deposited \u00D7 " +
    o.t1sym +
    " price)";
  const nvhSlot = frag.querySelector('[data-tpl="nowVsHodlSlot"]');
  if (nvhSlot) {
    if (o.nowVsHodl) nvhSlot.replaceWith(o.nowVsHodl);
    else nvhSlot.remove();
  }
  return frag;
}

/** Remove the IL debug popover if open. */
export function dismissILDebug() {
  const el = document.getElementById("9mm-il-debug-popover");
  if (el) el.remove();
}
