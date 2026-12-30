/**
 * @file src/client/web/js/dashboard-sounds.js
 * @description
 * Sound-effect playback for the dashboard.  A single master "Sounds" toggle
 * (Settings popover) controls whether UI-action sounds play.  State is
 * persisted in localStorage under the `9mm_sounds_enabled` key; when that
 * key is absent, the default is `soundsEnabled`, a setting the server
 * sends (`dashboard-ui-settings.js`).
 *
 * Each sound lives under `src/client/web/media/` and is played as a one-shot
 * `Audio` element.  Use `playSound(path)` for toggle-gated playback and
 * `playSoundAlways(path)` for sounds that should play regardless of the
 * master toggle (e.g. the About-page Easter Egg).
 */

"use strict";

import { log } from "./dashboard-log.js";
import { assetUrl } from "./dashboard-asset-url.js";
import { g } from "./dashboard-helpers.js";
import { isBrowserPaused, isStaleForUiPurposes } from "./dashboard-idle.js";
import {
  uiSetting,
  uiSettingsLoaded,
  uiSettingsReady,
} from "./dashboard-ui-settings.js";

/** localStorage key for the master Sounds toggle. Value: "0" or "1". */
const _LS_KEY = "9mm_sounds_enabled";

/** Path to the sound played when the user clicks "Manage Position" on the NFT panel. */
export const SOUND_MANAGE_START =
  "/media/TheTexasRangers-by-Harry-McClintock_3m14p6s_to_3m17p8s.mp3";

/** Path to the sound played on successful rebalance (automatic or manual). */
export const SOUND_REBALANCE_SUCCESS =
  "/media/TheTexasRangers-by-Harry-McClintock_2m31p3s_to_2m36p8s.mp3";

/** Path to the sound played on successful compound (automatic or manual). */
export const SOUND_COMPOUND_SUCCESS =
  "/media/TheTexasRangers-by-Harry-McClintock_first26p3sec.mp3";

/** Full-track path for the About dialog Easter Egg (plays regardless of master toggle). */
export const SOUND_ABOUT_EASTER_EGG =
  "/media/TheTexasRangers-by-Harry-McClintock.mp3";

/** Path to the LP Ranger Tune played when the user clicks "LP" or "Ranger" in the header title. */
export const SOUND_LP_RANGER_TUNE =
  "/media/Ride%20Your%20LP%20Ranges%20with%20the%20Trusty%20LP%20Ranger.mp3";

/**
 * Whether the master Sounds toggle is enabled: the browser's saved
 * choice, else `soundsEnabled`, the first-visit default the server sends.
 * Until the server has sent it, a browser with no saved choice plays
 * nothing.
 * @returns {boolean}
 */
export function isSoundsEnabled() {
  let saved = null;
  try {
    saved = localStorage.getItem(_LS_KEY);
  } catch {
    /* storage unavailable: no saved choice */
  }
  if (saved !== null) return saved === "1";
  return uiSettingsLoaded() ? uiSetting("soundsEnabled") : false;
}

/**
 * Play a sound file, gated on the master Sounds toggle AND on browser
 * idle state.  Idle-gating keeps rebalance and compound jingles from
 * playing while nobody is at the tab — the polling-driven trackers in
 * this module call `playSound` whenever a position's `lastRebalanceAt` /
 * `lastCompoundAt` moves forward after the first poll, unless the event
 * fired before the tab last woke from idle (`isStaleForUiPurposes`,
 * `dashboard-idle.js`), so the polls that go on while the dashboard is
 * idle-paused would otherwise play them.  Activity events unpause
 * synchronously in `dashboard-idle.js`
 * (focus/click/key/touch/wheel/pointer), so a
 * click-driven `playSound` reaches this gate after the flag has flipped
 * back to `false`.  See docs/architecture.md "Idle-Driven Price-Lookup
 * Pause" for the full state machine.
 *
 * Failures (autoplay policy, missing file, decoding errors) are swallowed
 * so the calling UI flow is never disrupted.
 *
 * @param {string} path  URL path relative to the site root.
 */
/**
 * Pure gate decision for `playSound`.  Returns true when the sound
 * should actually reach `playSoundAlways`.  It is false when the master
 * Sounds toggle is off or the browser is idle-paused, and true
 * otherwise; `playSound` reads both flags before it asks.  Extracted so
 * tests can drive the gate directly
 * without needing to control cross-module singleton state
 * (`_browserHasPaused` in `dashboard-idle.js` etc.).
 * @param {boolean} soundsEnabled  Master Sounds toggle (via `isSoundsEnabled`).
 * @param {boolean} browserPaused  Idle flag (via `isBrowserPaused`).
 * @returns {boolean}
 */
export function _playSoundGate(soundsEnabled, browserPaused) {
  if (!soundsEnabled) return false;
  if (browserPaused) return false;
  return true;
}

export function playSound(path) {
  if (_playSoundGate(isSoundsEnabled(), isBrowserPaused())) {
    playSoundAlways(path);
  }
}

/**
 * Play a sound file regardless of the master Sounds toggle.
 * Reserved for explicit user actions like the About-page Easter Egg.
 * @param {string} path  URL path relative to the site root.
 */
export function playSoundAlways(path) {
  try {
    const audio = new Audio(assetUrl(path));
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch((err) => log.warn("[sounds] play failed:", path, err));
    }
  } catch (err) {
    log.warn("[sounds] instantiation failed:", path, err);
  }
}

/**
 * Handler for the Settings popover's "Sounds" checkbox.
 * Reads the checkbox state and persists it to localStorage.
 */
export function _toggleSounds() {
  const on = g("soundsSwitch")?.checked;
  try {
    localStorage.setItem(_LS_KEY, on ? "1" : "0");
    log.info("[sounds] master toggle:", on ? "on" : "off");
  } catch {
    /* localStorage unavailable; keep in-memory behavior */
  }
}

/**
 * Restore the Sounds checkbox state on page load, once the server has
 * sent the dashboard's settings, so a fresh browser (no saved choice)
 * shows the operator-configured default.
 * @returns {Promise<void>}
 */
export async function restoreSoundsToggle() {
  await uiSettingsReady;
  const sw = g("soundsSwitch");
  if (sw) sw.checked = isSoundsEnabled();
}

/**
 * Bind the Sounds checkbox change handler.  Separated from the main
 * event-binding module to keep `dashboard-events.bindAllEvents` within
 * its complexity / line-count limits.
 */
export function bindSoundsToggle() {
  const sw = g("soundsSwitch");
  if (sw) sw.addEventListener("change", _toggleSounds);
}

/* ── Event-driven sound triggers ─────────────────────────────────────────
 * Tracks per-position "last event timestamp" so sounds fire on a change
 * without re-firing on fresh page loads / wallet switches (when the
 * server state already has historical timestamps). Call `primeSoundTrackers()`
 * at the end of the first status-poll pass; call `resetSoundTrackers()` on
 * wallet switch (inside resetPollingState).
 */
const _rebSeen = new Map();
const _compoundSeen = new Map();
let _trackersPrimed = false;

/**
 * Normalize a `lastRebalanceAt` or `lastCompoundAt` value into ms since
 * epoch. The bot writes the former as numeric ms, from `Date.now()`
 * (`_notifyRebalance` in src/bot/bot-recorder.js, `updateCleanupState`
 * in src/bot/bot-cycle-residual.js), and the latter as an ISO string
 * (`recordCompound` in src/bot/bot-cycle-compound.js stores
 * `result.timestamp`, which src/bot/compounder.js builds with
 * `new Date().toISOString()`). Null for input it cannot read, so the
 * staleness gate fails open.
 * @param {number|string|null|undefined} v
 * @returns {number|null}
 */
export function _toMs(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const ms = Date.parse(v);
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

/**
 * Pure gate for polling-driven event sounds (rebalance / compound).
 * Combines the "changed since last seen" check, the "trackers primed"
 * gate, and the wake-staleness filter into a single decision so tests
 * can pin the boundary semantics without needing to mutate the
 * per-key seen-Maps.  Callers still own the seen-Map update.
 * @param {number|string|null|undefined} eventAt  Server-side event
 *   timestamp: ms since the epoch for a rebalance, an ISO 8601 string for
 *   a compound (see `_toMs`).
 * @param {number|string|null|undefined} seenAt   The value last seen for
 *   this key, in the same form.
 * @param {boolean} trackersPrimed          First-poll-primed flag.
 * @param {boolean} isStale                 `isStaleForUiPurposes(eventMs)`.
 * @returns {boolean}                       true → caller should invoke playSound.
 */
export function _shouldFireEventSound(
  eventAt,
  seenAt,
  trackersPrimed,
  isStale,
) {
  if (!eventAt) return false;
  if (eventAt === seenAt) return false;
  if (!trackersPrimed) return false;
  if (isStale) return false;
  return true;
}

/** Fire rebalance-success sound if the value changed (post-priming). */
export function checkRebalanceSound(key, lastRebalanceAt) {
  const seenAt = _rebSeen.get(key);
  if (!lastRebalanceAt || lastRebalanceAt === seenAt) return;
  _rebSeen.set(key, lastRebalanceAt);
  const eventMs = _toMs(lastRebalanceAt);
  const isStale = eventMs !== null && isStaleForUiPurposes(eventMs);
  if (
    _shouldFireEventSound(lastRebalanceAt, seenAt, _trackersPrimed, isStale)
  ) {
    playSound(SOUND_REBALANCE_SUCCESS);
  }
}

/** Fire compound-success sound if the value changed (post-priming). */
export function checkCompoundSound(key, lastCompoundAt) {
  const seenAt = _compoundSeen.get(key);
  if (!lastCompoundAt || lastCompoundAt === seenAt) return;
  _compoundSeen.set(key, lastCompoundAt);
  const eventMs = _toMs(lastCompoundAt);
  const isStale = eventMs !== null && isStaleForUiPurposes(eventMs);
  if (_shouldFireEventSound(lastCompoundAt, seenAt, _trackersPrimed, isStale)) {
    playSound(SOUND_COMPOUND_SUCCESS);
  }
}

/** Mark trackers primed (call after first poll-response processing). */
export function primeSoundTrackers() {
  _trackersPrimed = true;
}

/** Clear trackers + un-prime (call on wallet switch). */
export function resetSoundTrackers() {
  _rebSeen.clear();
  _compoundSeen.clear();
  _trackersPrimed = false;
}

/**
 * Bind the About-dialog Easter Egg button.  Plays the full Texas Rangers
 * track via `playSoundAlways` — explicitly bypasses the master toggle
 * because the button is an opt-in user action.
 */
export function bindAboutEasterEgg() {
  const btn = g("aboutEasterEggBtn");
  if (btn)
    btn.addEventListener("click", () =>
      playSoundAlways(SOUND_ABOUT_EASTER_EGG),
    );
}

/**
 * Bind the header title "LP" / "Ranger" tune triggers.  Plays the
 * full LP Ranger Tune via `playSoundAlways` — explicitly bypasses the
 * master toggle because the click is an opt-in user action.  Native
 * <button> elements give Enter/Space activation for keyboard users
 * for free.
 */
export function bindTitleTune() {
  const play = () => playSoundAlways(SOUND_LP_RANGER_TUNE);
  ["titleTuneLP", "titleTuneRanger"].forEach((id) => {
    const el = g(id);
    if (el) el.addEventListener("click", play);
  });
}
