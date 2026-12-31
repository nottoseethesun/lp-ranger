"use strict";

/**
 * @file test/cache-bust.test.js
 * @description The build writes every file of the web client's but a page
 *   under a name that carries its stamp, and whatever asks for the file
 *   asks by that name (scripts/cache-bust.js). The server lets a browser
 *   keep any file but a page for a year, so a file whose name stayed the
 *   same would leave a browser on an old copy after an upgrade.
 *
 *   The writer is driven on a small web client of the test's own. Then
 *   what the real build wrote is read, for the rule that only a page is
 *   exempt: the build's folder holds every file of the web client's, each
 *   but a page by its stamped name, whatever its kind, and no page or
 *   stylesheet there names one by its plain name, however it names it. A
 *   script must put each url it has the browser load through `assetUrl`.
 */

const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { STAMP_PLACE, addStamp } = require("../src/lib/build-stamp");
const { makeTestTempFolder } = require("../src/lib/test-temp-folders");
const {
  sourceFolders,
  stampOf,
  stampPage,
  stampStylesheet,
  writeWebClient,
} = require("../scripts/cache-bust");
const {
  SOURCE,
  BUILT,
  filesIn,
  sourceFiles,
  builtStamp,
} = require("./helpers/built-web-client");

/*-
 *  Some the app ships, and some it does not, since a new kind of file must
 *  be stamped with no one having to list it.
 */
const KINDS = "css js png webp svg ico woff2 mp3 mp4 json webmanifest xyz";

const isPage = (file) => file.endsWith(".html");

describe("a file's stamped name", () => {
  const names = [
    ["css/style.css", "css/style.v7.css"],
    ["/js/bundle.js", "/js/bundle.v7.js"],
    ["../images/two.dots.png", "../images/two.dots.v7.png"],
    ["/media/A%20Tune.mp3", "/media/A%20Tune.v7.mp3"],
  ];
  for (const [plain, stamped] of names)
    it(`is ${stamped} for ${plain}, and tells its stamp`, () => {
      assert.equal(addStamp(plain, 7), stamped);
      assert.equal(stampOf(stamped), 7);
      assert.equal(stampOf(plain), null);
    });
});

describe("the files a page names", () => {
  it("are stamped whatever their kind, by href or by src", () => {
    for (const kind of KINDS.split(" "))
      assert.equal(
        stampPage(`<a href="/a/b.${kind}"></a><img src="a/b.${kind}">`, 7),
        `<a href="/a/b.v7.${kind}"></a><img src="a/b.v7.${kind}">`,
      );
  });

  it("keep a query and a fragment after the name", () => {
    assert.equal(
      stampPage('<img src="a.svg?b=c.d#e.f">', 7),
      '<img src="a.v7.svg?b=c.d#e.f">',
    );
  });

  it("leave out a page, another host's file and an inline one", () => {
    const html =
      '<a href="/help-and-user-manual.html#fees">Manual</a>' +
      '<a href="/">Dashboard</a><a href="#top">Top</a>' +
      '<script src="https://example.com/a.js"></script>' +
      '<link href="//example.com/b.css">' +
      '<img src="data:image/png;base64,AA==">';
    assert.equal(stampPage(html, 7), html);
  });
});

describe("the files a stylesheet names", () => {
  it("are stamped whatever their kind", () => {
    for (const kind of KINDS.split(" "))
      assert.equal(
        stampStylesheet(`src: url("../a/b.${kind}") format("x");`, 7),
        `src: url("../a/b.v7.${kind}") format("x");`,
      );
  });

  it("leave out another host's file and an inline one", () => {
    const css =
      'src: url("https://example.com/a.woff2"), url("data:font/woff2,AA");';
    assert.equal(stampStylesheet(css, 7), css);
  });
});

describe("writing a build of the web client", () => {
  const SOURCES = {
    "index.html":
      '<link href="css/a.css">' +
      '<b id="x" data-svg="icons/i.svg" data-w="16" data-h="9"></b>' +
      '<script src="js/bundle.js"></script>',
    "manual.html": '<a href="/index.html">Back</a><img src="/images/p.png">',
    "css/a.css": 'a { background: url("../images/p.png"); }',
    "icons/i.svg": '<svg viewBox="0 0 1 1"></svg>\n',
    // Bytes that are no text, so a copy made as text would differ.
    "images/p.png": Buffer.from([0x89, 0x50, 0xff, 0x00, 0xfe]),
    "media/a tune.mp3": "a tune",
    "new/kind.xyz": "a file of a kind the app has none of",
    "js/dashboard-init.js": "a script's source, which the build bundles",
  };
  const SCRIPTS = { "js/bundle.js": `ask("${STAMP_PLACE}", "${STAMP_PLACE}")` };

  let from;
  let to;
  const written = (file) => fs.readFileSync(path.join(to, file), "utf8");

  beforeEach(() => {
    from = makeTestTempFolder("web-client");
    to = path.join(from, "dist");
    for (const [file, data] of Object.entries(SOURCES)) {
      fs.mkdirSync(path.dirname(path.join(from, file)), { recursive: true });
      fs.writeFileSync(path.join(from, file), data);
    }
  });

  it("names every file but a page with the stamp, whatever its kind", () => {
    writeWebClient(7, SCRIPTS, from, to);
    assert.deepEqual(filesIn(to).sort(), [
      "css/a.v7.css",
      "icons/i.v7.svg",
      "images/p.v7.png",
      "index.html",
      "js/bundle.v7.js",
      "manual.html",
      "media/a tune.v7.mp3",
      "new/kind.v7.xyz",
    ]);
    for (const file of ["images/p.png", "media/a tune.mp3", "new/kind.xyz"])
      assert.deepEqual(
        fs.readFileSync(path.join(to, addStamp(file, 7))),
        Buffer.from(SOURCES[file]),
        file,
      );
  });

  it("has each file asked for by that name, by a page, a stylesheet or a script", () => {
    writeWebClient(7, SCRIPTS, from, to);
    assert.equal(
      written("index.html"),
      '<link href="css/a.v7.css">' +
        '<b id="x"><svg width="16" height="9" viewBox="0 0 1 1"></svg></b>' +
        '<script src="js/bundle.v7.js"></script>',
    );
    assert.equal(
      written("manual.html"),
      '<a href="/index.html">Back</a><img src="/images/p.v7.png">',
    );
    assert.equal(
      written("css/a.v7.css"),
      'a { background: url("../images/p.v7.png"); }',
    );
    assert.equal(written("js/bundle.v7.js"), 'ask("7", "7")');
  });

  it("writes a page once every file the page names is there", (t) => {
    const write = fs.writeFileSync;
    const pages = [];
    /*-
     *  TEST-ONLY global swap: the build writes a file through
     *  `fs.writeFileSync` and takes no stand-in for it. The swap looks at
     *  each page as it is written, then writes it. The test runner puts
     *  the original back when this test ends.
     */
    t.mock.method(fs, "writeFileSync", (target, data) => {
      if (isPage(target)) {
        pages.push(path.basename(target));
        for (const [, name] of data.matchAll(/(?:href|src)="\/?([^"]+)"/g))
          assert.ok(
            isPage(name) || fs.existsSync(path.join(to, name)),
            `${path.basename(target)} was written before ${name}`,
          );
      }
      write(target, data);
    });
    writeWebClient(7, SCRIPTS, from, to);
    assert.deepEqual(pages.sort(), ["index.html", "manual.html"]);
  });

  it("keeps the files of the build before, and removes any older one's", () => {
    // What no build of this kind left: a script and a page by plain names.
    fs.mkdirSync(to);
    fs.writeFileSync(path.join(to, "bundle.js"), "");
    fs.writeFileSync(path.join(to, "gone.html"), "");
    for (const stamp of [7, 8, 9]) writeWebClient(stamp, SCRIPTS, from, to);
    const files = filesIn(to);
    assert.deepEqual(files.filter((file) => stampOf(file) === null).sort(), [
      "index.html",
      "manual.html",
    ]);
    assert.deepEqual(files.filter((file) => file.startsWith("css/")).sort(), [
      "css/a.v8.css",
      "css/a.v9.css",
    ]);
    assert.equal(files.filter((file) => stampOf(file) === 8).length, 6);
  });

  it("goes on when another build has removed an older file first", (t) => {
    /*-
     *  Two builds can run at once: a watch's, and one run by hand. Each
     *  lists the older files, then removes them, so one can find a file
     *  gone. Here each is gone just before it is removed.
     */
    const remove = fs.rmSync;
    let removed = 0;
    /*-
     *  TEST-ONLY global swap: the build removes a file through `fs.rmSync`
     *  and takes no stand-in for it. The test runner puts the original
     *  back when this test ends.
     */
    t.mock.method(fs, "rmSync", (target, options) => {
      remove(target);
      removed += 1;
      return remove(target, options);
    });
    for (const stamp of [7, 8, 9]) writeWebClient(stamp, SCRIPTS, from, to);
    assert.equal(removed, 6, "the first build's files");
    assert.equal(filesIn(to).filter((file) => stampOf(file) === 7).length, 0);
  });

  it("fails on a page that names an icon there is no file for", () => {
    fs.rmSync(path.join(from, "icons", "i.svg"));
    assert.throws(
      () => writeWebClient(7, SCRIPTS, from, to),
      /icon file not found: icons\/i\.svg/,
    );
  });

  it("copies from each folder a watch watches, an empty one included", () => {
    fs.mkdirSync(path.join(from, "new", "empty"), { recursive: true });
    fs.mkdirSync(path.join(to, "css"), { recursive: true });
    assert.deepEqual(sourceFolders(from).sort(), [
      "",
      "css",
      "icons",
      "images",
      "media",
      "new",
      path.join("new", "empty"),
    ]);
  });
});

describe("the web client the build wrote", () => {
  const STAMP = builtStamp();
  const files = filesIn(BUILT);

  /** Every file a browser may ask the app for, by its plain name. */
  const PLAIN = [...sourceFiles(), "js/bundle.js", "js/manual-figures.js"];

  it("holds every file of the web client's, each but a page by its stamped name", () => {
    assert.deepEqual(
      files.filter((file) => isPage(file) || stampOf(file) === STAMP).sort(),
      PLAIN.map((file) => (isPage(file) ? file : addStamp(file, STAMP))).sort(),
    );
    assert.deepEqual(
      files.filter((file) => stampOf(file) === null && !isPage(file)),
      [],
      "a file with no stamp in its name",
    );
  });

  /*-
   *  The name of each file but a page, the gallery's screenshots included:
   *  the published site has them from docs/images/.
   */
  const names = [
    ...PLAIN.filter((file) => !isPage(file)),
    ...filesIn(path.join(__dirname, "..", "docs", "images")),
  ].map((file) => path.posix.basename(file));

  for (const plain of PLAIN.filter((file) => /\.(?:html|css)$/.test(file)))
    it(`${plain} asks for nothing but a page by its plain name`, () => {
      const file = isPage(plain) ? plain : addStamp(plain, STAMP);
      const text = fs
        .readFileSync(path.join(BUILT, file), "utf8")
        .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, "");
      assert.deepEqual(
        names.filter((name) => text.includes(name)),
        [],
      );
    });

  it("still asks for its pages by their plain names", () => {
    const index = fs.readFileSync(path.join(BUILT, "index.html"), "utf8");
    assert.match(index, /href="\/?help-and-user-manual\.html[#"]/);
  });

  it("has the stamp in the scripts, and no place left for one", () => {
    const script = fs.readFileSync(
      path.join(BUILT, addStamp("js/bundle.js", STAMP)),
      "utf8",
    );
    assert.ok(script.includes(String(STAMP)));
    assert.ok(!script.includes(STAMP_PLACE));
  });
});

describe("the dashboard's scripts", () => {
  /** Where a script has the browser load a url. */
  const LOAD =
    /\.(?:src|srcset|poster)\s*=[^=]|new Audio\(|setAttribute\(\s*"(?:src|srcset|poster)"/;

  it("ask for no file of the app's but through assetUrl", () => {
    const plain = [];
    for (const script of filesIn(path.join(SOURCE, "js")))
      for (const statement of fs
        .readFileSync(path.join(SOURCE, "js", script), "utf8")
        .split(";")) {
        const at = statement.search(LOAD);
        if (at !== -1 && !statement.includes("assetUrl(", at))
          plain.push(`${script}: ${statement.slice(at)}`);
      }
    // A token's logo is another host's file, and its placeholder is inline.
    assert.deepEqual(plain, [
      "dashboard-token-logos.js: .src = asked ?? TOKEN_LOGO_PLACEHOLDER",
    ]);
  });
});
