"use strict";

/**
 * @file test/build-bundles.test.js
 * @description Each build of the front end makes the generated files, then
 *   the browser's two bundles, and then writes the web client with them,
 *   under the build's stamp (scripts/cache-bust.js). Watching, it is built
 *   again whenever a file it is made from changes, by a new stamp: without
 *   one, a reloaded page would keep the files it holds, which the server
 *   lets a browser keep for a year. A build that fails writes nothing, so
 *   the last one stays in place.
 *
 *   Drives `buildBundles` with stand-ins for the writer and for what makes
 *   the generated files, so nothing is written. A series of builds, one that
 *   fails among them, comes from a stand-in for esbuild. What the build asks
 *   of esbuild itself, and what esbuild hands back, is checked with the real
 *   one.
 */

const { describe, it, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const esbuild = require("esbuild");
const { buildBundles } = require("../scripts/build-bundles");
const { SOURCE } = require("./helpers/built-web-client");

const ROOT = path.join(__dirname, "..");

/** What esbuild hands a plugin once both bundles are built. */
const BUNDLED = {
  errors: [],
  outputFiles: [
    { path: "/app/js/bundle.js", text: "the dashboard's" },
    { path: "/app/js/manual-figures.js", text: "the manual's" },
  ],
};
const FAILED = { errors: [{ text: "broken" }], outputFiles: [] };

/** What the writer is then given. */
const SCRIPTS = {
  "js/bundle.js": "the dashboard's",
  "js/manual-figures.js": "the manual's",
};

/** Makes the generated files without a fault, and without a file. */
const generated = async () => {};

/**
 * Build as `npm run build` or a watch does, on a clock that moves on by a
 * second before each build ends.
 * @param {object} t  The test's context.
 * @param {boolean} watch
 * @param {object[]} results  What each build in turn ends with.
 * @returns {Promise<{done: (string|object)[], first: boolean}>}  What was
 *   done, in order: `"generate"`, or what was written; and what the caller
 *   is told of the first build.
 */
async function builds(t, watch, results) {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const done = [];
  const buildEach = async ({ plugins }) => {
    const starts = [];
    const ends = [];
    for (const plugin of plugins)
      plugin.setup({
        onStart: (start) => starts.push(start),
        onResolve: () => {},
        onEnd: (end) => ends.push(end),
      });
    for (const result of results) {
      for (const start of starts) await start();
      t.mock.timers.tick(1000);
      for (const end of ends) end(result);
    }
  };
  const standIn = {
    build: buildEach,
    context: async (options) => ({ watch: () => buildEach(options) }),
  };
  const first = await buildBundles(
    watch,
    async () => done.push("generate"),
    standIn,
    (stamp, scripts) => done.push({ stamp, scripts }),
  );
  return { done, first };
}

describe("building the front end", () => {
  it("makes the generated files, then writes the web client with both bundles, by the build's time", async (t) => {
    /*-
     *  The writer copies the generated files too. The layout stylesheet
     *  copied before it is made would hold the old settings under a new
     *  name, and a browser would keep it for a year.
     */
    assert.deepEqual(await builds(t, false, [BUNDLED]), {
      done: ["generate", { stamp: 1000, scripts: SCRIPTS }],
      first: true,
    });
  });

  it("does both again at each rebuild of a watch, by a new stamp", async (t) => {
    const { done } = await builds(t, true, [BUNDLED, BUNDLED]);
    assert.deepEqual(done, [
      "generate",
      { stamp: 1000, scripts: SCRIPTS },
      "generate",
      { stamp: 2000, scripts: SCRIPTS },
    ]);
  });

  it("writes nothing when the bundling fails, and says so of the first build alone", async (t) => {
    const { done, first } = await builds(t, true, [FAILED, BUNDLED]);
    assert.deepEqual(done, [
      "generate",
      "generate",
      { stamp: 2000, scripts: SCRIPTS },
    ]);
    assert.equal(first, false);
  });
});

describe("esbuild itself", () => {
  const contexts = [];
  after(() => Promise.all(contexts.map((context) => context.dispose())));

  /**
   * The real esbuild, saying nothing. What it is told to watch, and the
   * files it finds by itself, are added to `asked`.
   * @param {{watchFiles: string[], watchDirs: string[], found: string[]}} asked
   * @returns {object}
   */
  function realEsbuild(asked) {
    const recording = (plugin) => ({
      name: plugin.name,
      setup: (build) =>
        plugin.setup({
          onStart: (start) => build.onStart(start),
          onEnd: (end) => build.onEnd(end),
          onResolve: (match, find) =>
            build.onResolve(match, (entry) => {
              const answer = find(entry);
              asked.watchFiles.push(...answer.watchFiles);
              asked.watchDirs.push(...answer.watchDirs);
              return answer;
            }),
        }),
    });
    const quiet = (options) => ({
      ...options,
      logLevel: "silent",
      metafile: true,
      plugins: options.plugins.map(recording),
    });
    return {
      build: async (options) => {
        const { metafile } = await esbuild.build(quiet(options));
        asked.found.push(
          ...Object.keys(metafile.inputs).map((file) => path.resolve(file)),
        );
      },
      context: async (options) => {
        const context = await esbuild.context(quiet(options));
        contexts.push(context);
        return context;
      },
    };
  }

  const nothingAsked = () => ({ watchFiles: [], watchDirs: [], found: [] });

  it("makes both bundles, and watches every file the front end is made from", async () => {
    const asked = nothingAsked();
    const written = [];
    await buildBundles(false, generated, realEsbuild(asked), (stamp, scripts) =>
      written.push(Object.keys(scripts).sort()),
    );
    assert.deepEqual(written, [Object.keys(SCRIPTS)]);

    const inSource = (file) => path.join(SOURCE, file);
    for (const file of [
      inSource("index.html"),
      inSource("help-and-user-manual.html"),
      inSource("disclosure.html"),
      inSource("css/style.css"),
      inSource("images/favicon.png"),
      inSource("icons/ui-gear.svg"),
      // The dashboard's layout settings: the shipped file, the operator's.
      ...["app-defaults-for-user-configurable", "user-configurable"].map(
        (folder) =>
          path.join(ROOT, "app-config", folder, "ui-defaults_layout.json"),
      ),
    ])
      assert.ok(asked.watchFiles.includes(file), `told to watch ${file}`);
    for (const file of [
      inSource("js/dashboard-init.js"),
      inSource("js/dashboard-manual-figures.js"),
      // The text the User Manual shares with the dashboard's dialogs.
      path.join(ROOT, "src", "lib", "shared-help-content.json"),
    ])
      assert.ok(asked.found.includes(file), `finds ${file} by itself`);
  });

  it("watches every folder a file can be added to, and not the one it writes", async () => {
    const asked = nothingAsked();
    await buildBundles(false, generated, realEsbuild(asked), () => {});
    const folders = asked.watchDirs.map((dir) => path.relative(SOURCE, dir));
    for (const folder of ["", "css", "fonts", "icons", "images", "media"])
      assert.ok(folders.includes(folder), `"${folder}"`);
    for (const folder of folders)
      assert.doesNotMatch(folder, /^(?:dist|js)\b/, folder);
  });

  it("fails the build when a generated file cannot be made, saying why and writing nothing", async () => {
    const written = [];
    await assert.rejects(
      buildBundles(
        false,
        async () => {
          throw new Error("no such setting");
        },
        realEsbuild(nothingAsked()),
        () => written.push("the web client"),
      ),
      /no such setting/,
    );
    assert.deepEqual(written, []);
  });

  it("fails the build when the web client cannot be written, saying why", async () => {
    await assert.rejects(
      buildBundles(false, generated, realEsbuild(nothingAsked()), () => {
        throw new Error("no such icon");
      }),
      /no such icon/,
    );
  });

  it("watching, tells whether the first build was written, and does not fail", async () => {
    const watching = (generate, write) =>
      buildBundles(true, generate, realEsbuild(nothingAsked()), write);
    assert.equal(await watching(generated, () => {}), true);
    const fails = () => {
      throw new Error("a fault to put right");
    };
    assert.equal(await watching(generated, fails), false);
    assert.equal(await watching(async () => fails(), fails), false);
  });
});
