"use strict";

/**
 * @file test/bot-private-key.test.js
 * @description The headless bot's key from the wallet's password
 *   (src/bot/bot-private-key.js): WALLET_PASSWORD is read through
 *   `readEnv`, so a blank value is no password, as the startup check
 *   takes it, and the bot does not try it on the wallet.
 *
 *   Run in a child process, which imports a wallet of its own into a temp
 *   file (`WALLET_FILE_PATH`) and then asks for the key, so the test
 *   process's environment and the operator's wallet are left alone. The
 *   child runs from an empty folder of its own, so it never finds the
 *   install's `.env`, even with this file run as a plain script; it keeps
 *   the test runner's marker, so the rest of what it loads uses test
 *   folders too; and it is given an empty PRIVATE_KEY, so a key the shell
 *   exports cannot answer first.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");

/**
 * The bot's key in a child process whose wallet was imported with
 * `password`, asked with WALLET_PASSWORD set to `walletPassword`.
 * @param {string} walletPassword
 * @param {{privateKey?: string}} [stage]  A PRIVATE_KEY for the child's
 *   environment, which then answers ahead of the wallet.
 * @returns {{key: string, told: string}}  `key` is the key, "null", or
 *   "threw: <message>"; `told` is each password the caller was told of
 *   as having opened the wallet, joined by commas. Both come from the
 *   child's last line, which follows its log lines.
 */
function answerInChild(walletPassword, stage = {}) {
  const wallet = JSON.stringify(
    path.join(__dirname, "..", "src", "lib", "wallet-manager"),
  );
  const botKey = JSON.stringify(
    path.join(__dirname, "..", "src", "bot", "bot-private-key"),
  );
  const script = `
    (async () => {
      await require(${wallet}).importWallet({
        address: "0xAbCdEf0000000000000000000000000000000001",
        privateKey: "0x" + "ab".repeat(32),
        password: "right-password",
      });
      const told = [];
      const key = await require(${botKey}).resolvePrivateKey({
        askPassword: null,
        onWalletPassword: (password) => told.push(password),
      });
      process.stdout.write("\\nKEY=" + String(key) + " TOLD=" + told.join(","));
    })().catch((err) =>
      process.stdout.write("\\nKEY=threw: " + err.message + " TOLD="),
    );
  `;
  const env = {
    ...process.env,
    WALLET_FILE_PATH: path.join(makeTestTempFolder("bot-key"), "wallet.json"),
    WALLET_PASSWORD: walletPassword,
    PRIVATE_KEY: stage.privateKey ?? "",
  };
  const res = spawnSync(process.execPath, ["-e", script], {
    cwd: makeTestTempFolder("bot-key-cwd"),
    env,
    encoding: "utf8",
  });
  assert.equal(res.status, 0, res.stderr);
  // The answer follows the child's log lines, which share its stdout.
  const answer = res.stdout.match(/\nKEY=(.*) TOLD=(.*)$/);
  assert.ok(answer, `no answer in the child's output: ${res.stdout}`);
  return { key: answer[1], told: answer[2] };
}

/** The bot's key alone. */
const keyInChild = (walletPassword) => answerInChild(walletPassword).key;

describe("the headless bot's key from the wallet's password", () => {
  it("takes a blank WALLET_PASSWORD as no password", () => {
    assert.equal(keyInChild("   "), "null");
  });

  it("decrypts the wallet with a WALLET_PASSWORD that is set", () => {
    assert.equal(keyInChild("right-password"), "0x" + "ab".repeat(32));
  });
});

describe("the password the headless bot opens its api keys with", () => {
  /*-
   *  The price services' api keys are saved with the wallet's password,
   *  so the bot opens them with the password that opened the wallet
   *  (src/bot.js), which the key read hands it.
   */
  it("is handed to the caller once it has opened the wallet", () => {
    assert.deepEqual(answerInChild("right-password"), {
      key: "0x" + "ab".repeat(32),
      told: "right-password",
    });
  });

  it("is not handed over when it did not open the wallet", () => {
    const { key, told } = answerInChild("wrong-password");
    assert.match(key, /^threw: /);
    assert.equal(told, "");
  });

  it("is not handed over when no password was given, or PRIVATE_KEY answered", () => {
    assert.equal(answerInChild("   ").told, "");
    const own = "0x" + "cd".repeat(32);
    assert.deepEqual(answerInChild("right-password", { privateKey: own }), {
      key: own,
      told: "",
    });
  });
});
