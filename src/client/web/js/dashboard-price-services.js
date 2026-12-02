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
 * (`GET /api/status`), the keys' rows are found from the keys the server
 * answers for (`GET /api/api-keys/status`), and each service's name is
 * the one the server logs it by (src/lib/price-service-rankings.js).
 *
 * The module also paints the menu item's dot from the keys' states,
 * checks the keys after an unlock, and saves the optional CoinGecko key
 * typed in Wallet Setup. Feedback goes to the Activity Log through
 * `act()`.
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
 * Save the optional CoinGecko API key typed in Wallet Setup, with the
 * wallet's new password, as the wallet is created or imported
 * (dashboard-wallet.js `confirmWallet`). The first of the setup tabs'
 * key boxes that holds a key is the one saved; with none, nothing.
 * @param {string} password  The password the wallet is saved under.
 * @returns {Promise<void>}
 */
export async function saveSetupCoinGeckoKey(password) {
  const inputs = document.querySelectorAll(".setupCoinGeckoKeyInput");
  const inp = Array.from(inputs).find((el) => el.value.trim());
  if (!inp) return;
  await savePriceServiceKey("coingecko", inp.value.trim(), password, inp);
}

/**
 * The settings the server holds now: the rankings and the switches.
 * @returns {Promise<object|undefined>}  `global` of the status answer,
 *   or the last poll's when the server cannot be asked.
 */
async function _serverGlobal() {
  try {
    const res = await fetch("/api/status");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json())?.global;
  } catch {
    /*- Fall back to the polled copy; stale beats nothing. */
    return getLastStatus()?.global;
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
  box.checked = hasKey && global?.[_switchSetting(service)] !== false;
  box.title = hasKey
    ? "Turn off to stop using the key without deleting it"
    : `Add a ${SERVICE_NAMES[service]} API key first`;
  _held.switches[service] = box.checked;
}

/**
 * Fill the dialog from the server: each ranking's order, and each key's
 * state and switch.
 *
 * Called as the dialog opens, and again after a save, because saving a
 * key is the moment its switch becomes usable. The settings are read
 * from the server and not from the last poll, which is up to one
 * interval stale: a dialog reopened within seconds of a save would show
 * the order and the switches as they were before it.
 * @returns {Promise<Object<string, string>>}  Each key's state by
 *   service, as the server just answered.
 */
export async function refreshPriceServicesDialog() {
  const states = await checkPriceServiceKeyStatus();
  const global = await _serverGlobal();
  for (const [service, state] of Object.entries(states))
    _showSwitch(service, state, global);
  for (const setting of RANKING_SETTINGS) {
    const order = global?.[setting];
    if (!Array.isArray(order)) continue;
    _shown[setting] = [...order];
    _held.rankings[setting] = [...order];
    _buildRanking(setting);
  }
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
 * Write the changed rankings and switches, in one request.
 * @returns {Promise<string>}  "none" when nothing had changed, "saved"
 *   when the server took the changes, or "refused" when it did not; the
 *   dialog then shows what the server holds again.
 */
async function _saveChanges() {
  const patch = _changes();
  if (Object.keys(patch).length === 0) return "none";
  try {
    const res = await fetchWithCsrf("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const d = await res.json();
    if (d.ok === false) throw new Error(d.error || "Unknown error");
    _logChanges(patch);
    return "saved";
  } catch (err) {
    /*- Put the dialog back to what the server holds: leaving it showing
     *  an order or a switch the server never accepted is how a setting
     *  comes to look as though it works when it does not. */
    await refreshPriceServicesDialog();
    act("❌", "error", "Save Failed", err.message);
    return "refused";
  }
}

/**
 * Save each key typed into the dialog. The key fields are found on the
 * page, each naming its service (`data-service`), and not from the keys
 * the server last answered for: a key typed while the server could not
 * be asked about the keys is still saved, or its failure said.
 * @returns {Promise<{saved: string[], failed: boolean}>}  The services
 *   whose key was saved, and whether any save failed.
 */
async function _saveTypedKeys() {
  const saved = [];
  let failed = false;
  for (const inp of document.querySelectorAll(".priceServiceKeyInput")) {
    const key = inp.value.trim();
    if (!key) continue;
    const { service } = inp.dataset;
    if (await savePriceServiceKey(service, key, null, inp)) saved.push(service);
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
  }
}

/**
 * The dialog's Save: the changed rankings and switches, then each key
 * typed, with the server's own copy of the wallet password.
 *
 * Returns whether the dialog is finished with, so the click handler can
 * close it. Reported, not closed here, to keep this module from
 * importing the dialog module that already imports it.
 * @returns {Promise<boolean>}  True when everything was saved. False
 *   when something was refused and the operator needs the dialog still
 *   open to correct it: a key that failed stays in its field.
 */
export async function savePriceServices() {
  const settings = await _saveChanges();
  const { saved, failed } = await _saveTypedKeys();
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
