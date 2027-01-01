"use strict";

/**
 * @file util/end-user/settings-and-caches-transfer/tarball.js
 * @module tarball
 * @description
 * A `.tar.xz` file, packed and unpacked whole, in memory.
 *
 * `modern-tar` writes and reads the tar, in POSIX's own format. All its
 * files are in one folder, so `tar -xf` by hand never scatters them, and
 * only their owner may open that folder or read a file in it. The tar
 * names no user of the computer, and each file has the time it is given.
 *
 * `xz` compresses the tar, at its strongest. Of the formats `tar` opens by
 * itself, it makes a large transfer the smallest. Node has no `xz` of its
 * own, so the program runs: it takes the bytes on its input and gives its
 * own on its output, and this module writes nothing to the disk.
 *
 * A tarball read here comes from another installation, and may have been
 * cut short or altered on its way. A file outside the one folder, a file
 * given twice, or anything that is neither a file nor a folder, such as a
 * link, refuses the whole tarball, and `xz` is ended once it has given
 * more than a tarball may hold. Which files a transfer may hold is for
 * the caller to check (./transfer-file.js).
 */

const { spawn } = require("child_process");
const { packTar, unpackTar } = require("modern-tar");
const { human } = require("../../../scripts/clear-blockchain-scan-cache");

/** The most a tarball may unpack to, all its files together. */
const MAX_UNPACKED_BYTES = 512 * 1024 * 1024;

/**
 * What `xz` compresses with. One thread makes the smallest file, and the
 * same one however many processors the computer has.
 */
const _COMPRESS = Object.freeze(["-9", "--extreme", "--threads=1", "--stdout"]);

/** What `xz` unpacks with. It takes no format but its own. */
const _DECOMPRESS = Object.freeze(["--decompress", "--format=xz", "--stdout"]);

/** Said when there is no `xz` to run. */
const _NO_XZ =
  "the program xz is not installed, or not on PATH. Install it, with " +
  "brew install xz on Linux or a Mac, or from https://tukaani.org/xz/ on " +
  "Windows, then run this again";

/**
 * Run `xz` on some bytes, and wait for it to end.
 *
 * @param {string} xz  The program, found on PATH.
 * @param {readonly string[]} args
 * @param {Uint8Array} input  What it is given on its input.
 * @param {number} [most]  The most bytes to take of its output: once it
 *   gives more, it is ended. What came by then is answered, which is more
 *   than this.
 * @returns {Promise<{status: (number|null), stdout: Buffer,
 *   stderr: string}>}  `status` is null when it was ended early.
 * @throws {Error} When it cannot run.
 */
function _runXz(xz, args, input, most = Infinity) {
  return new Promise((resolve, reject) => {
    const child = spawn(xz, args, { stdio: "pipe" });
    const out = [];
    const err = [];
    let given = 0;
    child.stdout.on("data", (chunk) => {
      out.push(chunk);
      given += chunk.length;
      if (given > most) child.kill();
    });
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.once("error", (e) =>
      reject(e.code === "ENOENT" ? new Error(_NO_XZ, { cause: e }) : e),
    );
    child.once("close", (status) =>
      resolve({
        status,
        stdout: Buffer.concat(out),
        stderr: Buffer.concat(err).toString("utf8").trim(),
      }),
    );
    /*-
     *  An xz that ends before it has read all it is given closes the
     *  pipe. Its exit status says what went wrong.
     */
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** Why `xz` failed, in its own words when it gave any. */
function _why(stderr) {
  return stderr === "" ? "something ended xz" : stderr;
}

/**
 * Every folder the tar names, the outermost first: the one folder, and
 * each folder in it that a file is in.
 * @param {{path: string}[]} files
 * @param {string} folder
 * @returns {string[]}
 */
function _foldersOf(files, folder) {
  const folders = new Set();
  for (const { path: p } of files) {
    const parts = `${folder}/${p}`.split("/");
    for (let n = 1; n < parts.length; n++)
      folders.add(`${parts.slice(0, n).join("/")}/`);
  }
  return [...folders];
}

/**
 * Pack files into a tarball.
 *
 * @param {{path: string, bytes: Buffer}[]} files  Each by its path in the
 *   one folder, with `/` between a folder and a name.
 * @param {object} how
 * @param {string} how.folder  The one folder.
 * @param {Date} how.at  The time each file gets.
 * @param {string} how.xz  The program `xz`.
 * @returns {Promise<Buffer>}  The tarball's bytes.
 * @throws {Error} When `xz` cannot run, or fails.
 */
async function packed(files, { folder, at, xz }) {
  const tar = await packTar([
    ..._foldersOf(files, folder).map((name) => ({
      header: { name, type: "directory", mode: 0o700, mtime: at, size: 0 },
    })),
    ...files.map(({ path: p, bytes }) => ({
      header: {
        name: `${folder}/${p}`,
        type: "file",
        mode: 0o600,
        mtime: at,
        size: bytes.length,
      },
      body: bytes,
    })),
  ]);
  const { status, stdout, stderr } = await _runXz(xz, _COMPRESS, tar);
  if (status !== 0) throw new Error(`xz did not compress it: ${_why(stderr)}`);
  return stdout;
}

/**
 * The entries of a tar, each whole.
 * @param {Buffer} tar
 * @returns {Promise<{header: object, data: (Uint8Array|undefined)}[]>}
 * @throws {Error} When it is not a tar, or is damaged.
 */
async function _entriesOf(tar) {
  try {
    return await unpackTar(tar, { strict: true });
  } catch (err) {
    throw new Error(`it is damaged: ${err.message}`, { cause: err });
  }
}

/**
 * Unpack a tarball.
 *
 * @param {Buffer} tarball  Its bytes.
 * @param {object} how
 * @param {string} how.xz  The program `xz`.
 * @param {number} [how.most]  The most it may unpack to.
 * @returns {Promise<Map<string, Buffer>>}  Each file's bytes, by its path
 *   in the one folder.
 * @throws {Error} When it is not a tarball, is damaged, unpacks to too
 *   much, holds what no transfer does, or `xz` cannot run, saying so in
 *   words for the operator.
 */
async function unpacked(tarball, { xz, most = MAX_UNPACKED_BYTES }) {
  const { status, stdout, stderr } = await _runXz(
    xz,
    _DECOMPRESS,
    tarball,
    most,
  );
  if (stdout.length > most)
    throw new Error(`it would unpack to more than ${human(most)}`);
  if (status !== 0)
    throw new Error(
      `it is not a .tar.xz file, or it is damaged (${_why(stderr)})`,
    );
  const entries = await _entriesOf(stdout);
  const files = new Map();
  let folder = null;
  for (const { header, data } of entries) {
    // A folder holds nothing itself: its files are entries too.
    if (header.type === "directory") continue;
    const slash = header.name.indexOf("/");
    const top = header.name.slice(0, slash);
    const name = header.name.slice(slash + 1);
    folder ??= top;
    if (
      header.type !== "file" ||
      slash < 1 ||
      top !== folder ||
      files.has(name)
    )
      throw new Error(
        `it holds ${JSON.stringify(header.name)}, which no transfer does`,
      );
    files.set(name, Buffer.from(data.buffer, data.byteOffset, data.length));
  }
  return files;
}

module.exports = { MAX_UNPACKED_BYTES, packed, unpacked };
