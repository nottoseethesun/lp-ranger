"use strict";

/**
 * @file util/bookkeeping/saved-keys.js
 * @module bookkeeping/saved-keys
 * @description
 * The api keys of the price services, opened for a run of the
 * bookkeeping report when any is saved. The report needs none.
 *
 * The report prices each coin at a past moment, and three price services
 * give such a price: CoinGecko, DefiLlama and Moralis. CoinGecko answers
 * with no key, through GeckoTerminal, for the last 180 days, and
 * DefiLlama takes no key, so a run with no key saved prices with those
 * two. A key adds to that. With a CoinGecko key, CoinGecko takes more
 * requests a minute and gives a coin it lists a price older than 180
 * days. Moralis answers only with a key, and prices a coin at the
 * transaction's block. The keys are LP Ranger's own: its api-key store
 * (src/lib/api-key-store.js) keeps each in
 * `app-config/user-configurable/api-keys.json`, encrypted with the
 * wallet's password. The report saves none. `npm run api-keys` and the
 * dashboard's Price Services dialog do.
 *
 * With no such key saved, a run says so and prices with no key. With one
 * saved, it asks for the wallet's password, typed in the terminal
 * through LP Ranger's own prompt (src/lib/ask-password.js), which shows
 * nothing of what is typed. The password is never an argument, which
 * shell history and `ps` would keep, and it is saved nowhere. The report
 * needs neither the wallet nor its private key, and never unlocks the
 * wallet: the password opens only the keys, and the prompt says so.
 * Enter alone, with nothing typed, leaves the keys closed, and the run
 * prices with no key. Otherwise the keys are opened as the server and
 * the headless bot open them (`openPriceServiceKeys`,
 * src/lib/price-service-keys.js), and held in memory only, in
 * src/lib/api-key-holder.js, where the price library reads them. A
 * password that opens none of them stops the run, since it is most
 * likely mistyped. One that opens some goes on with those: a key saved
 * before the wallet was imported again under a new password opens only
 * with the old one.
 *
 * Each service is then asked about its key once, before anything is
 * priced, so a run says at its start which keys it prices with. A key
 * its service refuses is set aside for the run, and the run goes on
 * without it. A key that is out of calls stays: its service refuses it
 * until it has calls again, and the other services answer meanwhile. A
 * service that does not answer the check is asked again as the run
 * prices. Each prints one line, and none stops the run, because no key
 * is needed.
 *
 * A tool under util/ reads LP Ranger's core settings and none of its
 * preferences. The switch beside a key in the dashboard is a
 * preference, so the report uses its CoinGecko and Moralis keys
 * whatever their switches say. DexTools gives no past price, so the
 * report has no use for its key: the prompt does not name it and
 * DexTools is not asked about it. Saved beside one of the other two, it
 * is decrypted with them, since the one function opens every saved key,
 * and is sent nowhere.
 *
 * `openSavedKeys` is called once by the report's entry point
 * (./coins-in-transactions-on-wallet/index.js), after the run has taken
 * the lock on the cache of prices and read the order the services are
 * asked in.
 */

const { askPassword } = require("../../src/lib/ask-password");
const { hasEncryptedKey } = require("../../src/lib/api-key-store");
const { setServiceEnabled } = require("../../src/lib/api-key-holder");
const {
  SERVICE_NAMES,
  RANKINGS,
} = require("../../src/lib/price-service-rankings");
const {
  KEYED_SERVICE_NAMES,
  openPriceServiceKeys,
  pingPriceServiceKey,
} = require("../../src/lib/price-service-keys");

/** Where LP Ranger keeps its api keys, as the report's messages name it. */
const STORE_FILE = "app-config/user-configurable/api-keys.json";

/** The two ways a key is saved, as the report's messages name them. */
const WAYS_TO_SAVE =
  "`npm run api-keys`, or the dashboard's Settings → Price Services";

/*-
 *  The services whose key a run can use: those that take a key and give
 *  a price at a past moment, the only kind of price a report asks for.
 */
const REPORT_KEY_SERVICES = Object.freeze(
  RANKINGS.currentAndHistoricalPriceServiceOrder.filter((service) =>
    KEYED_SERVICE_NAMES.includes(service),
  ),
);

/**
 * An error that stops the run over its keys. Its message says what
 * happened and what to do.
 * @param {string} message
 * @returns {Error}  With `keyRefused` set.
 */
function refused(message) {
  return Object.assign(new Error(message), { keyRefused: true });
}

/**
 * Services named for a sentence: "CoinGecko", "CoinGecko and Moralis".
 * @param {string[]} services  As their keys are stored.
 * @param {string} joiner  The word before the last name: "and" or "or".
 * @returns {string}
 */
function _named(services, joiner) {
  const names = services.map((service) => SERVICE_NAMES[service]);
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} ${joiner} ${names.at(-1)}`;
}

/**
 * The saved keys of some services, named for a sentence: "the saved
 * CoinGecko api key", "the saved CoinGecko and Moralis api keys".
 * @param {string[]} services  As their keys are stored.
 * @returns {string}
 */
function _savedKeys(services) {
  const keys = services.length === 1 ? "api key" : "api keys";
  return `the saved ${_named(services, "and")} ${keys}`;
}

/**
 * The prompt for the password that opens the saved keys, the wallet's.
 * @param {string[]} saved  The services whose keys are saved.
 * @returns {string}
 */
function passwordPrompt(saved) {
  return (
    `LP Ranger's wallet password, to open ${_savedKeys(saved)} ` +
    "(Enter alone runs with no key): "
  );
}

/**
 * What a run with no key to open says.
 * @returns {string}
 */
function noKeyNote() {
  return (
    `No ${_named(REPORT_KEY_SERVICES, "or")} api key is saved, so the ` +
    "report prices with the price services that need none: CoinGecko, " +
    "through GeckoTerminal, which reaches back 180 days, and DefiLlama, " +
    "for the coins it covers. To price an older day of a coin DefiLlama " +
    `does not cover, save a key with ${WAYS_TO_SAVE}.`
  );
}

/**
 * Ask a service about the key held for it, and say what it answers when
 * that is anything but a key it takes. A key the service refuses is set
 * aside for the run, so no request is sent with it.
 * @param {string} service  As its key is stored.
 * @param {Function} ping  Answers "valid", "quota", "invalid" or
 *   "unsupported", as `pingPriceServiceKey` does, or throws when the
 *   service cannot be asked.
 * @param {Function} say  Prints a line.
 * @returns {Promise<boolean>}  Whether the run prices with the key.
 */
async function _checkKey(service, ping, say) {
  const name = SERVICE_NAMES[service];
  let state;
  try {
    state = await ping(service);
  } catch (error) {
    say(
      `${name} did not answer the check of its api key: ${error.message}. ` +
        `The report goes on, and asks ${name} again as it prices.`,
    );
    return true;
  }
  if (state === "invalid") {
    setServiceEnabled(service, false);
    say(
      `${name} refused its api key saved in ${STORE_FILE}, so the report ` +
        `goes on without that key. To use a ${name} key again, save a new ` +
        `one with ${WAYS_TO_SAVE}.`,
    );
    return false;
  }
  if (state === "unsupported") {
    say(`${name} is not asked on this blockchain, so its api key is not used.`);
    return false;
  }
  if (state === "quota")
    say(
      `${name} takes its api key, but the key is out of calls for now, so ` +
        "the other price services answer until it has calls again.",
    );
  return true;
}

/**
 * Ask for the password that opens the saved keys.
 * @param {Function} ask  Prompts and answers what is typed.
 * @param {string[]} saved  The services whose keys are saved.
 * @returns {Promise<string>}  What was typed; empty for Enter alone.
 * @throws {Error}  With `keyRefused` set, when the prompt closed with
 *   nothing typed: it answers null then, having said why
 *   (src/lib/ask-password.js).
 */
async function _typedPassword(ask, saved) {
  const answer = await ask(passwordPrompt(saved));
  if (answer === null)
    throw refused(
      "Nothing was typed: the prompt closed first. Run the report again " +
        "in a terminal you can type into.",
    );
  return answer;
}

/**
 * Open the saved keys with a password, and say which it did not open.
 * @param {string[]} saved  The services whose keys are saved.
 * @param {string} password  What was typed.
 * @param {Function} say  Prints a line.
 * @returns {Promise<string[]>}  The services whose keys were opened.
 * @throws {Error}  With `keyRefused` set, when the password opened none.
 */
async function _opened(saved, password, say) {
  const all = await openPriceServiceKeys({ password, globalCfg: undefined });
  const opened = saved.filter((service) => all.includes(service));
  if (opened.length === 0)
    throw refused(
      `That password did not open ${_savedKeys(saved)}, which LP Ranger ` +
        `keeps in ${STORE_FILE}. Run again with LP Ranger's wallet ` +
        "password, or press Enter alone at the prompt to run with no key. " +
        "If that is the password you typed: a key saved before the wallet " +
        "was imported again under a new password opens only with the old " +
        `one. Save each key again with ${WAYS_TO_SAVE}.`,
    );
  const closed = saved.filter((service) => !opened.includes(service));
  if (closed.length > 0)
    say(
      `That password did not open ${_savedKeys(closed)}, so the report ` +
        "goes on with what it opened. A key saved before the wallet was " +
        "imported again under a new password opens only with the old " +
        `one. Save each such key again with ${WAYS_TO_SAVE}.`,
    );
  /*-
   *  Each of the report's keys that opened is used, whatever its switch
   *  in the dashboard says: a tool reads none of the app's preferences.
   */
  for (const service of opened) setServiceEnabled(service, true);
  return opened;
}

/**
 * Put the saved keys of the price services in memory for the run, where
 * any is saved, and have each service check its key.
 *
 * @param {{ask?: Function, ping?: Function, say?: Function}} [deps]
 *   Tests pass answers to the prompt, a stand-in for the services, and a
 *   way to hear what is printed.
 * @returns {Promise<string[]>}  The services whose keys the run prices
 *   with; none when no key is saved, when nothing was typed, or when
 *   every key opened is refused.
 * @throws {Error}  With `keyRefused` set, when the prompt closed with
 *   nothing typed, or the password opened none of the saved keys; its
 *   message says what to do.
 */
async function openSavedKeys(deps = {}) {
  const ask = deps.ask === undefined ? askPassword : deps.ask;
  const ping = deps.ping === undefined ? pingPriceServiceKey : deps.ping;
  const say = deps.say === undefined ? console.log : deps.say;
  const saved = REPORT_KEY_SERVICES.filter((service) =>
    hasEncryptedKey(service),
  );
  if (saved.length === 0) {
    say(noKeyNote());
    return [];
  }
  const password = await _typedPassword(ask, saved);
  if (password.length === 0) {
    say(
      `No password was typed, so the report leaves ${_savedKeys(saved)} ` +
        "closed and prices with the price services that need no key.",
    );
    return [];
  }
  const opened = await _opened(saved, password, say);
  const inUse = [];
  for (const service of opened)
    if (await _checkKey(service, ping, say)) inUse.push(service);
  return inUse;
}

module.exports = {
  STORE_FILE,
  REPORT_KEY_SERVICES,
  passwordPrompt,
  noKeyNote,
  openSavedKeys,
};
