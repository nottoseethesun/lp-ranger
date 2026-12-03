"use strict";

/**
 * @file util/dev/api-keys/session-file.js
 * @description
 * Where a running forwarder says how to reach it: one small JSON file
 * that holds the port it listens on and the access word a request must
 * carry.
 *
 * The forwarder (./forwarder.js) takes whatever port is free and makes a
 * new access word each time it starts, so a program that wants to send a
 * request through it has to be told both. It writes them here as it
 * starts, and the tool's `ask` command reads them. The file is the
 * tool's own, in `app-data/util/dev/api-keys/`, which git ignores, and
 * only its owner may read it. It holds no api key and no password: the
 * access word is good for the one run of the forwarder that made it, and
 * the file is removed when that run ends.
 *
 * Under `node --test` the file goes to a temp folder of the test
 * process's own, as the app's key file does, so no test writes the
 * install's.
 */

const fs = require("fs");
const path = require("path");
const { makeTestTempFolder } = require("../../../src/lib/test-temp-folders");

/** The file's name in its folder. */
const SESSION_NAME = "session.json";

/** Only the owner may read or write the file. */
const _FILE_MODE = 0o600;

/** This test process's folder, made the first time one is asked for. */
let _testDir = null;

/**
 * The folder the session file is kept in: the tool's own under
 * `app-data/`, or, under `node --test`, a temp folder of the test
 * process's own.
 *
 * @returns {string}
 */
function sessionDir() {
  if (process.env.NODE_TEST_CONTEXT === undefined)
    return path.resolve(__dirname, "../../../app-data/util/dev/api-keys");
  if (_testDir === null) _testDir = makeTestTempFolder("dev-api-keys");
  return _testDir;
}

/**
 * The session file's path in a folder.
 *
 * @param {string} [dir]  The folder; the tool's own unless given.
 * @returns {string}
 */
function sessionFile(dir = sessionDir()) {
  return path.join(dir, SESSION_NAME);
}

/**
 * Write the session file whole, through a temp file beside it, readable
 * by its owner alone.
 *
 * @param {{port: number, accessWord: string}} session  How to reach the
 *   forwarder.
 * @param {string} [dir]  The folder; the tool's own unless given.
 * @returns {string} The file written.
 */
function writeSession(session, dir = sessionDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const file = sessionFile(dir);
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(session, null, 2)}\n`, {
    mode: _FILE_MODE,
  });
  fs.chmodSync(temp, _FILE_MODE);
  fs.renameSync(temp, file);
  return file;
}

/**
 * Read the session file.
 *
 * @param {string} [dir]  The folder; the tool's own unless given.
 * @returns {{port: number, accessWord: string}|null} The session, or
 *   null when no forwarder has left one.
 * @throws {Error} When the file is there and cannot be read, or is not
 *   JSON.
 */
function readSession(dir = sessionDir()) {
  try {
    return JSON.parse(fs.readFileSync(sessionFile(dir), "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Remove the session file, if one is there.
 *
 * @param {string} [dir]  The folder; the tool's own unless given.
 */
function removeSession(dir = sessionDir()) {
  fs.rmSync(sessionFile(dir), { force: true });
}

module.exports = {
  sessionDir,
  sessionFile,
  writeSession,
  readSession,
  removeSession,
};
