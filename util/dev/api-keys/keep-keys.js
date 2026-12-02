"use strict";

/**
 * @file util/dev/api-keys/keep-keys.js
 * @description
 * The api-key tool's keeping of keys: it lists LP Ranger's price
 * services, each with its key saved or not, asks for each key not saved,
 * says whether a password opens every key saved, and opens the saved
 * keys for the tool's forwarder.
 *
 * The work is the key store's (crypto-price-fetchers/api-key-store), on
 * LP Ranger's own key file. Its `enterApiKey` asks for a key at a prompt
 * that shows nothing of what is typed, has the service check the key, as
 * a Demo key and then as a paid plan's for CoinGecko, and saves it,
 * encrypted, only once the service takes it. Its `savingPassword` asks
 * once for the password the keys are saved with, and refuses one that
 * does not open the keys already there.
 *
 * That password is LP Ranger's own, the wallet's: the app opens every
 * key in the file with it. Nothing here opens the wallet. The password
 * is typed, never read from the environment. The store would take one
 * from `API_KEYS_PASSWORD`, and in LP Ranger that would leave the
 * wallet's password where every program started from that terminal could
 * read it; so the store is handed an empty environment.
 *
 * The tool's commands (./index.js) call these with a `run`: the key
 * file, where lines go, and how a question is asked.
 */

const {
  checkPasswordOpensKeys,
  enterApiKey,
  hasEncryptedKey,
  loadEncryptedKey,
  savedKeyType,
  savedServices,
  savingPassword,
} = require("crypto-price-fetchers/api-key-store");
const { KEY_SERVICES } = require("./key-services");

/** The command that runs the tool, as its messages name it. */
const TOOL_COMMAND = "npm run api-keys";

/** Which password the keys are saved with, said before one is asked for. */
const PASSWORD_NOTE =
  "Keys are saved with the LP Ranger password, the one the dashboard " +
  "asks for. The wallet itself is not opened.";

/*-
 *  With no key in the file there is nothing to check a typed password
 *  against, and checking it against the wallet would mean opening the
 *  wallet.
 */
const FIRST_KEY_NOTE =
  "No api key is saved yet, so the password cannot be checked here. " +
  "Type the LP Ranger password with care: LP Ranger cannot open a key " +
  "saved with another.";

/**
 * What the tool hands the key store: the key file, where the store's
 * lines go, and an empty environment, so the store asks for the
 * password and never takes one from `API_KEYS_PASSWORD`.
 *
 * @typedef {object} KeyRun
 * @property {{file: string, env: object, say: Function,
 *   checkOptions: (object|undefined)}} spec  The key store's spec.
 * @property {(line: string) => void} print  Prints a line of a list.
 * @property {(line: string) => void} say    Prints a message.
 * @property {(prompt: string) => Promise<string>} ask  Asks one question,
 *   showing nothing of what is typed.
 */

/**
 * Say whether a service's key is saved, with its type for a service
 * whose keys come in types.
 *
 * @param {string} file     The key file.
 * @param {object} service  One of `KEY_SERVICES`.
 * @returns {string} "not saved", "saved", or such as "saved, a paid
 *   plan's key".
 */
function keyState(file, service) {
  if (!hasEncryptedKey(file, service.service)) return "not saved";
  const keyType = savedKeyType(file, service.service);
  return keyType === null
    ? "saved"
    : `saved, ${service.keyTypes[keyType].name}`;
}

/**
 * List the services, each with its key saved or not.
 *
 * @param {KeyRun} run
 * @returns {object[]} The services with no key saved.
 */
function listKeys(run) {
  const { file } = run.spec;
  const width = Math.max(...KEY_SERVICES.map((service) => service.name.length));
  run.print(`Api keys of LP Ranger's price services, kept in ${file}:`);
  for (const service of KEY_SERVICES)
    run.print(`  ${service.name.padEnd(width)}  ${keyState(file, service)}`);
  return KEY_SERVICES.filter(
    (service) => !hasEncryptedKey(file, service.service),
  );
}

/**
 * Ask for each key given, in turn, and save each its service takes. A
 * key not saved is said and the next is asked for; a password refused
 * ends the asking, since no key can be saved without one.
 *
 * @param {KeyRun} run
 * @param {object[]} services  The services whose keys to ask for.
 * @returns {Promise<number>} The exit code: 1 when a key was not saved.
 */
async function enterKeys(run, services) {
  run.say(PASSWORD_NOTE);
  if (savedServices(run.spec.file).length === 0) run.say(FIRST_KEY_NOTE);
  const password = savingPassword(run.spec);
  let exitCode = 0;
  for (const service of services) {
    try {
      await enterApiKey(run.spec, service, password, run.ask);
    } catch (error) {
      if (error.keyRefused !== true) throw error;
      run.say(error.message);
      exitCode = 1;
      if (error.passwordRefused === true) break;
    }
  }
  return exitCode;
}

/**
 * List the services' keys, and ask for each one not saved.
 *
 * @param {KeyRun} run
 * @returns {Promise<number>} The exit code.
 */
async function listAndAsk(run) {
  const missing = listKeys(run);
  if (missing.length > 0) return enterKeys(run, missing);
  run.print(
    `Every key is saved. To replace one: ${TOOL_COMMAND} -- set <service>`,
  );
  return 0;
}

/**
 * Ask for one service's key, in place of the one saved.
 *
 * @param {KeyRun} run
 * @param {object} service  One of `KEY_SERVICES`.
 * @returns {Promise<number>} The exit code.
 */
function setOne(run, service) {
  return enterKeys(run, [service]);
}

/**
 * Ask for the LP Ranger password and check that it opens every key
 * saved in the file, Telegram's among them, since the app saves them all
 * with it.
 *
 * @param {KeyRun} run
 * @returns {Promise<string|null>} The password, or null when it does not
 *   open the keys, which is said.
 */
async function askOpeningPassword(run) {
  const { file } = run.spec;
  const typed = await run.ask(
    `LP Ranger password, for the api keys in ${file}: `,
  );
  try {
    await checkPasswordOpensKeys(file, typed);
  } catch (error) {
    run.say(
      `That password does not open the api keys saved in ${file}: ${error.message}`,
    );
    return null;
  }
  return typed;
}

/**
 * Say whether a typed password opens every key saved.
 *
 * @param {KeyRun} run
 * @returns {Promise<number>} The exit code: 0 when it opens them, or
 *   none is saved.
 */
async function checkPassword(run) {
  const { file } = run.spec;
  const count = savedServices(file).length;
  if (count === 0) {
    run.print(`No api key is saved in ${file} yet.`);
    return 0;
  }
  if ((await askOpeningPassword(run)) === null) return 1;
  const keys = count === 1 ? "api key" : `${count} api keys`;
  run.print(`The password opens the ${keys} saved in ${file}.`);
  return 0;
}

/**
 * Open the saved keys of the price services with the LP Ranger
 * password, for the forwarder to send with. No service is asked about
 * its key: a developer may be there to see what a refused key answers.
 *
 * @param {KeyRun} run
 * @returns {Promise<{keys: Map<string, string>, names: string[]}|null>}
 *   The keys by service, and the names of the services they are for, as
 *   messages name them; null when none is saved or the password does not
 *   open them, which is said.
 */
async function openSavedKeys(run) {
  const { file } = run.spec;
  const saved = KEY_SERVICES.filter((service) =>
    hasEncryptedKey(file, service.service),
  );
  if (saved.length === 0) {
    run.say(
      `No price service's api key is saved in ${file}. Save one first: ${TOOL_COMMAND}`,
    );
    return null;
  }
  const typed = await askOpeningPassword(run);
  if (typed === null) return null;
  const keys = new Map();
  for (const service of saved)
    keys.set(
      service.service,
      await loadEncryptedKey(file, service.service, typed),
    );
  return { keys, names: saved.map((service) => service.name) };
}

module.exports = {
  TOOL_COMMAND,
  PASSWORD_NOTE,
  FIRST_KEY_NOTE,
  checkPassword,
  keyState,
  listAndAsk,
  listKeys,
  openSavedKeys,
  setOne,
};
