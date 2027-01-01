/**
 * @file dashboard-events-manage.js
 * @description Privacy toggle, pool details modal,
 * manage-position toggle, and copy-button helpers.
 * Split from dashboard-events.js for maintainability.
 */

import { log } from "./dashboard-log.js";
import {
  g,
  toggleSettingsPopover,
  fetchWithCsrf,
  copyWithFeedback,
  compositeKey,
  emojiId,
} from "./dashboard-helpers.js";
import { activeChainId, activeChainDisplayName } from "./dashboard-chain.js";
import { copyText } from "./dashboard-wallet.js";
import {
  isPositionClosed,
  isPositionManaged,
} from "./dashboard-positions-store.js";
import { runReopenFlow } from "./dashboard-reopen-flow.js";
import { poolRuleRefusal } from "./dashboard-manage-refusal.js";
import { getProviderLabel } from "./dashboard-lp-providers.js";
import { paintChartLinks } from "./dashboard-chart-providers.js";
import { paintDexDetailPage } from "./dashboard-dex-detail-page.js";
import { populateDecimalsOverride } from "./dashboard-token-decimals.js";
import { resetHistoryFlag, isSyncComplete } from "./dashboard-data.js";
import { clearHistory } from "./dashboard-history.js";
import { closeTelegramModal } from "./dashboard-telegram.js";
import {
  closePrivacyModal,
  closePriceServicesModal,
  closeGasFeeModal,
} from "./dashboard-settings-dialogs.js";
import { closeRpcAddModal } from "./dashboard-rpc-add.js";
import { POSITION_MODALS } from "./dashboard-position-dialogs.js";
import { isAnswerForPositionOnScreen } from "./dashboard-answer-position.js";
import {
  fetchUnmanagedDetails,
  resetLastFetchedId,
} from "./dashboard-unmanaged.js";
import {
  suppressAutoCompoundSync,
  _createModal,
} from "./dashboard-data-status.js";
import { playSound, SOUND_MANAGE_START } from "./dashboard-sounds.js";
import {
  applyPrivacyState,
  forceBothSubOptionsOn,
  isPrivacyModeOn,
} from "./dashboard-privacy-subform.js";
import { uiSettingsReady } from "./dashboard-ui-settings.js";
import {
  paintManageUI,
  setManageInFlight,
  manageKey,
} from "./dashboard-manage-ui.js";

// ── Privacy ─────────────────────────────────────────

/**
 * Master privacy toggle handler. Persists the master switch state and
 * re-applies the current combined wallet/USD blur state. Category-level
 * apply logic lives in `dashboard-privacy-subform.js`.
 */
export function _togglePrivacy() {
  const on = g("privacySwitch")?.checked;
  try {
    localStorage.setItem("9mm_privacy_mode", on ? "1" : "0");
  } catch {
    /* */
  }
  if (on) forceBothSubOptionsOn();
  applyPrivacyState();
}

/**
 * Re-apply privacy blur to dynamically rendered content after a status
 * poll updates KPIs or history. Delegates to `applyPrivacyState()` so
 * the USD-threshold sweep re-runs against the fresh DOM text.
 */
export function reapplyPrivacyBlur() {
  if (!isPrivacyModeOn()) return;
  applyPrivacyState();
}

/** Set the switch to whether privacy mode is on, and blur to match. */
function _showPrivacyMode() {
  const sw = g("privacySwitch");
  if (sw) sw.checked = isPrivacyModeOn();
  applyPrivacyState();
}

/**
 * Restore privacy mode on page load. A choice saved in this browser is
 * shown and applied at once. When there is none (first visit or after
 * "Clear Local Storage"), privacy mode follows `privacyModeEnabled`, the
 * operator's first-visit default, which the server sends; until then it
 * is off. Either way it is shown and applied again once the server has
 * sent the dashboard's settings, so a blur option with no saved choice
 * takes the server's default rather than the blur it holds until then.
 * @returns {Promise<void>}
 */
export async function restorePrivacyMode() {
  _showPrivacyMode();
  await uiSettingsReady;
  _showPrivacyMode();
}

// ── Copy button helper ──────────────────────────────

/**
 * Bind a copy-button adjacent to an element
 * with the given ID.
 * @param {string} id  Target element ID.
 */
export function _bindCopyBtn(id) {
  const el = g(id);
  if (!el) return;
  const btn = el.parentElement?.querySelector(".copy-btn");
  if (btn) btn.addEventListener("click", () => copyText(id));
}

// ── Pool Details modal ──────────────────────────────

/** @type {typeof import('./dashboard-positions-store.js').posStore | null} */
let _posStoreRef = null;

/**
 * Inject posStore reference for Pool Details
 * modal (avoids circular dep).
 * @param {object} posStore  Position store.
 */
export function injectPosStoreForEvents(posStore) {
  _posStoreRef = posStore;
}

/**
 * Build a DocumentFragment for an address with an inline copy icon.
 * @param {string} addr  EVM address (0x...).
 * @returns {DocumentFragment}
 */
function _addrWithCopyFrag(addr) {
  const frag = document.createDocumentFragment();
  if (!addr) {
    frag.appendChild(document.createTextNode("\u2014"));
    return frag;
  }
  frag.appendChild(document.createTextNode(addr + " "));
  const icon = document.createElement("span");
  icon.className = "9mm-pos-mgr-copy-icon";
  icon.title = "Copy address";
  icon.setAttribute("data-copy-addr", addr);
  icon.textContent = "\u274F";
  frag.appendChild(icon);
  return frag;
}

/** Build a symbol + (optional) address-with-copy fragment.
 *  Address text and copy icon are bound together in a flex row so the
 *  icon never wraps to its own left-aligned line when the address
 *  consumes most of the cell's width. */
function _tokenCellFrag(sym, addr) {
  const frag = document.createDocumentFragment();
  frag.appendChild(document.createTextNode(sym || "?"));
  if (addr) {
    const line = document.createElement("div");
    line.className = "9mm-pos-mgr-pool-detail-addr-line";
    line.appendChild(_addrWithCopyFrag(addr));
    frag.appendChild(line);
  }
  return frag;
}

/** Open the pool-details modal for the active position. */
export function _openPoolDetailsModal() {
  const active = _posStoreRef?.getActive?.();
  if (!active) return;
  const m = g("poolDetailsModal");
  if (!m) return;
  const fee = active.fee ? (active.fee / 10000).toFixed(2) + "%" : "\u2014";
  const el = (id, txt) => {
    const e = g(id);
    if (e) e.textContent = txt;
  };
  const elFrag = (id, frag) => {
    const e = g(id);
    if (e) e.replaceChildren(frag);
  };
  el("pdBlockchain", activeChainDisplayName() || "—");
  el("pdType", active.positionType === "nft" ? "NFT (ERC-721)" : "ERC-20");
  elFrag("pdToken0", _tokenCellFrag(active.token0Symbol, active.token0));
  elFrag("pdToken1", _tokenCellFrag(active.token1Symbol, active.token1));
  el("pdFee", fee);
  el(
    "pdTickSpacing",
    active.tickSpacing ? String(active.tickSpacing) : "\u2014",
  );
  elFrag("pdPool", _addrWithCopyFrag(active.poolAddress));
  const providerLabel = getProviderLabel(active.contractAddress);
  elFrag(
    "pdContract",
    providerLabel
      ? _tokenCellFrag(providerLabel, active.contractAddress)
      : _addrWithCopyFrag(active.contractAddress),
  );
  paintDexDetailPage(active.contractAddress, active.poolAddress);
  paintChartLinks(active.poolAddress);
  /*- Populate the per-token manual decimals override mini-forms + notices. */
  populateDecimalsOverride();
  m.classList.remove("hidden");
}

// The Reload Current Position flow (button click handler, blocking
// modal, busy/race handling, POST + poll for completion,
// paintReloadPositionButton) lives in dashboard-reload-flow.js.
// Callers import `_reloadCurrentPosition` and
// `paintReloadPositionButton` directly from that module — no
// re-exports here (feedback-no-reexports).

// ── Manage toggle ───────────────────────────────────

/*-
 *  Single-flight is per-position via `setManageInFlight(key, button)` in
 *  dashboard-manage-ui.js.  Click handlers set it on entry, with the
 *  label the button shows meanwhile ("Managing\u2026", "Stopping\u2026"), and
 *  clear it in finally.  paintManageUI() draws that label, disabled, on
 *  every paint while it is set, so it survives poll cycles and a switch
 *  to another position and back.  Keying by
 *  walletAddress-contractAddress-tokenId keeps one position's label off
 *  another's button.  See dashboard-manage-ui.js.
 */

// The labels a click's button shows until the server answers it.
const _STOPPING = {
  text: "Stopping\u2026",
  title: "Waiting for the server to stop managing this position.",
};
const _STARTING = {
  text: "Managing\u2026",
  title: "Waiting for the server to start managing this position.",
};
const _REOPEN_CHECK = { title: "Checking position for re-open\u2026" };

/**
 * Format a brief position specification for user-facing failure messages.
 * Returns e.g. "NFT #157149 (HEX/WPLS \u00B7 0.25%)" — falls back to
 * partial fields when symbols/fee aren't yet resolved on `active`.
 *
 * @param {object} active  Active position from posStore.
 * @returns {string}       Formatted spec, or "" when no tokenId is known.
 */
function _formatPositionSpec(active) {
  if (!active || !active.tokenId) return "";
  const t0 = active.token0Symbol;
  const t1 = active.token1Symbol;
  const fee = active.fee ? (active.fee / 10000).toFixed(2) + "%" : null;
  const tokens = t0 && t1 ? `${t0}/${t1}` : null;
  const meta = [tokens, fee].filter(Boolean).join(" \u00B7 ");
  return meta ? `NFT #${active.tokenId} (${meta})` : `NFT #${active.tokenId}`;
}

/**
 * Surface a manage failure to the user without leaving the button stuck.
 * Restores the button text and shows an actionable alert that names the
 * specific position and tells the user how to retry.
 *
 * When the reason contains "No V3 NFT position found" or "RPC failure",
 * the retry hint adds that LP Ranger moves to another rpc endpoint when
 * one keeps failing.
 *
 * A refusal under the one-position-per-pool rule gets no retry hint,
 * since a second click would be refused the same way: its words say
 * which position holds the pool and what to do
 * (src/client/web/js/dashboard-manage-refusal.js). Nor does any other
 * refusal (409): its words, the bot's, already say when to try again,
 * or that nothing starts while LP Ranger stops.
 *
 * Exported so a test can drive it with an answer of its own.
 *
 * @param {string} verb    Human verb for the message ("manage"/"unmanage").
 * @param {object|string} payload  Server error body `{ error, message }`
 *   (preferred) OR a bare reason string (an http status the body did
 *   not explain, a network error that never reached the json parse, or
 *   the re-open check's own `error`, src/client/web/js/dashboard-reopen-flow.js).
 * @param {object} [active] Active position (for the spec line).
 * @param {object} [opts]
 * @param {number} [opts.status]  The answer's http status; none for a
 *   network error or the re-open check.
 * @param {Function} [opts.tell]  Shows the message; the browser's
 *   `alert` unless a test passes its own.
 */
export function _handleManageFailure(
  verb,
  payload,
  active,
  { status, tell = alert } = {},
) {
  /*- Wrap the whole body in try/finally so the in-flight clear + paint
   *  ALWAYS fire \u2014 audit found that a misbehaving modal helper could
   *  leave the button stuck disabled if it threw before reaching the
   *  restore.  All other writes go through paintManageUI() instead of
   *  touching the DOM directly, so the single-owner invariant holds. */
  try {
    /*-
     *  Normalize the payload: accept a bare string (a network error, an
     *  http-status-only fallback, the re-open check's `error`) and the
     *  structured body the server
     *  sends from the bot's Manage (`manage` in
     *  src/bot/position-lifecycle.js), `{ error, message, tokenId }`.
     */
    const isObj = payload && typeof payload === "object";
    const code = isObj ? payload.error : payload;
    const message = isObj ? payload.message : payload;
    log.warn("[lp-ranger] [manage] %s failed: %s", verb, code || message);
    /*-
     *  `pool-info-unavailable` (503 from Manage when the position's
     *  pool, or the pool's state, could not be read) is shown in a
     *  dedicated warning modal so the raw error message can be displayed
     *  in a scrollable code block.  Other failures keep the alert() path.
     */
    if (code === "pool-info-unavailable") {
      _showPoolInfoUnavailableModal(message, active);
      return;
    }
    const spec = _formatPositionSpec(active);
    const action = verb === "manage" ? "start managing" : "stop managing";
    const headline = `Couldn't ${action}${spec ? " " + spec : ""}:\n`;
    const refusal = poolRuleRefusal(payload);
    if (refusal !== null) {
      tell(headline + refusal.text);
      return;
    }
    const buttonLabel = verb === "manage" ? "Manage" : "Stop Managing";
    /*- A reason that names a missing V3 NFT position or an rpc failure
     *  gets a hint that LP Ranger moves to another endpoint when one keeps
     *  failing, so a second try may be answered elsewhere. */
    const looksLikeRpcFailure = /No V3 NFT position found|RPC failure/i.test(
      code || "",
    );
    let retryHint = `\n\nClick "${buttonLabel}" again to retry.`;
    if (status === 409) retryHint = "";
    else if (looksLikeRpcFailure)
      retryHint = `\n\nClick "${buttonLabel}" again to retry \u2014 LP Ranger moves to another RPC endpoint when one keeps failing.`;
    /*- alert() is intentional here — the manage flow is a deliberate
     *  user action and silent failure is what got us into the stuck-UI
     *  state this branch is fixing. */
    tell(`${headline}${code}${retryHint}`);
  } finally {
    setManageInFlight(manageKey(active), null);
    paintManageUI();
  }
}

/*- Build + show the "Pool info unavailable" warning modal.  The raw
 *  server-side `err.message` is injected via `textContent` (NOT
 *  innerHTML) so a misbehaving RPC that returned markup-laden text
 *  cannot inject HTML into the page.  Modal body is otherwise a
 *  static string template — safe to pass to `_createModal`'s
 *  innerHTML-based body slot. */
function _showPoolInfoUnavailableModal(rawMessage, active) {
  const spec = _formatPositionSpec(active);
  const specHtml = spec
    ? '<p class="9mm-pos-mgr-text-muted">Position: ' + spec + "</p>"
    : "";
  const bodyHtml =
    "<p>Bringing this position under management failed.</p>" +
    specHtml +
    '<div class="9mm-pos-mgr-err-scroll" data-pool-info-err></div>' +
    '<p class="9mm-pos-mgr-text-muted">' +
    "See the LP Ranger console log in your Terminal for additional info, " +
    'then click "Manage" again to retry &mdash; each attempt issues fresh ' +
    "RPC calls with no cached state." +
    "</p>";
  _createModal(
    "9mm-pos-mgr-pool-info-unavailable-modal",
    "9mm-pos-mgr-warning-modal",
    "Pool info unavailable — cannot manage position",
    bodyHtml,
  );
  const slot = document.querySelector("[data-pool-info-err]");
  if (slot) slot.textContent = rawMessage || "(no detail returned)";
}

/** Send the DELETE request to stop managing `active`. */
async function _sendUnmanage(active) {
  const chain = activeChainId();
  const key = compositeKey(
    chain,
    active.walletAddress,
    active.contractAddress,
    active.tokenId,
  );
  // Suppress poll-driven auto-compound sync so it doesn't race back on
  suppressAutoCompoundSync();
  const res = await fetchWithCsrf("/api/position/manage", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    _handleManageFailure(
      "unmanage",
      body.error ? body : `HTTP ${res.status}`,
      active,
      { status: res.status },
    );
    return false;
  }
  const answer = await res.json().catch(() => ({}));
  _afterUnmanaged(answer, key, active);
  return true;
}

/**
 * What a Stop Managing that the server took does to the screen.
 *
 * The answer can come minutes later, once the position's check under
 * way has finished, and the operator may have moved to another position
 * by then. What it does belongs to the position on screen: the
 * auto-compound switch, and a refetch whose first act blanks the figures
 * on screen. So it is done only when the answer names the position on
 * screen.
 *
 * Exported so a test can drive it with an answer of its own: the request
 * goes through the global `fetch`, which a test must not replace.
 *
 * @param {object} answer  The server's answer.
 * @param {string} key     The key the request named.
 * @param {object} active  The position stopped.
 * @param {Function} [refetch]  Fetches an unmanaged position's figures;
 *   `fetchUnmanagedDetails` unless a test passes its own.
 * @returns {boolean}  Whether the answer was for the screen.
 */
export function _afterUnmanaged(
  answer,
  key,
  active,
  refetch = fetchUnmanagedDetails,
) {
  if (!isAnswerForPositionOnScreen(answer, key)) {
    log.info(
      "[lp-ranger] [manage] stopped managing #%s %s; another position is on screen, so it is left as it is",
      active.tokenId,
      emojiId(String(active.tokenId)),
    );
    return false;
  }
  const acCb = g("autoCompoundToggle");
  if (acCb) acCb.checked = false;
  const acBadge = g("autoCompoundBadge");
  if (acBadge) acBadge.textContent = "OFF";
  // Position is now unmanaged — trigger unmanaged detail fetch
  // so the sync badge resolves and KPIs stay populated.
  resetLastFetchedId();
  refetch(active);
  return true;
}

/** Send the POST request to start managing `active`. */
async function _sendManage(active) {
  playSound(SOUND_MANAGE_START);
  const res = await fetchWithCsrf("/api/position/manage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      tokenId: active.tokenId,
      contract: active.contractAddress,
    }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    _handleManageFailure(
      "manage",
      body.error ? body : `HTTP ${res.status}`,
      active,
      { status: res.status },
    );
    return false;
  }
  log.info(
    "[lp-ranger] [manage] started managing #%s %s",
    active.tokenId,
    emojiId(String(active.tokenId)),
  );
  return true;
}

/**
 * Run the closed-position re-open dialog flow.  Per-position
 * setManageInFlight(key, …) prevents a duplicate POST while the
 * modal-based confirmation is open AND the bot loop spins up.
 *
 * The paint straight after setting it draws the button disabled at
 * once, which blocks a fast second click that would otherwise queue
 * another can-reopen POST + duplicate modal, and every paint keeps it
 * so until the flow ends.  Deliberately gives the button no TEXT of its
 * own — the modal that follows is the primary indicator; a "Checking…"
 * label would just flicker into the next poll's rebalance-in-progress
 * state.
 */
async function _runClosedPositionFlow(active) {
  /*- Sync-state race guard.  Defense-in-depth: the button should
   *  already be disabled when sync is incomplete (computeManageUI's
   *  syncComplete branch), but a click can still queue if the user
   *  catches the tail of an activation paint before the first poll
   *  lands.  Read the value from app state (single source of truth),
   *  NEVER from `syncBadge.classList` — see
   *  [[feedback-no-classlist-for-state]]. */
  const synced = isSyncComplete() === true;
  if (!synced) {
    log.info(
      "[lp-ranger] [reopen] Manage click ignored for #%s %s: app still syncing",
      active.tokenId,
      emojiId(String(active.tokenId)),
    );
    return;
  }
  const key = manageKey(active);
  setManageInFlight(key, _REOPEN_CHECK);
  paintManageUI();
  try {
    await runReopenFlow(active, {
      formatPositionSpec: _formatPositionSpec,
      handleManageFailure: _handleManageFailure,
    });
  } finally {
    setManageInFlight(key, null);
    paintManageUI();
  }
}

/**
 * Toggle manage / stop for the active NFT position.  Single-flight is
 * per-position via setManageInFlight(); the paint straight after setting
 * it disables the button, which also blocks a within-tick second click.
 *
 * Manage or Stop is decided from the managed set, the same state the
 * button was drawn from, never from the button or badge on the page.
 */
export async function _toggleManagePosition() {
  const active = _posStoreRef?.getActive?.();
  if (!active?.tokenId || active.positionType !== "nft") return;
  const isManaged = isPositionManaged(active.tokenId);
  const key = manageKey(active);
  /*-
   *  The re-open of a closed position: any drained NFT (liquidity=0)
   *  goes through `_runClosedPositionFlow`, whether or not the server
   *  has it in the managed set (it may, if a prior re-open started the
   *  bot loop but the rebalance aborted). The re-open flow always sends
   *  `forceRebalance: true`, and the bot's Manage honors that on a
   *  running position (`_stampReopenFlagsOnLive`), so this path serves
   *  both an auto-retired closed position and a running one whose
   *  re-open aborted. Without it, a running one would get Stop Managing
   *  (`_sendUnmanage`), and an auto-retired one a plain Manage
   *  (`_sendManage`), which sends no `forceRebalance` and so starts a
   *  loop with no re-open rebalance.
   */
  if (isPositionClosed(active)) {
    await _runClosedPositionFlow(active);
    return;
  }
  /* Clear stale history so the next poll
     renders data for the correct position. */
  clearHistory();
  resetHistoryFlag();

  setManageInFlight(key, isManaged ? _STOPPING : _STARTING);
  paintManageUI();

  try {
    if (isManaged) {
      await _sendUnmanage(active);
    } else {
      /*- Manage: fire the POST.  The Price Range Extension input
       *  stays empty until the user explicitly types a value (empty
       *  means "preserve current Range Width" via preserveRange()).
       *  The Full-Range checkbox is populated by `syncFullRangeCheckbox`
       *  on the next poll, reflecting on-chain reality for full-range
       *  positions even without a saved config flag. */
      await _sendManage(active);
    }
  } catch (err) {
    /*- Network error (fetch reject) — distinct from HTTP 4xx/5xx above. */
    _handleManageFailure(
      isManaged ? "unmanage" : "manage",
      err.message,
      active,
    );
  } finally {
    setManageInFlight(key, null);
    paintManageUI();
  }
}

/**
 * Per-poll badge + button update.  Kept as an exported function so the
 * existing caller in dashboard-data.js doesn't need a rename, but the
 * body now delegates to the single owner in dashboard-manage-ui.js —
 * all previous in-line state checks (closed gate, managed gate, in-
 * flight gate, rebalance-in-flight gate) are folded into the pure
 * compute function there.  Arguments are ignored; paintManageUI()
 * reads its own inputs from posStore + getLastStatus + isSyncComplete
 * + the wallet.
 */
export function updateManageBadge() {
  paintManageUI();
}

// ── Delegated events + Escape ───────────────────

/**
 * Bind event delegation for dynamically
 * generated elements plus the Escape-key
 * modal dismiss handler. Extracted from
 * bindAllEvents to keep the main file
 * within line-count limits.
 * @param {object} closers  Modal close fns.
 */
export function bindDelegatedEvents(closers) {
  for (const id of ["rebEventsBody", "actList"]) {
    const el = g(id);
    if (el)
      el.addEventListener("click", (e) => {
        const ic = e.target.closest("[data-copy-tx]");
        if (ic) copyWithFeedback(ic, ic.dataset.copyTx);
      });
  }

  const sg = document.querySelector(".stat-grid");
  if (sg)
    sg.addEventListener("click", (e) => {
      const b = e.target.closest("[data-copy-addr]");
      if (b) copyWithFeedback(b, b.dataset.copyAddr);
    });

  const pdm = g("poolDetailsModal");
  if (pdm)
    pdm.addEventListener("click", (e) => {
      const b = e.target.closest("[data-copy-addr]");
      if (b) copyWithFeedback(b, b.dataset.copyAddr);
    });

  document.body.addEventListener("click", (e) => {
    const b = e.target.closest("[data-dismiss-modal]");
    if (b) {
      const ov = b.closest('[class*="modal-overlay"]');
      /*- `data-busy` marks a dialog whose work is still running (e.g.
       *  Re-scan Prices mid-scan).  Dismissing it would orphan the
       *  operation with no way back to its progress. */
      if (ov && !ov.dataset.busy) ov.remove();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    // The IL/G debug popover is created and removed dynamically (no
    // hidden class), so checking for its presence in the DOM is enough.
    const ilPop = g("9mm-il-debug-popover");
    if (ilPop && closers.ilDebug) {
      closers.ilDebug();
      return;
    }

    /*- Dynamically-created overlays are checked BEFORE the static list
     *  below, because they are appended to <body> last and therefore
     *  render on top of whatever static dialog is already open.  The
     *  param-help info dialogs (circle-i buttons) are exactly this: they
     *  open ON TOP of the dialog that owns the field, so Escape has to
     *  dismiss the info dialog and reveal the form again, one layer per
     *  press.  While this check sat below the static list, Escape closed
     *  the form underneath and left the info dialog stranded — wrong for
     *  every dialog with a circle-i in it, not just the settings ones. */
    const dynTop = document.querySelector('[class*="pos-mgr-modal-overlay"]');
    if (dynTop) {
      /*- Same guard as the dismiss-button path: Escape must not close a
       *  dialog that is still working. */
      if (dynTop.dataset.busy) return;
      dynTop.remove();
      return;
    }

    const modals = [
      {
        id: "walletModal",
        close: closers.walletModal,
      },
      {
        id: "posBrowserModal",
        close: closers.posBrowser,
      },
      {
        id: "revealModal",
        close: closers.revealModal,
      },
      {
        id: "clearWalletModal",
        close: closers.clearWallet,
      },
      {
        id: "allPositionsStatsModal",
        close: closers.allPositionsStats,
      },
      {
        id: "donateOverlay",
        close: closers.donate,
      },
      {
        id: "aboutOverlay",
        close: closers.about,
      },
      /*- The Settings-menu dialogs.  telegramModal was missing from this
       *  list entirely, so Escape never dismissed it; the three below are
       *  the forms lifted out of the Settings popover.  All four hide by
       *  toggling `hidden` on the overlay, so they need no bespoke
       *  closer. */
      {
        id: "telegramModal",
        close: closeTelegramModal,
      },
      {
        id: "privacyModal",
        close: closePrivacyModal,
      },
      {
        id: "priceServicesModal",
        close: closePriceServicesModal,
      },
      {
        id: "gasFeeModal",
        close: closeGasFeeModal,
      },
      {
        id: "rpcAddModal",
        close: closeRpcAddModal,
      },
      /*-
       *  These dismiss by clicking their own button rather than by
       *  hiding the overlay from here.  Routing through the button keeps
       *  one definition of what dismissal means per dialog.
       */
      {
        id: "noPositionsModal",
        close: () => g("noPositionsClose")?.click(),
      },
      {
        id: "positionUrlModal",
        close: () => g("positionUrlClose")?.click(),
      },
      /*-
       *  The dialogs that belong to the position on screen, each closed
       *  as a switch to another position closes it
       *  (dashboard-position-dialogs.js). Escape maps to Cancel, never
       *  Confirm: on a dialog guarding a slippage above 5% or 10%, the
       *  safe reading of a keypress that means "get me out of here" is
       *  "do not apply it".
       */
      ...POSITION_MODALS,
      /*- walletUnlockModal is deliberately NOT here.  Escape must not
       *  dismiss the unlock prompt: dropping to view-only is a decision
       *  the operator makes with the dialog's own button, not something
       *  a stray keypress does for them. */
    ];
    for (const m of modals) {
      const el = g(m.id);
      if (el && !el.classList.contains("hidden")) {
        m.close();
        return;
      }
    }
    const sp = g("settingsPopover");
    if (sp && sp.classList.contains("9mm-pos-mgr-visible"))
      toggleSettingsPopover();
  });

  document.addEventListener("click", (e) => {
    const sp = g("settingsPopover");
    if (
      sp &&
      sp.classList.contains("9mm-pos-mgr-visible") &&
      !e.target.closest('[class*="pos-mgr-settings-wrap"]')
    )
      toggleSettingsPopover();
  });
}
