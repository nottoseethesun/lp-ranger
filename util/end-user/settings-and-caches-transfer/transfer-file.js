"use strict";

/**
 * @file util/end-user/settings-and-caches-transfer/transfer-file.js
 * @module settingsTransferFile
 * @description
 * The transfer file: what the settings and caches transfer tool writes on
 * one installation and reads on another, and the checks it passes before
 * anything in it is used.
 *
 * It is a `.tar.xz` file (./tarball.js) with one folder in it, named as
 * the file is. The folder is laid out as an installation: each file is at
 * the place an installation keeps it (./installation.js). One more file,
 * `contents.json`, says what the rest is: that this tool wrote it, by
 * which LP Ranger version and when, the sha256 of each file, and the
 * names of the secrets in `.env` that were left out.
 *
 * Reading it takes two steps, so the importing side knows which version
 * wrote it before anything else in it is checked (./index.js):
 * `openTransfer` finds that the file is one, and gives what it says about
 * itself; `readTransfer` then checks that it holds each file it names,
 * whole, no other, and none that this LP Ranger version does not carry.
 * Every file meets the same checks, whichever version wrote it.
 */

const { versionKnown, sameCommit, sha256 } = require("../_helpers");
const { isPlainObject } = require("../../../src/lib/plain-object");
const { isCarriedPath, isSecretVariable } = require("./installation");
const { packed, unpacked } = require("./tarball");

/** What a transfer file says it is. */
const FILE_KIND = "lp-ranger-settings-and-caches";

/** The file that says what the others are. */
const CONTENTS_FILE = "contents.json";

/** A release's number, such as 1.0.2, which its git tag is. */
const _RELEASE_NUMBER = /^\d+\.[0-9A-Za-z.-]+$/;

/** The release number of a version, or null when it is on none. */
function _releaseOf(v) {
  const isRelease =
    isPlainObject(v) &&
    typeof v.tag === "string" &&
    _RELEASE_NUMBER.test(v.tag);
  return isRelease ? v.tag : null;
}

/**
 * What tells an LP Ranger version from the others: its release number, or,
 * for one that is on none, such as a checkout between two releases, its
 * commit.
 * @param {*} v  As `getBuildInfo` gives it (src/server/build-info.js), or
 *   as a transfer file says.
 * @returns {string}  "unknown" when it names neither.
 */
function versionId(v) {
  return _releaseOf(v) ?? (versionKnown(v) ? v.commit : "unknown");
}

/**
 * An LP Ranger version in words.
 * @param {*} v  As `versionId` takes it.
 * @returns {string}
 */
function versionWords(v) {
  if (_releaseOf(v) !== null) return `LP Ranger ${versionId(v)}`;
  return versionKnown(v)
    ? `LP Ranger commit ${versionId(v)}`
    : "an LP Ranger version that cannot be told";
}

/**
 * Whether two versions are the same one: of one release number, or of one
 * commit. One that names neither is the same as no other.
 * @param {*} a  As `versionId` takes it.
 * @param {*} b
 * @returns {boolean}
 */
function sameVersion(a, b) {
  const release = _releaseOf(a);
  return sameCommit(a, b) || (release !== null && release === _releaseOf(b));
}

/**
 * Pack a transfer file.
 *
 * @param {object} content
 * @param {{commit: string, tag: (string|null)}} content.madeBy  The
 *   version that writes it, as `getBuildInfo` gives it
 *   (src/server/build-info.js).
 * @param {Date} content.now
 * @param {{path: string, bytes: Buffer}[]} content.files  As
 *   `readInstallation` gives them, as it does `leftOut`.
 * @param {string[]} content.leftOut
 * @param {object} how
 * @param {string} how.folder  The one folder in it.
 * @param {string} how.xz  The program `xz`.
 * @returns {Promise<Buffer>}  The file's bytes.
 * @throws {Error} When it cannot be compressed.
 */
function packTransfer({ madeBy, now, files, leftOut }, { folder, xz }) {
  const contents = {
    kind: FILE_KIND,
    madeBy: { commit: madeBy.commit, tag: madeBy.tag ?? null },
    madeAt: now.toISOString(),
    leftOut,
    files: Object.fromEntries(files.map((f) => [f.path, sha256(f.bytes)])),
  };
  const bytes = Buffer.from(`${JSON.stringify(contents, null, 2)}\n`);
  return packed([{ path: CONTENTS_FILE, bytes }, ...files], {
    folder,
    at: now,
    xz,
  });
}

/** What a transfer file's `contents.json` holds, or null without one. */
function _contentsOf(files) {
  const bytes = files.get(CONTENTS_FILE);
  if (bytes === undefined) return null;
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
}

/**
 * Open a transfer file: what it says about itself, and the files in it,
 * once it is found to be one. Nothing else in it is checked yet.
 *
 * @param {Buffer} bytes  The file's bytes.
 * @param {object} how
 * @param {string} how.xz  The program `xz`.
 * @returns {Promise<{contents: object, files: Map<string, Buffer>}>}
 * @throws {Error} When it is not a transfer file, or is damaged, saying
 *   so in words for the operator.
 */
async function openTransfer(bytes, { xz }) {
  const files = await unpacked(bytes, { xz });
  const contents = _contentsOf(files);
  if (!isPlainObject(contents) || contents.kind !== FILE_KIND)
    throw new Error("it is not a transfer file of this tool");
  return { contents, files };
}

/**
 * What an opened transfer file carries, checked.
 *
 * @param {{contents: object, files: Map<string, Buffer>}} opened  As
 *   `openTransfer` gives it.
 * @returns {{files: {path: string, bytes: Buffer}[], leftOut: string[]}}
 * @throws {Error} At the first problem, saying what it is.
 */
function readTransfer({ contents, files }) {
  const { files: sums, leftOut } = contents;
  if (!isPlainObject(sums)) throw new Error("its list of files is missing");
  if (!Array.isArray(leftOut) || !leftOut.every(isSecretVariable))
    throw new Error(
      "its list of the secrets left out is missing, or names what is no " +
        "secret in this LP Ranger version",
    );
  for (const p of files.keys())
    if (p !== CONTENTS_FILE && !Object.hasOwn(sums, p))
      throw new Error(`it holds ${JSON.stringify(p)}, which it does not list`);
  const carried = Object.entries(sums).map(([p, sum]) => {
    if (!isCarriedPath(p))
      throw new Error(
        `it holds ${JSON.stringify(p)}, which this LP Ranger version does ` +
          "not carry",
      );
    const bytes = files.get(p);
    if (bytes === undefined) throw new Error(`${p} is missing from it`);
    if (sha256(bytes) !== sum)
      throw new Error(`${p} does not match its checksum`);
    return { path: p, bytes };
  });
  return { files: carried, leftOut };
}

module.exports = {
  FILE_KIND,
  CONTENTS_FILE,
  versionId,
  versionWords,
  sameVersion,
  packTransfer,
  openTransfer,
  readTransfer,
};
