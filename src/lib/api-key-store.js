/**
 * @file src/lib/api-key-store.js
 * @description Encrypted storage for third-party API keys.
 * Keys are encrypted with the user's wallet password (AES-256-GCM,
 * PBKDF2-SHA512) and persisted to
 * `app-config/user-configurable/api-keys.json`.  Each service gets its
 * own encrypted entry (e.g. `moralisEncrypted`).
 *
 * Storage location: `app-config/user-configurable/api-keys.json`
 * (gitignored). A format template lives at
 * `app-config/app-defaults-for-user-configurable/api-keys.example.json`
 * (tracked). See "The app-config Directory" in docs/engineering.md for
 * the full layout. A test can name the file in the `API_KEYS_FILE_PATH`
 * environment variable; under `node --test` without one, the file is in
 * a temp folder of the test process's own (src/lib/test-temp-folders.js),
 * as the scan caches and bot-config.json are, so no test reads or writes
 * the operator's keys.
 *
 * File format:
 *   {
 *     "moralisEncrypted": {
 *       "version": 1,
 *       "kdfParams": { "digest": "sha512", "iterations": 600000, "saltHex": "…" },
 *       "ivHex": "…", "authTagHex": "…", "ciphertextHex": "…"
 *     },
 *     "coingeckoEncrypted": { … },
 *     "coingeckoKeyType": "paid"
 *   }
 *
 * A service whose keys come in types keeps the type beside its key, in
 * plain text, under `{service}KeyType`: CoinGecko's Demo keys and its
 * paid plans' keys are taken at different addresses, so the type is
 * needed to use the key. The format is the one the key store of
 * crypto-price-fetchers reads and writes (`api-key-store`), which
 * util/dev/api-keys keeps the same file with. That store refuses a file
 * with an entry it does not know, so nothing else is written here.
 */

"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  _deriveKey,
  _encrypt,
  _decrypt,
  _FORMAT_VERSION,
  _PBKDF2_ITERATIONS,
} = require("./key-store");
const { makeTestTempFolder } = require("./test-temp-folders");
const { readEnv } = require("./env-settings");
const { tellFileProblem } = require("./file-problem");

/** This test process's file, made the first time one is asked for. */
let _testFile = null;

/**
 * Where api-keys.json is: the file `API_KEYS_FILE_PATH` names, read
 * through `readEnv`, else, under `node --test`, one in a temp folder of
 * the test process's own, else `app-config/user-configurable/api-keys.json`.
 * Asked on every read and write.
 * @returns {string}
 */
function apiKeysPath() {
  const named = readEnv("API_KEYS_FILE_PATH");
  if (named !== undefined) return named;
  if (process.env.NODE_TEST_CONTEXT === undefined)
    return path.join(
      process.cwd(),
      "app-config",
      "user-configurable",
      "api-keys.json",
    );
  if (_testFile === null)
    _testFile = path.join(makeTestTempFolder("api-keys"), "api-keys.json");
  return _testFile;
}

/**
 * Read the full api-keys.json from disk: empty when none is saved yet,
 * or when it cannot be read, which is told as every caught file failure
 * is (src/lib/file-problem.js).
 */
function _readStore() {
  const file = apiKeysPath();
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    tellFileProblem({ doing: "read", file, err });
    return {};
  }
}

/**
 * Write the full store to disk (atomic). A failure is told, then thrown
 * on to the save that asked, which answers it.
 */
function _writeStore(data) {
  const file = apiKeysPath();
  try {
    // Ensure parent dir exists (e.g. app-config/user-configurable/ on first run).
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    tellFileProblem({ doing: "write to", file, err });
    throw err;
  }
}

/**
 * Encrypt an API key and save it under `{service}Encrypted` in
 * api-keys.json, with its type under `{service}KeyType` for a service
 * whose keys come in types. A key saved with no type drops any type the
 * file held for the service.
 * @param {string} service   Service name (e.g. "moralis").
 * @param {string} apiKey    Plaintext API key.
 * @param {string} password  Wallet password for encryption.
 * @param {string|null} [keyType]  The key's type (e.g. "paid" for
 *   CoinGecko), or null for a service whose keys do not come in types.
 */
async function saveEncryptedKey(service, apiKey, password, keyType = null) {
  if (!service || !apiKey || !password) {
    throw new Error("service, apiKey, and password are required");
  }
  const salt = crypto.randomBytes(16);
  const key = await _deriveKey(password, salt);
  const encrypted = _encrypt(apiKey, key);
  const entry = {
    version: _FORMAT_VERSION,
    kdfParams: {
      digest: "sha512",
      iterations: _PBKDF2_ITERATIONS,
      saltHex: salt.toString("hex"),
    },
    ...encrypted,
  };
  const store = _readStore();
  store[service + "Encrypted"] = entry;
  if (typeof keyType === "string" && keyType !== "")
    store[service + "KeyType"] = keyType;
  else delete store[service + "KeyType"];
  _writeStore(store);
}

/**
 * The type saved with a service's key.
 * @param {string} service  Service name (e.g. "coingecko").
 * @returns {string|null} The type, such as "paid", or null when the file
 *   holds none for the service.
 */
function savedKeyType(service) {
  return _typeIn(_readStore(), service);
}

/**
 * The type a store holds beside a service's key.
 * @param {object} store    The key file's contents.
 * @param {string} service  Service name.
 * @returns {string|null}
 */
function _typeIn(store, service) {
  const type = store[service + "KeyType"];
  return typeof type === "string" && type !== "" ? type : null;
}

/**
 * Decrypt an API key from api-keys.json, with the type saved beside it.
 * Both come from one read of the file: decrypting takes a moment, and a
 * save that lands meanwhile must not leave the key of one save paired
 * with the type of another.
 * @param {string} service   Service name (e.g. "coingecko").
 * @param {string} password  Wallet password for decryption.
 * @returns {Promise<{key: string, keyType: string|null}|null>} The key
 *   and its type, or null when the file holds no key for the service.
 */
async function loadEncryptedKeyAndType(service, password) {
  const store = _readStore();
  const entry = store[service + "Encrypted"];
  if (!entry) return null;
  const keyType = _typeIn(store, service);
  const salt = Buffer.from(entry.kdfParams.saltHex, "hex");
  const derived = await _deriveKey(password, salt);
  const key = _decrypt(
    entry.ciphertextHex,
    derived,
    entry.ivHex,
    entry.authTagHex,
  );
  return { key, keyType };
}

/**
 * Decrypt an API key from api-keys.json.
 * @param {string} service   Service name (e.g. "moralis").
 * @param {string} password  Wallet password for decryption.
 * @returns {Promise<string|null>} Decrypted key, or null if not found.
 */
async function loadEncryptedKey(service, password) {
  const found = await loadEncryptedKeyAndType(service, password);
  return found === null ? null : found.key;
}

/**
 * Check whether an encrypted key exists for a service.
 * @param {string} service  Service name.
 * @returns {boolean}
 */
function hasEncryptedKey(service) {
  const store = _readStore();
  return !!store[service + "Encrypted"];
}

module.exports = {
  saveEncryptedKey,
  loadEncryptedKey,
  loadEncryptedKeyAndType,
  hasEncryptedKey,
  savedKeyType,
  apiKeysPath,
};
