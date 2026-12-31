"use strict";

/**
 * @file test/dashboard-asset-url.test.js
 * @description Every icon and sound the dashboard's scripts ask for is
 *   asked for by its stamped name (src/client/web/js/dashboard-asset-url.js),
 *   and the build wrote a file by that name. Each Activity Log icon is
 *   drawn and each sound played as the dashboard does it, and the url the
 *   browser is given is read back, with the build's stamp where the build
 *   writes it. The third kind, the chain's logo, is checked with the
 *   header's link (test/dashboard-chain.test.js).
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { STAMP_PLACE, addStamp } = require("../src/lib/build-stamp");
const { indexHtmlDocument } = require("./helpers/index-html");
const { BUILT, builtStamp } = require("./helpers/built-web-client");

const STAMP = builtStamp();

let helpers;
let sounds;

before(async () => {
  helpers = await import("../src/client/web/js/dashboard-helpers.js");
  sounds = await import("../src/client/web/js/dashboard-sounds.js");
  // The Activity Log's list and entry template, from the real page.
  const page = indexHtmlDocument();
  document.body.replaceChildren(
    document.importNode(page.getElementById("tplActItem"), true),
    document.importNode(page.getElementById("actList"), true),
  );
});

/**
 * Check that a url asks for one of the app's files by its stamped name,
 * and that the build wrote a file by that name.
 * @param {string} asked  The url the browser was given.
 * @param {string} file   The file, as the script names it.
 */
function assertStamped(asked, file) {
  const at = (url) => decodeURI(new URL(url, "http://app/").pathname);
  const name = at(asked).replace(STAMP_PLACE, STAMP);
  assert.equal(name, addStamp(at(file), STAMP));
  assert.ok(fs.existsSync(path.join(BUILT, name)), `no file ${name}`);
}

describe("a file a script asks for is asked for by its stamped name", () => {
  it("each Activity Log icon", () => {
    const icons = Object.values(helpers.ACT_ICONS);
    assert.ok(icons.length > 0);
    for (const icon of icons) {
      helpers.act(icon, "fee", "Entry", "text");
      const img = document.getElementById("actList").querySelector("img");
      assertStamped(img.src, icon);
    }
  });

  it("each sound", (t) => {
    const played = [];
    /*-
     *  TEST-ONLY global swap: the dashboard plays a sound through a media
     *  element's own `play`, with no stand-in to hand it, and jsdom plays
     *  nothing. The swap records the file each sound asks for. The test
     *  runner puts the original back when this test ends.
     */
    t.mock.method(window.HTMLMediaElement.prototype, "play", function play() {
      played.push(this.src);
      return Promise.resolve();
    });
    const files = Object.keys(sounds)
      .filter((name) => name.startsWith("SOUND_"))
      .map((name) => sounds[name]);
    assert.ok(files.length > 0);
    for (const file of files) sounds.playSoundAlways(file);
    assert.equal(played.length, files.length);
    files.forEach((file, i) => assertStamped(played[i], file));
  });
});
