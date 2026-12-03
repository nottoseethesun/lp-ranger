/**
 * @file dashboard-price-services.js
 * @description The Price Services dialog, opened from the Settings gear
 * menu: the order LP Ranger asks its price services in, and the api keys
 * three of them take.
 *
 * The order is two rankings. The services that give only a token's price
 * now are asked first for a price now; the services that give a price
 * now and at a past moment are asked after them, and alone for a past
 * price. Each ranking shows one drop-down for each place in it. Choosing
 * a service for a place swaps it with the service that stood there, so a
 * ranking always names each of its services once.
 *
 * Each key has a field to paste it into and a switch that stops its use
 * without deleting it. One Save writes whatever changed: the rankings
 * and the switches in one request (`POST /api/config`), then each key
 * typed (`POST /api/api-keys`). Nothing is written before Save, so a
 * mis-click costs nothing.
 *
 * The page holds no copy of the services, their order or their keys'
 * states. The drop-downs are built here from the order the server sends
 * (`GET /api/status`), each key's switch is set from the keys the server
 * answers for (`GET /api/api-keys/status`), and each service's name is
 * the one the server logs it by (src/lib/price-service-rankings.js).
 * The rankings are shown as soon as the server gives the order; the
 * keys' states follow, since each service in use is asked about its key
 * for them.
 *
 * The first set-up runs this dialog too. The wallet's dialog opens it
 * from a button, as it opens Telegram's, before the wallet exists, when
 * the server has no password to encrypt a key with. So Save is hidden
 * then, what was entered is kept when the dialog closes, and it is sent
 * once the wallet is confirmed (`flushPendingPriceServices`).
 *
 * The module also paints the menu item's dot from the keys' states and
 * checks the keys after an unlock. Feedback goes to the Activity Log
 * through `act()`.
 */

import { g, fetchWithCsrf, act } from "./dashboard-helpers.js";
import { getLastStatus } from "./dashboard-data.js";
import {
  SERVICE_NAMES,
  RANKING_SETTINGS,
} from "../../../lib/price-service-rankings.js";

/** The dot's class for each state it shows a colour for. */
const _DOT_CLASSES = Object.freeze({
  valid: "9mm-pos-mgr-api-dot--valid",
  quota: "9mm-pos-mgr-api-dot--quota",
  invalid: "9mm-pos-mgr-api-dot--invalid",
});

/** What the dot's title says of a key in each state. */
const _STATE_WORDS = Object.freeze({
  valid: "key in use",
  quota: "key out of calls for now",
  invalid: "key refused, enter it again",
  unanswered: "key stored, its service could not be asked just now",
  locked: "key stored, wallet locked",
  disabled: "key stored, switched off",
  unsupported: "key stored, not used on this chain",
  none: "no key",
});

/** What each ranking is called in the Activity Log, by its setting. */
const _RANKING_WORDS = Object.freeze({
  currentOnlyPriceServiceOrder: "Current-only services",
  currentAndHistoricalPriceServiceOrder: "Current and historical services",
});

/** The order each ranking's drop-downs show, by the ranking's setting. */
const _shown = {};

/**
 * What the server held when the dialog was last filled: each ranking's
 * order and each key's switch. Save writes only what differs from it.
 */
const _held = { rankings: {}, switches: {} };

/*-
 *  The first set-up. The wallet's dialog opens this one from a button,
 *  as it opens Telegram's, before the wallet exists. The server then has
 *  no password to encrypt a key with, so nothing is saved from here:
 *  Save is hidden, and what was entered is kept in `_pending` when the
 *  dialog closes and sent once the wallet is confirmed
 *  (`flushPendingPriceServices`).
 */
let _fromSetup = false;

/**
 * What was entered during the first set-up and is not yet saved: the
 * settings that differ from the server's, and each key typed. Null with
 * nothing waiting.
 * @type {{patch: object, keys: Array<{service: string, key: string}>}|null}
 */
let _pending = null;

/**
 * The setting a key's switch is saved under, as the server names it
 * (src/lib/price-service-keys.js): the service, then "Enabled".
 * @param {string} service  The service, as its key is stored.
 * @returns {string}
 */
const _switchSetting = (service) => `${service}Enabled`;

/**
 * Whether two orders name the same services in the same places.
 * @param {string[]|undefined} a
 * @param {string[]|undefined} b
 * @returns {boolean}
 */
function _sameOrder(a, b) {
  return (
    Array.isArray(a) &&
    Array.isArray(b) &&
    a.length === b.length &&
    a.every((service, i) => service === b[i])
  );
}

/**
 * The colour of the menu item's dot: red when a key in use is refused,
 * orange when one is out of calls, green when every key in use is valid,
 * and none when no key is in use.
 * @param {Object<string, string>} states  Each key's state, by service.
 * @returns {string|null}  "invalid", "quota", "valid" or null.
 */
function _dotState(states) {
  const all = Object.values(states);
  for (const state of ["invalid", "quota", "valid"])
    if (all.includes(state)) return state;
  return null;
}

/**
 * Paint the menu item's dot and each key field's placeholder from the
 * keys' states.
 * @param {Object<string, string>} states  Each key's state, by service.
 */
function _paintKeyStates(states) {
  const dot = g("priceServicesDot");
  if (dot) {
    dot.classList.remove(...Object.values(_DOT_CLASSES));
    void dot.offsetWidth; // force reflow to restart animation
    const state = _dotState(states);
    if (state !== null) dot.classList.add(_DOT_CLASSES[state]);
    dot.title = Object.entries(states)
      .map(
        ([service, s]) => `${SERVICE_NAMES[service]}: ${_STATE_WORDS[s] ?? s}`,
      )
      .join("\n");
  }
  for (const [service, state] of Object.entries(states)) {
    const inp = g(`${service}KeyInput`);
    if (inp)
      inp.placeholder =
        state === "none" ? "Paste key here" : "Paste replacement key";
  }
}

/**
 * The keys' states in the server's answer: each entry that names a price
 * service and gives its state as text. Anything else in the answer, as
 * an error's words would be, is left out.
 * @param {*} answer  The answer's body, parsed.
 * @returns {Object<string, string>}
 */
function _statesIn(answer) {
  if (answer === null || typeof answer !== "object") return {};
  return Object.fromEntries(
    Object.entries(answer).filter(
      ([service, state]) =>
        SERVICE_NAMES[service] !== undefined && typeof state === "string",
    ),
  );
}

/**
 * Ask the server for each key's state, and paint the dot from it. With
 * no state learned, because the server could not be asked or answered
 * with none, the dot is left as it is: painting it blank would say no
 * key is stored.
 * @returns {Promise<Object<string, string>>}  Each key's state by
 *   service, or none when none was learned.
 */
export async function checkPriceServiceKeyStatus() {
  try {
    const res = await fetch("/api/api-keys/status");
    const states = _statesIn(await res.json());
    if (Object.keys(states).length > 0) _paintKeyStates(states);
    return states;
  } catch {
    /* network error — leave the dot as it is */
    return {};
  }
}

/**
 * Check the stored keys once the wallet is unlocked, when the server has
 * decrypted them, and say in the Activity Log which its service refuses.
 * Run by each unlock path (dashboard-wallet.js). A network error is
 * passed over: the next unlock checks again.
 * @returns {Promise<void>}
 */
export async function validateKeysAfterUnlock() {
  const states = await checkPriceServiceKeyStatus();
  for (const [service, state] of Object.entries(states))
    if (state === "invalid")
      act(
        "⚠️",
        "warning",
        `${SERVICE_NAMES[service]} Key Invalid`,
        `Your ${SERVICE_NAMES[service]} API key failed validation. ` +
          "Re-enter it in Settings → Price Services.",
      );
}

/**
 * What the save of a key learned of it, in words: a CoinGecko key's
 * type, or a DexTools key's plan.
 * @param {object} answer  The server's answer to the save.
 * @returns {string}
 */
function _learned(answer) {
  if (answer.keyType === "demo") return ", as a Demo key";
  if (answer.keyType === "paid") return ", as a paid plan's key";
  if (typeof answer.plan === "string") return `, on the ${answer.plan} plan`;
  return "";
}

/**
 * POST one price service's key to /api/api-keys and say in the Activity
 * Log how it went.
 * @param {string} service  The service the key is for.
 * @param {string} key  The key.
 * @param {string|null} pw  The wallet password, where the session is not
 *   yet unlocked and the server needs it with the key; null when the
 *   server's own copy serves.
 * @param {HTMLElement|null} inp  The field to clear on success.
 * @returns {Promise<boolean>}  Whether the key was saved.
 */
export async function savePriceServiceKey(service, key, pw, inp) {
  const name = SERVICE_NAMES[service];
  const body = { service, key };
  if (pw) body.password = pw;
  try {
    const res = await fetchWithCsrf("/api/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await res.json();
    if (d.ok) {
      if (inp) inp.value = "";
      act(
        "\u{1F511}",
        "info",
        "API Key Saved",
        `${name} key encrypted & saved${_learned(d)}`,
      );
      return true;
    }
    act("❌", "error", `${name} Key Not Saved`, d.error || "Unknown error");
  } catch (err) {
    act("❌", "error", `${name} Key Not Saved`, err.message);
  }
  return false;
}

/**
 * The settings the server holds now: the rankings and the switches.
 * @returns {Promise<object|undefined>}  `global` of the status answer,
 *   or the last poll's settings when the server cannot be asked;
 *   undefined before any poll has landed.
 */
async function _serverGlobal() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json())?.global;
  } catch {
    /*- Fall back to the polled copy; stale beats nothing. The poll keeps
     *  the status flattened, with the global settings at its top level
     *  (`flattenV2Status`, dashboard-data-cache.js), so the copy itself
     *  is what holds the rankings and the switches. */
    return getLastStatus() ?? undefined;
  }
}

/**
 * Show each place of a ranking the service that stands in it.
 * @param {string} setting  The ranking's setting.
 */
function _showOrder(setting) {
  _shown[setting].forEach((service, place) => {
    const select = g(`${setting}Place${place}`);
    if (select) select.value = service;
  });
}

/**
 * Put a service in a place of a ranking. The service that stood there
 * takes the place the chosen one leaves, so each is still named once.
 * @param {string} setting  The ranking's setting.
 * @param {number} place    The place chosen for, from 0.
 * @param {string} service  The service chosen.
 */
function _place(setting, place, service) {
  const order = _shown[setting];
  const left = order.indexOf(service);
  if (left === -1) return;
  order[left] = order[place];
  order[place] = service;
  _showOrder(setting);
}

/**
 * Build a ranking's drop-downs, one for each place, each offering every
 * service the ranking ranks. Built here so the page holds no copy of the
 * services: they are the ones the server's order names.
 * @param {string} setting  The ranking's setting, whose order `_shown`
 *   holds.
 */
function _buildRanking(setting) {
  const places = g(`${setting}Places`);
  if (!places) return;
  const order = _shown[setting];
  const services = Object.keys(SERVICE_NAMES).filter((s) => order.includes(s));
  places.replaceChildren();
  order.forEach((_service, place) => {
    const select = document.createElement("select");
    select.id = `${setting}Place${place}`;
    select.className = "9mm-pos-mgr-price-rank-select";
    for (const service of services) {
      const option = document.createElement("option");
      option.value = service;
      option.textContent = SERVICE_NAMES[service];
      select.append(option);
    }
    select.addEventListener("change", () =>
      _place(setting, place, select.value),
    );
    const number = document.createElement("span");
    number.textContent = String(place + 1);
    const row = document.createElement("label");
    row.className = "9mm-pos-mgr-price-rank-place";
    row.append(number, " ", select);
    places.append(row);
  });
  _showOrder(setting);
}

/**
 * Show one key's switch as the server holds it. The switch answers "use
 * the stored key?", which means something only when a key exists, so
 * with no key it is disabled. A key nobody has switched reads as on, as
 * the bot treats it.
 * @param {string} service  The service the key is for.
 * @param {string} state    The key's state.
 * @param {object|undefined} global  The settings the server holds.
 */
function _showSwitch(service, state, global) {
  const box = g(`${service}EnabledToggle`);
  if (!box) return;
  /*- Looked up by id, not by class.  These class names begin with a
   *  digit, which is legal in HTML but NOT in a CSS selector unless
   *  escaped — `closest(".9mm-…")` throws a DOMException, and it throws
   *  before the control is set. */
  const row = g(`${service}EnabledRow`);
  const hasKey = state !== "none";
  box.disabled = !hasKey;
  if (row) row.classList.toggle("disabled", !hasKey);
  const held = hasKey && global?.[_switchSetting(service)] !== false;
  // A flip made during the first set-up, not yet saved, stays shown.
  const chosen = _pending?.patch[_switchSetting(service)];
  box.checked = hasKey && typeof chosen === "boolean" ? chosen : held;
  box.title = hasKey
    ? "Turn off to stop using the key without deleting it"
    : `Add a ${SERVICE_NAMES[service]} API key first`;
  _held.switches[service] = held;
}

/**
 * Show both rankings as the server holds them, with any order chosen
 * during the first set-up and not yet saved laid over the server's.
 * @param {object|undefined} global  The settings the server holds.
 */
function _fillRankings(global) {
  for (const setting of RANKING_SETTINGS) {
    const order = global?.[setting];
    if (!Array.isArray(order)) continue;
    const chosen = _pending?.patch[setting];
    _shown[setting] = [...(Array.isArray(chosen) ? chosen : order)];
    _held.rankings[setting] = [...order];
    _buildRanking(setting);
  }
}

/**
 * Disable every key's switch until the server says which keys exist. A
 * switch left live from the last fill could be flipped while the keys
 * are being asked about, and the answer would then put it back.
 */
function _holdSwitches() {
  for (const inp of document.querySelectorAll(".priceServiceKeyInput")) {
    const box = g(`${inp.dataset.service}EnabledToggle`);
    if (box) box.disabled = true;
  }
}

/**
 * Fill the dialog from the server: each ranking's order, then each
 * key's state and switch.
 *
 * Called as the dialog opens, and again after a save, because saving a
 * key is the moment its switch becomes usable. The settings are read
 * from the server and not from the last poll, which is up to one
 * interval stale: a dialog reopened within seconds of a save would show
 * the order and the switches as they were before it.
 *
 * The rankings come first and wait for nothing else. The keys' states
 * need each service in use to answer about its key, which can take
 * seconds, or far longer when a service is failing, and that is when an
 * operator comes here to change the order.
 * @returns {Promise<Object<string, string>>}  Each key's state by
 *   service, as the server just answered.
 */
export async function refreshPriceServicesDialog() {
  _holdSwitches();
  const global = await _serverGlobal();
  _fillRankings(global);
  const states = await checkPriceServiceKeyStatus();
  for (const [service, state] of Object.entries(states))
    _showSwitch(service, state, global);
  return states;
}

/**
 * What Save is to write to the settings: each ranking whose order was
 * changed, and each switch that was flipped. A switch with no key
 * behind it is disabled, so it cannot be flipped and records nothing.
 * @returns {object}  The patch for `POST /api/config`; empty when
 *   nothing changed.
 */
function _changes() {
  const patch = {};
  for (const setting of RANKING_SETTINGS)
    if (
      Array.isArray(_shown[setting]) &&
      !_sameOrder(_shown[setting], _held.rankings[setting])
    )
      patch[setting] = [..._shown[setting]];
  for (const service of Object.keys(_held.switches)) {
    const box = g(`${service}EnabledToggle`);
    if (box && box.checked !== _held.switches[service])
      patch[_switchSetting(service)] = box.checked;
  }
  return patch;
}

/**
 * Say in the Activity Log what a saved patch changed.
 * @param {object} patch  What was written.
 */
function _logChanges(patch) {
  for (const setting of RANKING_SETTINGS)
    if (patch[setting] !== undefined)
      act(
        "\u{1F4B1}",
        "info",
        "Price Service Order Saved",
        `${_RANKING_WORDS[setting]}: ` +
          patch[setting].map((s) => SERVICE_NAMES[s]).join(", then "),
      );
  for (const service of Object.keys(_held.switches)) {
    const on = patch[_switchSetting(service)];
    if (on === undefined) continue;
    const name = SERVICE_NAMES[service];
    console.log(`[lp-ranger] ${name} key usage set to ${on ? "on" : "off"}`);
    act(
      "\u{1F511}",
      "info",
      on ? `${name} Key On` : `${name} Key Off`,
      on
        ? `Price lookups will use your ${name} key.`
        : `Price lookups will not use your ${name} key. The key is kept.`,
    );
  }
}

/**
 * Send changed rankings and switches to the server, in one request, and
 * say in the Activity Log how it went.
 * @param {object} patch  The settings to write, as `_changes` gives them.
 * @returns {Promise<boolean>}  Whether the server took them.
 */
async function _sendPatch(patch) {
  try {
    const res = await fetchWithCsrf("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    if (d.ok === false) throw new Error(d.error || "Unknown error");
    _logChanges(patch);
    return true;
  } catch (err) {
    act("❌", "error", "Save Failed", err.message);
    return false;
  }
}

/**
 * Write the changed rankings and switches.
 * @returns {Promise<string>}  "none" when nothing had changed, "saved"
 *   when the server took the changes, or "refused" when it did not; the
 *   dialog then shows what the server holds again.
 */
async function _saveChanges() {
  const patch = _changes();
  if (Object.keys(patch).length === 0) return "none";
  if (await _sendPatch(patch)) return "saved";
  /*- Put the dialog back to what the server holds: leaving it showing
   *  an order or a switch the server never accepted is how a setting
   *  comes to look as though it works when it does not. */
  await refreshPriceServicesDialog();
  return "refused";
}

/**
 * Each key typed into the dialog, with the field it was typed into. The
 * key fields are found on the page, each naming its service
 * (`data-service`), and not from the keys the server last answered for:
 * a key typed while the server could not be asked about the keys is
 * still saved, or its failure said.
 * @returns {Array<{service: string, key: string, inp: HTMLElement}>}
 */
function _typedKeys() {
  const typed = [];
  for (const inp of document.querySelectorAll(".priceServiceKeyInput")) {
    const key = inp.value.trim();
    if (key) typed.push({ service: inp.dataset.service, key, inp });
  }
  return typed;
}

/**
 * Save each key typed into the dialog.
 * @param {string|null} pw  The wallet's password, or null for the
 *   server's own copy, as `savePriceServiceKey` takes it.
 * @returns {Promise<{saved: string[], failed: boolean}>}  The services
 *   whose key was saved, and whether any save failed.
 */
async function _saveTypedKeys(pw) {
  const saved = [];
  let failed = false;
  for (const { service, key, inp } of _typedKeys()) {
    if (await savePriceServiceKey(service, key, pw, inp)) saved.push(service);
    else failed = true;
  }
  return { saved, failed };
}

/**
 * Say in the Activity Log what each service made of the key just saved.
 * @param {string[]} services  The services whose key was saved.
 * @param {Object<string, string>} states  Each key's state, by service.
 */
function _logKeyVerdicts(services, states) {
  for (const service of services) {
    const name = SERVICE_NAMES[service];
    const state = states[service];
    if (state === "valid")
      act("✅", "info", `${name} Key Valid`, "API key verified — working");
    else if (state === "quota")
      act(
        "⚠️",
        "warning",
        `${name} Key Out of Calls`,
        `${name} takes the key, but it has no calls left for now`,
      );
    else if (state === "invalid")
      act(
        "⚠️",
        "warning",
        `${name} Key Invalid`,
        `Saved but ${name} rejected the key — check it`,
      );
    else if (state === "unanswered")
      act(
        "⚠️",
        "warning",
        `${name} Key Not Checked`,
        `Saved, but ${name} could not be asked about the key just now`,
      );
  }
}

/**
 * Write what the dialog holds: the changed rankings and switches, then
 * each key typed, with the server's own copy of the wallet password.
 * @returns {Promise<boolean>}  As `savePriceServices` answers.
 */
async function _saveAll() {
  const settings = await _saveChanges();
  const { saved, failed } = await _saveTypedKeys(null);
  /*- Fill the dialog again once something was written: what was saved
   *  is now what the server holds, and a key that now exists has a
   *  switch to use. With nothing written the services are not asked
   *  about their keys again. */
  if (settings === "saved" || saved.length > 0) {
    const states = await refreshPriceServicesDialog();
    /*- Each service says what it makes of its new key. An invalid or
     *  out-of-calls verdict is information, not a failed save. */
    _logKeyVerdicts(saved, states);
  }
  return settings !== "refused" && !failed;
}

/**
 * The dialog's Save.
 *
 * The button is disabled until the save has settled: a key can take
 * seconds to save, since its service is asked about it first, and a
 * second click meanwhile would send everything again.
 *
 * Save writes what the dialog shows, and that holds whatever a first
 * set-up left unsaved: its order is laid over the server's and its keys
 * are still in their fields. So nothing is kept waiting for the wallet
 * past a Save. Kept, it would be sent again when a wallet is confirmed,
 * over whatever was saved here since.
 *
 * Returns whether the dialog is finished with, so the click handler can
 * close it. Reported, not closed here, to keep this module from
 * importing the dialog module that already imports it.
 * @returns {Promise<boolean>}  True when everything was saved. False
 *   when something was refused and the operator needs the dialog still
 *   open to correct it: a key that failed stays in its field.
 */
export async function savePriceServices() {
  const btn = g("priceServicesSaveBtn");
  if (btn) btn.disabled = true;
  _pending = null;
  try {
    return await _saveAll();
  } finally {
    if (btn) btn.disabled = false;
  }
}

/**
 * Show the dialog as the first set-up shows it, or as Settings does:
 * during set-up Save is hidden and a line says when the choices are
 * saved.
 * @param {boolean} setup  Whether the dialog is open from the set-up.
 */
function _showAsSetup(setup) {
  const btn = g("priceServicesSaveBtn");
  if (btn) btn.hidden = setup;
  const note = g("priceServicesSetupNote");
  if (note) note.hidden = !setup;
}

/**
 * Mark the dialog as opened from the first set-up's dialog
 * (dashboard-settings-dialogs.js `openPriceServicesFromSetup`), before
 * the wallet exists.
 */
export function beginPriceServicesSetup() {
  _fromSetup = true;
  _showAsSetup(true);
}

/**
 * The dialog is closing. Opened from the first set-up, it keeps what
 * was entered until the wallet is confirmed; opened from Settings, it
 * keeps nothing.
 * @returns {boolean}  Whether the dialog had been opened from the first
 *   set-up, whose own dialog is then to be shown again.
 */
export function endPriceServicesSetup() {
  if (!_fromSetup) return false;
  _fromSetup = false;
  _showAsSetup(false);
  const patch = _changes();
  const keys = _typedKeys().map(({ service, key }) => ({ service, key }));
  const entered = Object.keys(patch).length > 0 || keys.length > 0;
  _pending = entered ? { patch, keys } : null;
  if (entered)
    console.log(
      "[lp-ranger] Price Services: choices kept until wallet setup completes",
    );
  return true;
}

/**
 * Save what was entered in the dialog during the first set-up, now that
 * the wallet exists and the server has its password to encrypt a key
 * with (dashboard-wallet.js `confirmWallet`). The settings go first,
 * then each key with the wallet's password, and each service is then
 * asked what it makes of its new key, as after the dialog's own Save.
 * Each outcome is told in the Activity Log, and nothing is kept for a
 * second try: a key its service refused would be refused again, and
 * Settings → Price Services takes another.
 * @param {string} password  The password the wallet is saved under.
 * @returns {Promise<void>}
 */
export async function flushPendingPriceServices(password) {
  const pending = _pending;
  if (pending === null) return;
  _pending = null;
  if (Object.keys(pending.patch).length > 0) await _sendPatch(pending.patch);
  const saved = [];
  for (const { service, key } of pending.keys) {
    const inp = g(`${service}KeyInput`);
    if (await savePriceServiceKey(service, key, password, inp))
      saved.push(service);
  }
  if (saved.length === 0) return;
  const states = await checkPriceServiceKeyStatus();
  _logKeyVerdicts(saved, states);
}
