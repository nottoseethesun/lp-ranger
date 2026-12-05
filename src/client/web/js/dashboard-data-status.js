/**
 * @file dashboard-data-status.js
 * @description Bot status display, alerts, modals, position context helpers,
 * and UI update functions. Split from dashboard-data.js.
 */
import {
  g,
  botConfig,
  fmtDateTime,
  fmtReset,
  truncName,
  fmtNum,
  fmtDuration,
  cloneTpl,
} from "./dashboard-helpers.js";
import { posStore, isPositionManaged } from "./dashboard-positions-store.js";
import {
  throttle,
  applyPolledMinInterval,
  forgetLoopThrottle,
} from "./dashboard-throttle.js";
import {
  _activeToken1Symbol,
  updateRangePctLabels,
  positionRangeVisual,
} from "./dashboard-data-range.js";
import { showPerPositionAlerts } from "./dashboard-alerts.js";
import {
  currentUnclaimedFees,
  unmanagedUnclaimedFees,
} from "./dashboard-data-kpi-fees.js";
import { uiSetting } from "./dashboard-ui-settings.js";
import { activeChainDisplayName } from "./dashboard-chain.js";
import { POSITION_DIALOG_ATTRIBUTE } from "./dashboard-position-dialogs.js";

/**
 * Create and append a modal overlay to the document body. The shell
 * (modal div, h3, body div, close button) comes from the tplStatusModal
 * <template>; bodyHtml is still injected via innerHTML on the body div
 * — Phase 2 of the html-cleanup pass will convert callers to pass a
 * DocumentFragment instead of a string.
 *
 * A notice answers something done to the position on screen, so a
 * switch to another closes it (dashboard-position-dialogs.js). An alert
 * the server raises names its own position, whichever is on screen, and
 * shows once, so its caller passes `positionDialog: false` and a switch
 * leaves it open.
 *
 * @param {string|null} id
 * @param {string} cssClass
 * @param {string} title
 * @param {string} bodyHtml
 * @param {{positionDialog?: boolean}} [opts]
 */
export function _createModal(id, cssClass, title, bodyHtml, opts = {}) {
  const o = document.createElement("div");
  o.className = "9mm-pos-mgr-modal-overlay";
  if (opts.positionDialog !== false)
    o.setAttribute(POSITION_DIALOG_ATTRIBUTE, "");
  if (id) o.id = id;
  const frag = cloneTpl("tplStatusModal");
  if (frag) {
    const inner = frag.querySelector('[data-tpl="inner"]');
    if (cssClass) {
      for (const c of cssClass.split(/\s+/).filter(Boolean))
        inner.classList.add(c);
    }
    frag.querySelector('[data-tpl="title"]').textContent = title;
    frag.querySelector('[data-tpl="body"]').innerHTML = bodyHtml;
    o.appendChild(frag);
  }
  document.body.appendChild(o);
}

function _short(addr) {
  return addr ? addr.slice(0, 6) + "\u2026" + addr.slice(-4) : "";
}

/** Build a one-line position label: pair + PM + NFT + fee + chain + wallet. */
export function _posLabel() {
  return posLabelOf(posStore.getActive());
}

/**
 * The one-line label of position `a`, as `_posLabel` gives the one on
 * screen: for an event about a position that may no longer be there.
 * @param {object|null|undefined} a  A posStore entry.
 * @returns {string}  "" for none.
 */
export function posLabelOf(a) {
  if (!a) return "";
  const pair = (a.token0Symbol || "?") + "/" + (a.token1Symbol || "?");
  const pm = botConfig.pmName || _short(a.contractAddress);
  const c = activeChainDisplayName(),
    fee = a.fee ? (a.fee / 10000).toFixed(2) + "%" : "";
  return (
    pair +
    (pm ? " on " + pm : "") +
    " \u00B7 NFT #" +
    a.tokenId +
    (fee ? " \u00B7 " + fee : "") +
    (c ? " \u00B7 " + c : "") +
    " \u00B7 " +
    _short(a.walletAddress)
  );
}

/**
 * Build an HTML paragraph with position context for modal bodies.
 * The structure comes from the tplPosContext <template>; we populate
 * [data-tpl] slots via textContent and return the serialized outerHTML
 * so existing string-concat callers continue to work unchanged.
 */
export function _posContextHtml() {
  const a = posStore.getActive();
  if (!a) return "";
  const frag = cloneTpl("tplPosContext");
  if (!frag) return "";
  _fillPosContext(frag, {
    pair: (a.token0Symbol || "?") + "/" + (a.token1Symbol || "?"),
    pm: botConfig.pmName || _short(a.contractAddress),
    tokenId: a.tokenId,
    fee: a.fee ? (a.fee / 10000).toFixed(2) + "% fee" : "",
    wallet: a.walletAddress || "",
  });
  const wrap = document.createElement("div");
  wrap.appendChild(frag);
  return wrap.innerHTML;
}

/**
 * Write a position's identity into a `tplPosContext` fragment: the one
 * way every dialog's position line is filled, for the position on screen
 * and for one a server alert names alike. The pair and its provider,
 * then the NFT and its fee tier, then the chain and the wallet, a middle
 * dot between the figures on a line. The chain's name is blank until
 * startup has learned the chain (dashboard-chain.js), and its dot goes
 * with it rather than standing alone before the wallet.
 * @param {DocumentFragment} frag  A clone of `tplPosContext`.
 * @param {{pair: string, pm: string, tokenId: string, fee: string,
 *   wallet: string}} p  The figures; `pm` and `fee` may be empty.
 */
export function _fillPosContext(frag, { pair, pm, tokenId, fee, wallet }) {
  const set = (slot, text) => {
    frag.querySelector(`[data-tpl="${slot}"]`).textContent = text;
  };
  const chain = activeChainDisplayName();
  set("pair", pair);
  set("pm", pm ? " on " + pm : "");
  set("tokenId", tokenId);
  set("fee", fee ? " · " + fee : "");
  set("chain", chain ? chain + " · " : "");
  set("wallet", wallet);
}

/** Append position label to a title via em-dash. */
export function _titled(base) {
  const p = _posLabel();
  return p ? base + " \u2014 " + p : base;
}

/** Build a multi-line context string for activity log entries. */
export function _logCtx(key, st) {
  const ap = st?.activePosition;
  if (!ap) return "";
  const t0 = ap.token0?.toLowerCase(),
    pe = posStore.entries.find(
      (e) => e.token0?.toLowerCase() === t0 && e.fee === ap.fee,
    );
  const _s = (f) => ap[f] || pe?.[f] || "?";
  const pair = _s("token0Symbol") + "/" + _s("token1Symbol");
  const pm = botConfig.pmName,
    c = activeChainDisplayName();
  const fee = ap.fee ? (ap.fee / 10000).toFixed(2) + "%" : "";
  /*-
   *  Read from the right: a chain name may itself hold a dash
   *  (`pulsechain-testnet`), so the wallet is third from the end.
   */
  const parts = key.split("-");
  const tokenId = parts.pop();
  parts.pop();
  const wallet = parts.pop();
  return (
    "\n" +
    pair +
    (pm ? " on " + pm : "") +
    " \u00B7 NFT #" +
    tokenId +
    (fee ? " \u00B7 " + fee : "") +
    (c ? " \u00B7 " + c : "") +
    " \u00B7 " +
    _short(wallet || "")
  );
}

function _activeTokenNames() {
  const a = posStore.getActive();
  const t0 = a?.token0Symbol || "Token 0",
    t1 = a?.token1Symbol || "Token 1";
  return {
    t0: truncName(t0, 28),
    t1: truncName(t1, 28),
    t0Full: t0,
    t1Full: t1,
  };
}

/** Update token composition bar and labels. */
export function _updateComposition(d) {
  if (!d.positionStats) return;
  const r0 = d.positionStats.compositionRatio;
  const c0 = g("c0"),
    c1 = g("c1");
  if (c0) c0.style.width = (r0 * 100).toFixed(1) + "%";
  if (c1) c1.style.width = ((1 - r0) * 100).toFixed(1) + "%";
  const tn = _activeTokenNames(),
    cl0 = g("cl0"),
    cl1 = g("cl1");
  if (cl0) {
    cl0.textContent = "\u25A0 " + tn.t0 + ": " + (r0 * 100).toFixed(0) + "%";
    cl0.title = tn.t0Full;
  }
  if (cl1) {
    cl1.textContent =
      "\u25A0 " + tn.t1 + ": " + ((1 - r0) * 100).toFixed(0) + "%";
    cl1.title = tn.t1Full;
  }
  const sl0 = g("statT0Name"),
    sl1 = g("statT1Name");
  if (sl0) sl0.textContent = tn.t0;
  if (sl1) sl1.textContent = tn.t1;
  if (sl0) sl0.parentElement.title = tn.t0Full;
  if (sl1) sl1.parentElement.title = tn.t1Full;
  const sh0 = g("statShare0Label"),
    sh1 = g("statShare1Label");
  if (sh0) {
    sh0.textContent = "Pool Share " + tn.t0;
    sh0.title = tn.t0Full;
  }
  if (sh1) {
    sh1.textContent = "Pool Share " + tn.t1;
    sh1.title = tn.t1Full;
  }
  const ps = d.positionStats,
    sw = g("sWpls"),
    su = g("sUsdc");
  if (ps.balance0 !== undefined && sw) sw.textContent = ps.balance0;
  if (ps.balance1 !== undefined && su) su.textContent = ps.balance1;
  _updateResiduals(d);
}

/**
 * The tip of a Residual value: its dollars, or a dash and why while the
 * position's LP Position Accounting Ledger is behind.
 * @param {number|null|undefined} usd
 * @returns {string}
 */
function _residualTip(usd) {
  return typeof usd === "number" && isFinite(usd)
    ? `Coins left liquid on the wallet; ~ $usd ${usd.toFixed(2)}.`
    : "Coins left liquid on the wallet: \u2014. The position's LP Position" +
        " Accounting Ledger is behind; its next scan brings it up to date.";
}

/** Update the per-token Residual values (coins left liquid on the wallet). */
function _updateResiduals(d) {
  const snap = d.pnlSnapshot;
  const r0 = g("sResidual0"),
    r1 = g("sResidual1");
  const fmt = (v) =>
    typeof v === "number" && isFinite(v) ? v.toFixed(3) : "\u2014";
  if (r0) r0.textContent = fmt(snap?.residualAmount0);
  if (r1) r1.textContent = fmt(snap?.residualAmount1);
  const tip0 = g("sResidual0Tip"),
    tip1 = g("sResidual1Tip");
  if (tip0) tip0.textContent = _residualTip(snap?.residualUsd0);
  if (tip1) tip1.textContent = _residualTip(snap?.residualUsd1);
}

/** Update tick labels and pool share percentages. */
export function _updatePositionTicks(d) {
  if (d.poolState) {
    const tc = g("sTC");
    if (tc) tc.textContent = d.poolState.tick ?? "\u2014";
  }
  if (!d.activePosition) return;
  const pos = d.activePosition,
    tl = g("sTL"),
    tu = g("sTU");
  if (tl) tl.textContent = pos.tickLower ?? "\u2014";
  if (tu) tu.textContent = pos.tickUpper ?? "\u2014";
  if (d.positionStats) {
    const s0 = g("sShare0"),
      s1 = g("sShare1");
    if (s0)
      s0.textContent =
        d.positionStats.poolShare0Pct !== undefined
          ? "Pool Share: " + d.positionStats.poolShare0Pct.toFixed(4) + "% "
          : "\u2014";
    if (s1)
      s1.textContent =
        d.positionStats.poolShare1Pct !== undefined
          ? "Pool Share: " + d.positionStats.poolShare1Pct.toFixed(4) + "% "
          : "\u2014";
  }
  const oor = g("sOorDuration");
  if (oor)
    oor.textContent = botConfig.oorSince
      ? fmtDuration(Date.now() - botConfig.oorSince)
      : "n/a";
}

/**
 * Update the ACTIVE / CLOSED status pill for the current position.
 * @param {object} d  Flattened status data.
 * @param {boolean} scanWasComplete  Whether the initial position scan finished.
 */
export function _updatePosStatus(d, scanWasComplete) {
  const el = g("curPosStatus");
  if (!el) return;
  const active = posStore.getActive();
  if (!active) {
    el.textContent = "";
    el.className = "9mm-pos-mgr-pos-status";
    return;
  }
  const ap = d.activePosition;
  // Server data is authoritative. Before scan completes, posStore
  // has stale localStorage data — don't trust it for status display.
  const liq = ap
    ? (ap.liquidity ?? active.liquidity)
    : scanWasComplete
      ? active.liquidity
      : null;
  if (liq === null || liq === undefined) {
    el.textContent = "";
    el.className = "9mm-pos-mgr-pos-status";
    return;
  }
  const isClosed = BigInt(liq) === 0n;
  el.textContent = isClosed ? "CLOSED" : "ACTIVE";
  el.className = "9mm-pos-mgr-pos-status " + (isClosed ? "closed" : "active");
}

/** Set the bot status pill (dot + label + tooltip). */
export function _setStatusPill(pillCls, dotCls, label, tip) {
  const pill = g("botStatusPill"),
    dot = g("botDot"),
    text = g("botStatusText");
  if (pill) {
    pill.className = pillCls;
    pill.title = tip || "";
  }
  if (dot) dot.className = dotCls;
  if (text) text.textContent = label;
}

/** Update the price marker and range boundaries from pool state. */
export function _updatePriceMarker(d) {
  if (!d.poolState) return;
  botConfig.price = d.poolState.price;
  const _ap = posStore.getActive();
  if (d.poolState.poolAddress && _ap) _ap.poolAddress = d.poolState.poolAddress;
  if (d.poolState.tickSpacing && _ap) _ap.tickSpacing = d.poolState.tickSpacing;
  const pml = g("pmlabel");
  if (pml) {
    pml.textContent = fmtNum(d.poolState.price) + " " + _activeToken1Symbol();
    pml.title = d.poolState.price.toString();
  }
  if (d.activePosition) {
    botConfig.tL = d.activePosition.tickLower || 0;
    botConfig.tU = d.activePosition.tickUpper || 0;
    const _d0 = d.poolState.decimals0,
      _d1 = d.poolState.decimals1;
    const decAdj =
      _d0 !== undefined && _d1 !== undefined ? Math.pow(10, _d0 - _d1) : 1;
    botConfig.lower = Math.pow(1.0001, botConfig.tL) * decAdj;
    botConfig.upper = Math.pow(1.0001, botConfig.tU) * decAdj;
  }
  const a = posStore.getActive();
  if (a && !isPositionManaged(a.tokenId)) return;
  updateRangePctLabels(d.poolState.price, botConfig.lower, botConfig.upper);
  positionRangeVisual();
}

function _setIdlePill(d) {
  const mp = d._managedPositions || [];
  const running = mp.filter((p) => p.status === "running");
  if (running.length === 0) {
    _setStatusPill(
      "status-pill warning",
      "dot yellow",
      "IDLE",
      mp.length === 0
        ? "No positions are being managed. After syncing, select a position and click Manage."
        : "",
    );
    return;
  }

  /*- Reached only when the position on screen is not itself running.
   *  The pill still says RUNNING here, because it answers one question
   *  in every branch: is the bot running? A second word for that state
   *  — MANAGING — would differ only in whose position it referred to,
   *  with nothing on screen saying which reading applied.
   *
   *  Whether THIS position is managed is the card's job, and it says so
   *  in words ("Being Actively Managed" / "Not Actively Managed");
   *  which positions are managed is the LP browser's. */
  _setStatusPill(
    "status-pill active",
    "dot green",
    "RUNNING",
    "The bot is running. Whether this position is one it manages is shown on the position card.",
  );
}

/** Update the bot status pill, alerts, price marker, and last-check labels. */
export function _updateBotStatus(d) {
  showPerPositionAlerts(d);
  if (d.rebalancePaused) {
    /*- The `rebalancePaused` flag (set by bot-loop.js's `_handleError`
     *  on swap-abort / midway-exhaustion) represents an ABORTED state,
     *  not a pause-with-intent-to-resume.  The bot does NOT auto-retry
     *  — the user must change Slippage in Mission Control, click
     *  Manage to retry, or wait for the 30-min auto-retire.  Label the
     *  pill accordingly per [[feedback_paused_vs_aborted]].  A rename
     *  of the flag to `rebalanceAborted` is filed as
     *  [[project_split_rebalance_paused_flag]]; the prose layer carries
     *  the discipline. */
    _setStatusPill("status-pill danger", "dot red", "ABORTED");
  } else if (d.running) {
    _setStatusPill("status-pill active", "dot green", "RUNNING");
  } else {
    _setIdlePill(d);
  }
  _updatePriceMarker(d);
  const tag = g("lastCheckTag");
  if (tag && d.updatedAt) {
    const ms = Date.now() - new Date(d.updatedAt).getTime();
    const ago = Math.floor(ms / 1000);
    tag.textContent =
      ago < uiSetting("lastCheckJustNowSec") ? "just now" : ago + "s ago";
    tag.title = fmtDateTime(d.updatedAt);
  }
  const ll = g("lastCheckLabel");
  if (ll && d.updatedAt) ll.textContent = fmtDateTime(d.updatedAt);
}

/**
 * Server is the source of truth for the throttle counters. Sync them
 * back into the client `throttle` object so the badge in
 * dashboard-throttle.js renders correctly without depending on HTML
 * input defaults. Until this first runs the daily cap is unknown, and
 * the badge shows a dash.
 */
function _syncClientThrottle(ts, cnt, savedMinIntervalMin, dailyMax) {
  /*-
   *  Start from nothing known, so no figure of the position on screen
   *  before stays on as this one's. With no snapshot at all the
   *  position's bot loop has not reported yet (it starts behind the
   *  startup stagger, or the wallet is locked), and the badge shows a
   *  dash until it has.
   */
  forgetLoopThrottle();
  if (ts !== undefined && ts !== null) {
    throttle.dailyCount = cnt;
    throttle.dailyMax = dailyMax;
    if (typeof ts.doublingActive === "boolean")
      throttle.doublingActive = ts.doublingActive;
    if (typeof ts.doublingCount === "number")
      throttle.doublingCount = ts.doublingCount;
    if (typeof ts.currentWaitMs === "number")
      throttle.currentWaitMs = ts.currentWaitMs;
    if (typeof ts.lastRebTime === "number")
      throttle.lastRebTime = ts.lastRebTime;
    // The bot's next daily reset, at midnight UTC, which the cap waits on.
    if (typeof ts.dailyResetAt === "number")
      throttle.dailyResetAt = ts.dailyResetAt;
  }
  /*- The SAVED per-position config value in the same payload is fresh
   *  the moment the Save round-trip lands, whereas `ts.minIntervalMs`
   *  is the bot's last pollCycle snapshot — stale for up to
   *  CHECK_INTERVAL_SEC after a Save (POST /api/config neither kicks
   *  the bot poll nor reconfigures the live throttle).  Prefer the
   *  config value; fall back to the snapshot when config is absent. */
  const saved =
    typeof savedMinIntervalMin === "number" &&
    Number.isFinite(savedMinIntervalMin);
  applyPolledMinInterval(
    saved ? savedMinIntervalMin * 60 * 1000 : ts?.minIntervalMs,
  );
}

/*-
 * "Today's Rebalances" X / Y and its sub-line are rebalance-control
 * status — meaningless for Unmanaged positions. Render "N/A" with the
 * standard tooltip rather than letting client defaults paint a stale
 * 0 / 0 or "0 Lifetime". See project_unmanaged_na_principle in
 * memory.
 */
function _renderThrottleKpisNa() {
  const today = g("kpiToday");
  if (today) {
    today.textContent = "N/A";
    today.style.color = "";
    /*- No title on the value itself: the help moved onto the circle-i
     *  beside the "Number of Rebalances Done This Period" label, where
     *  it is visible as an affordance rather than hidden behind a hover
     *  on a figure that does not look interactive — and where a click
     *  reaches it, which a native `title` never does on touch. */
    today.title = "";
  }
  /*- Set textContent to "N/A" but visually hide — keeps a debuggable
      value in the DOM without showing two stacked "N/A"s in the card. */
  const sub = g("kpiTodaySub");
  if (sub) {
    sub.replaceChildren(document.createTextNode("N/A"));
    sub.title = "";
    sub.hidden = true;
  }
}

/** Color for the daily-count KPI based on usage ratio. */
function _todayColor(r) {
  if (r >= 0.9) return "#ff3b5c";
  if (r >= 0.66) return "#ff6b35";
  if (r >= 0.5) return "#ffb800";
  return "#e0eaf4";
}

/** Paint the "Number of Rebalances Done This Period" X / Y KPI for a managed position. */
function _renderTodayKpi(today, cnt, max) {
  if (!today) return;
  today.title = "";
  if (!max) {
    today.textContent = "\u2014";
    today.style.color = "";
    return;
  }
  today.textContent = cnt + " / " + max;
  today.style.color = _todayColor(cnt / max);
}

/** Paint the sub-line under the daily-count KPI. */
function _renderTodaySub(d, ts) {
  const sub = g("kpiTodaySub");
  if (!sub) return;
  sub.title = "";
  sub.hidden = false;
  const lt = d.rebalanceEvents ? d.rebalanceEvents.length : 0;
  sub.replaceChildren(
    document.createTextNode(lt + " Lifetime"),
    document.createElement("br"),
    document.createTextNode(fmtReset(ts?.dailyResetAt)),
  );
}

/**
 * The day's cap in force: the position's saved Max Rebalances / Day, or
 * the install's default, as the status answer carries it. That copy is
 * fresh the moment a Save lands; the throttle snapshot beside it changes
 * only at the bot's next check, which is also when the bot starts using
 * the new cap. The snapshot stands in when the answer has no cap, and
 * null, which the KPI shows as a dash, when neither does.
 * @param {object} d  The position's status answer.
 * @param {object|undefined} ts  Its throttle snapshot.
 * @returns {number|null}
 */
function _dailyMaxOf(d, ts) {
  const saved = d.maxRebalancesPerDay;
  if (typeof saved === "number" && Number.isFinite(saved)) return saved;
  if (ts !== undefined && ts !== null && typeof ts.dailyMax === "number")
    return ts.dailyMax;
  return null;
}

/** Update the daily rebalance count KPI and lifetime count. */
export function _updateThrottleKpis(d) {
  const a = posStore.getActive();
  if (a && !isPositionManaged(a.tokenId)) {
    _renderThrottleKpisNa();
    return;
  }
  const ts = d.throttleState;
  // Server attaches a canonical `poolKey` to each managed position
  // (chain-contract-wallet-token0-token1-fee). Use it directly — no
  // client-side reconstruction, so the lookup always matches.
  const pk = d.poolKey;
  const cnt =
    pk && d._poolDailyCounts
      ? d._poolDailyCounts[pk] || 0
      : ts
        ? ts.dailyCount
        : 0;
  const max = _dailyMaxOf(d, ts);
  _syncClientThrottle(ts, cnt, d.minRebalanceIntervalMin, max);
  _renderTodayKpi(g("kpiToday"), cnt, max);
  _renderTodaySub(d, ts);
}

let _suppressAutoCompoundUntil = 0;

/**
 * Stop syncing the auto-compound toggle from status polls for
 * `autoCompoundSyncHoldMs`, so a poll answered before the server took in
 * a Stop Managing cannot switch the toggle back on.
 */
export function suppressAutoCompoundSync() {
  _suppressAutoCompoundUntil = Date.now() + uiSetting("autoCompoundSyncHoldMs");
}

/** Sync the auto-compound toggle, badge, and threshold from server status data. */
export function _syncAutoCompound(d) {
  if (Date.now() < _suppressAutoCompoundUntil) return;
  const on = !!d.autoCompoundEnabled;
  const cb = g("autoCompoundToggle");
  if (cb) cb.checked = on;
  const badge = g("autoCompoundBadge");
  if (badge) {
    badge.textContent = on ? "ON" : "OFF";
    badge.className = "9mm-pos-mgr-mission-badge " + (on ? "on" : "off");
  }
  const th = g("autoCompoundThreshold");
  if (th && document.activeElement !== th) {
    /*- No literal fallback per feedback_one_literal_per_shipped_default:
     *  the shipped default lives only in app-runtime.json (via the
     *  COMPOUND_DEFAULT_THRESHOLD_USD export, populated into botConfig
     *  by dashboard-data.js).  Skip the assignment until AJAX
     *  populates botConfig.compoundDefaultThreshold. */
    const v = d.autoCompoundThresholdUsd ?? botConfig.compoundDefaultThreshold;
    if (v !== undefined) th.value = v;
  }
}

/** Enable/disable the Compound Now button based on fee threshold. */
export function _updateCompoundButton(d, rebInProgress) {
  const cb = g("compoundNowBtn");
  if (!cb) return;
  /*- No literal fallback per feedback_one_literal_per_shipped_default:
   *  shipped default lives only in app-runtime.json (COMPOUND_MIN_FEE_USD
   *  → botConfig.compoundMinFee).  When the AJAX-populated value is
   *  undefined, skip the threshold check entirely so the button stays
   *  in its default disabled state until data arrives. */
  if (botConfig.compoundMinFee === undefined) {
    cb.disabled = true;
    return;
  }
  const minFee = botConfig.compoundMinFee;
  /*- Fees available to collect, which is the unclaimed figure alone:
   *  `liveEpoch.fees` also carries what earlier compounds already swept
   *  into the position, and enabling on that offers to compound money
   *  that is not there to collect. The server's own gate reads the
   *  unclaimed figure, so this keeps the button and the gate agreeing.
   *  Falls back to the displayed KPI, which covers unmanaged positions —
   *  they populate that row without a live epoch. */
  let feesUsd = currentUnclaimedFees(
    d,
    d.pnlSnapshot?.currentCompoundedUsd || 0,
  );
  if (!feesUsd) {
    /*- An unmanaged position has no bot poll publishing the figure, so
     *  its one-shot details response is the only source. Read the value
     *  that response supplied, not the text it was rendered into. */
    const un = unmanagedUnclaimedFees(posStore.getActive()?.tokenId);
    if (un !== null) feesUsd = un;
  }
  const canCompound =
    !rebInProgress && !d.compoundInProgress && feesUsd >= minFee;
  cb.disabled = !canCompound;
  cb.title = canCompound
    ? ""
    : "Enabled when Fees available are at least $usd " + minFee;
}
