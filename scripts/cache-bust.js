/**
 * @file scripts/cache-bust.js
 * @description Writes the web client the server sends, the folder
 *   `src/client/web/dist/`, from its sources in `src/client/web/`. Every
 *   file there but a page has the build's stamp in its name, as
 *   `css/style.v<stamp>.css` (src/lib/build-stamp.js), and the pages, the
 *   stylesheets and the scripts ask for it by that name. The server never
 *   lets a browser keep a page, and lets it keep any other file for a year
 *   (`serveStatic`, src/server.js), so a file whose name stayed the same
 *   would leave a browser on an old copy after an upgrade. The stamp is in
 *   the names on disk, so any server can send the folder as it is.
 *
 *   The pages are written last, once every file they name is there, and
 *   the files of the build before are left until the next build. So a page
 *   a browser already shows still finds the icons and sounds it has yet to
 *   ask for.
 */

"use strict";

const { log } = require("../src/lib/log");
const { STAMP_PLACE, addStamp } = require("../src/lib/build-stamp");
const { inlineSvgs } = require("./inline-svgs");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

/** The web client's sources, each file by its plain name. */
const SOURCE = path.join(ROOT, "src", "client", "web");

/** What the build writes from them, and the server sends. */
const BUILT = path.join(SOURCE, "dist");

/*-
 *  The folders of the sources that are not copied: the scripts, which the
 *  build bundles first, and what it writes.
 */
const NOT_COPIED = ["js", "dist"];

/** Where a page names a file: `href="…"` and `src="…"`. */
const PAGE_LINK = /((?:href|src)=")([^"]+)/g;

/** Where a stylesheet names a file: `url("…")`. */
const SHEET_LINK = /(url\(")([^"]+)/g;

/** What a url with no host of its own is read against: any host will do. */
const APP = "http://app";

/**
 * Whether `url` names a file of the app's that is not a page. A url with a
 * host or a scheme of its own (`https:`, `data:`) is not the app's, and a
 * path with no file extension is a page: the server answers it with the
 * dashboard.
 * @param {string} url
 * @returns {boolean}
 */
function takesStamp(url) {
  const { origin, pathname } = new URL(url, APP);
  const extension = path.posix.extname(pathname).toLowerCase();
  return origin === APP && extension !== "" && extension !== ".html";
}

/**
 * Stamp each file but a page that `text` names where `link` finds one. A
 * query or a fragment after the name stays as it is.
 * @param {string} text
 * @param {RegExp} link   Matches up to a url, then the url.
 * @param {number} stamp
 * @returns {string}
 */
function stampNames(text, link, stamp) {
  return text.replace(link, (whole, before, url) => {
    if (!takesStamp(url)) return whole;
    const [, file, rest] = /^([^?#]*)(.*)$/.exec(url);
    return before + addStamp(file, stamp) + rest;
  });
}

/**
 * Stamp every file but a page that a page names.
 * @param {string} html  The page's HTML.
 * @param {number} stamp
 * @returns {string}
 */
function stampPage(html, stamp) {
  return stampNames(html, PAGE_LINK, stamp);
}

/**
 * Stamp every file a stylesheet names.
 * @param {string} css  The stylesheet.
 * @param {number} stamp
 * @returns {string}
 */
function stampStylesheet(css, stamp) {
  return stampNames(css, SHEET_LINK, stamp);
}

/**
 * What lies under a folder, at any depth, each entry as its path there.
 * @param {string} folder
 * @param {(entry: fs.Dirent) => boolean} wanted  Which entries to give.
 * @returns {string[]}
 */
function entriesIn(folder, wanted) {
  return fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(wanted)
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)),
    );
}

/**
 * Every file under a folder, as its path there.
 * @param {string} folder
 * @returns {string[]}
 */
function filesIn(folder) {
  return entriesIn(folder, (entry) => entry.isFile());
}

/**
 * Whether an entry of the sources is copied, going by its top folder.
 * @param {string} entry  Its path under the web client's folder.
 * @returns {boolean}
 */
function isCopied(entry) {
  return !NOT_COPIED.includes(entry.split(path.sep)[0]);
}

/**
 * Every source file `writeWebClient` copies, as its path under the web
 * client's folder: each one but the scripts', whatever its kind.
 * @param {string} [from]  The web client's folder.
 * @returns {string[]}
 */
function sourceFiles(from = SOURCE) {
  return filesIn(from).filter(isCopied);
}

/**
 * Every folder a file `writeWebClient` copies can be in, as its path under
 * the web client's folder, which comes first, as "".
 * @param {string} [from]  The web client's folder.
 * @returns {string[]}
 */
function sourceFolders(from = SOURCE) {
  const folders = entriesIn(from, (entry) => entry.isDirectory());
  return ["", ...folders.filter(isCopied)];
}

/**
 * The stamp a file's name carries, as `addStamp` put it there
 * (src/lib/build-stamp.js).
 * @param {string} file  The file's name, or a path or url ending in it.
 * @returns {number|null} Null when the name carries none.
 */
function stampOf(file) {
  const found = /\.v(\d+)\.[^./]+$/.exec(file);
  return found === null ? null : Number(found[1]);
}

/**
 * Remove what earlier builds wrote, but for the last one's files: a page a
 * browser already shows may still ask for those. A file that is already
 * gone is no error: two builds can run at once, one of them a watch's.
 * @param {string} to       The folder the build writes.
 * @param {number} stamp    This build's stamp.
 * @param {string[]} pages  This build's pages, which carry no stamp.
 */
function removeOlderBuilds(to, stamp, pages) {
  const files = filesIn(to).filter((file) => !pages.includes(file));
  const earlier = files
    .map(stampOf)
    .filter((found) => found !== null && found !== stamp);
  const kept = [stamp, Math.max(...earlier)];
  for (const file of files)
    if (!kept.includes(stampOf(file)))
      fs.rmSync(path.join(to, file), { force: true });
}

/**
 * Write one build of the web client: each source file, a page by its own
 * name and any other by its stamped one, and the bundled scripts.
 * @param {number} stamp  The build's stamp.
 * @param {Record<string, string>} scripts  Each bundled script by its plain
 *   path in the built folder, such as `js/bundle.js`.
 * @param {string} [from]  The web client's folder.
 * @param {string} [to]    The folder to write.
 */
function writeWebClient(stamp, scripts, from = SOURCE, to = BUILT) {
  const write = (file, data) => {
    const target = path.join(to, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
  };
  const textOf = (file) => fs.readFileSync(path.join(from, file), "utf8");
  const files = sourceFiles(from);
  const pages = files.filter((file) => path.extname(file) === ".html");

  for (const file of files.filter((name) => !pages.includes(name)))
    write(
      addStamp(file, stamp),
      path.extname(file) === ".css"
        ? stampStylesheet(textOf(file), stamp)
        : fs.readFileSync(path.join(from, file)),
    );
  for (const [file, js] of Object.entries(scripts))
    write(addStamp(file, stamp), js.replaceAll(STAMP_PLACE, String(stamp)));
  for (const page of pages)
    write(page, stampPage(inlineSvgs(textOf(page), from), stamp));

  removeOlderBuilds(to, stamp, pages);
  log.info(
    "[npm run build process] [cache-bust] %d files written to %s, each but the %d pages with .v%d in its name\n",
    files.length + Object.keys(scripts).length,
    path.relative(ROOT, to),
    pages.length,
    stamp,
  );
}

module.exports = {
  SOURCE,
  stampOf,
  stampPage,
  stampStylesheet,
  sourceFiles,
  sourceFolders,
  writeWebClient,
};
