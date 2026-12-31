"use strict";

/**
 * @file util/dev/gallery-screenshots/copy.js
 * @description
 * The gallery tool's copy of LP Ranger: what it holds, and what is
 * changed in the operator's settings as they go into it.
 *
 * The copy is a folder of the tool's own, under `app-data/util/`. It
 * holds the app as built, the operator's settings and what the app has
 * kept of the chain, so the copy shows the operator's own positions
 * without a long first scan. The app's dependencies are not copied: the
 * instance the copy runs in is given the checkout's `node_modules`,
 * which it can read and not write (./instance.js).
 *
 * Two changes are made to the settings in the copy, never to the
 * operator's own:
 *
 * - the Telegram keys are left out, so the copy has no Telegram to send
 *   an alert to;
 * - every position's auto-compound is switched off, so the copy's bot
 *   decides no compound. Rebalances it decides none of either, since the
 *   copy runs in dry-run mode (./instance.js).
 *
 * Neither is what keeps a transaction from being sent: that is the send
 * block (./send-block.js), which holds whatever the bot decides. They
 * keep the bot from trying, so the copy's dashboard shows no failed move.
 */

const fs = require("node:fs");
const path = require("node:path");
const { TOOL_FOLDER } = require("./tool");

/** The copy, in the tool's folder. */
const COPY_FOLDER = path.join(TOOL_FOLDER, "copy");

/** What the copy takes from the checkout, each a path from its root. */
const COPIED = ["package.json", "src", "app-config", "app-data"];

/**
 * The tool's own files the copy's server process loads, each a path from
 * the checkout's root, the same in the copy.
 */
const TOOL_FILES = [
  path.join("util", "dev", "gallery-screenshots", "copy-preload.js"),
  path.join("util", "dev", "gallery-screenshots", "send-block.js"),
];

/**
 * Folders made empty in the copy: `tmp`, where the server writes its
 * process id, and `node_modules`, which the instance puts the
 * checkout's over.
 */
const EMPTY_FOLDERS = ["tmp", "node_modules"];

/** The operator's settings, from the root of the checkout or of the copy. */
const SETTINGS_FOLDER = path.join("app-config", "user-configurable");

/** The tools' own folders, this tool's among them: none goes into the copy. */
const TOOLS_DATA = path.join("app-data", "util");

/**
 * Whether a path of the checkout goes into the copy. The tools' own
 * folders stay out, the copy itself being in one, and so does each
 * safety copy of a file, which the server makes again as it starts.
 *
 * @param {string} relative  The path, from the checkout's root.
 * @returns {boolean}
 */
function goesIntoCopy(relative) {
  if (relative === TOOLS_DATA) return false;
  if (relative.startsWith(TOOLS_DATA + path.sep)) return false;
  return !path.basename(relative).includes(".backup");
}

/**
 * The stored api keys without Telegram's: every entry but those whose
 * name begins `telegram`.
 *
 * @param {object} store  api-keys.json, parsed.
 * @returns {object} A new object; `store` is left as it is.
 */
function withoutTelegramKeys(store) {
  const kept = {};
  for (const [name, entry] of Object.entries(store))
    if (!name.startsWith("telegram")) kept[name] = entry;
  return kept;
}

/**
 * The bot's settings with every position's auto-compound off.
 *
 * @param {object} botConfig  bot-config.json, parsed.
 * @returns {object} A new object; `botConfig` is left as it is.
 */
function withAutoCompoundOff(botConfig) {
  const positions = {};
  for (const [key, slot] of Object.entries(botConfig.positions ?? {}))
    positions[key] = { ...slot, autoCompoundEnabled: false };
  return { ...botConfig, positions };
}

/**
 * Rewrite one JSON file of the copy's settings, when it is there.
 *
 * @param {string} file  The file.
 * @param {(parsed: object) => object} change  What it becomes.
 */
function _rewrite(file, change) {
  if (!fs.existsSync(file)) return;
  const changed = change(JSON.parse(fs.readFileSync(file, "utf8")));
  fs.writeFileSync(file, JSON.stringify(changed, null, 2) + "\n");
}

/**
 * Make the two changes to the settings in the copy.
 *
 * @param {string} copyDir  The copy.
 */
function makeSettingsSafe(copyDir) {
  const settings = path.join(copyDir, SETTINGS_FOLDER);
  _rewrite(path.join(settings, "api-keys.json"), withoutTelegramKeys);
  _rewrite(path.join(settings, "bot-config.json"), withAutoCompoundOff);
}

/**
 * Copy one file or folder of the checkout into the copy, with all that
 * is in it and goes into the copy (`goesIntoCopy`). The folders are
 * walked here, one at a time, since the copy sits inside a folder that
 * is itself copied, `app-data`.
 *
 * @param {string} root      The checkout's root.
 * @param {string} copyDir   The copy.
 * @param {string} relative  What to copy, from the checkout's root.
 */
function _copyIn(root, copyDir, relative) {
  if (!goesIntoCopy(relative)) return;
  const from = path.join(root, relative);
  const to = path.join(copyDir, relative);
  const kind = fs.statSync(from);
  if (kind.isFile()) {
    fs.copyFileSync(from, to);
    return;
  }
  if (!kind.isDirectory()) return;
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from))
    _copyIn(root, copyDir, path.join(relative, name));
}

/**
 * Make the copy anew: remove one left from an earlier run, copy what it
 * holds, then make its settings safe.
 *
 * @param {string} root  The checkout's root.
 * @returns {string} The copy's folder, absolute.
 */
function makeCopy(root) {
  const copyDir = path.join(root, COPY_FOLDER);
  fs.rmSync(copyDir, { recursive: true, force: true });
  fs.mkdirSync(copyDir, { recursive: true });
  for (const name of COPIED) _copyIn(root, copyDir, name);
  for (const file of TOOL_FILES) {
    fs.mkdirSync(path.dirname(path.join(copyDir, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(copyDir, file));
  }
  for (const name of EMPTY_FOLDERS)
    fs.mkdirSync(path.join(copyDir, name), { recursive: true });
  makeSettingsSafe(copyDir);
  return copyDir;
}

/**
 * Remove the copy, the wallet's file in it included.
 *
 * @param {string} root  The checkout's root.
 */
function removeCopy(root) {
  fs.rmSync(path.join(root, COPY_FOLDER), { recursive: true, force: true });
}

module.exports = {
  COPY_FOLDER,
  SETTINGS_FOLDER,
  goesIntoCopy,
  makeCopy,
  makeSettingsSafe,
  removeCopy,
  withAutoCompoundOff,
  withoutTelegramKeys,
};
