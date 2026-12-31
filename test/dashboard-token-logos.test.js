"use strict";

/**
 * @file test/dashboard-token-logos.test.js
 * @description Each token's logo, left of its name in the Pool line and
 *   atop Position Stats (src/client/web/js/dashboard-token-logos.js). The page reads
 *   the chain's token list once, from the url the server names with the
 *   chain, and matches tokens by contract address. A token with no logo,
 *   a chain with no list, a list that cannot be read and a logo that
 *   fails to load all show the transparent placeholder. The chain here
 *   names one list; a chain that names several, and what a token's logo
 *   falls back on, are in test/dashboard-token-logo-fallbacks.test.js.
 *
 *   The list gives each token's symbol too. The bar of a position's
 *   price range says what its three prices are in: the second coin's
 *   logo and symbol, a slash, and the first coin's. A coin the list
 *   leaves out is named there by the dashboard's own name for it, and a
 *   name or a symbol over eight characters is cut to eight. The chart of
 *   the position in its entire pool names the two coins the same way,
 *   through `coinSymbol` (test/dashboard-pool-chart-names.test.js).
 *
 *   Runs the real modules under jsdom, on the page's markup from
 *   src/client/web/index.html, and last drives the dashboard's own painting: a
 *   position coming on screen, the position strip's repaint, and the
 *   clearing when no position is on screen. The chain is learned through
 *   the real `loadActiveChain` and the list read through a scripted
 *   fetch, so no test asks an outside service.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");

const LIST_URL = "https://list.example/tokens.json";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const UNLISTED = "0x" + "77".repeat(20);
const LONG_SYMBOL = "0x" + "7a".repeat(20);
const HEX_LOGO = "https://logos.example/hex.png";
const WPLS_LOGO = "https://logos.example/wpls.png";
// A token list in the Uniswap format, its addresses in lower case.
const LIST = {
  name: "A list of the test's own",
  tokens: [
    { address: HEX.toLowerCase(), symbol: "HEX", logoURI: HEX_LOGO },
    { address: WPLS.toLowerCase(), symbol: "WPLS", logoURI: WPLS_LOGO },
    { address: UNLISTED.replace("77", "78"), symbol: "NOLOGO" },
    { address: "0x" + "79".repeat(20), logoURI: "http://logos.example/x.png" },
    { address: LONG_SYMBOL, symbol: "TWELVELETTER" },
  ],
};

let chain, logos;

before(async () => {
  document.body.innerHTML = indexHtmlDocument().body.innerHTML;
  chain = await import("../src/client/web/js/dashboard-chain.js");
  logos = await import("../src/client/web/js/dashboard-token-logos.js");
  // A list's read takes its time limit from the settings, as at startup.
  await learnUiSettings();
});

/** Have the page learn a chain whose token lists are at `tokenListUrls`. */
function learnChain(tokenListUrls) {
  return chain.loadActiveChain({
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ chainId: "pulsechain", tokenListUrls }),
    }),
    onUnanswered: () => {},
    onAnswered: () => {},
  });
}

/** Where an image of a token's logo loads from, as the dashboard builds it. */
function logoSrcOf(address) {
  return logos.tokenLogoImg(address).src;
}

/** A scripted fetch answering with `body`, recording each url asked. */
function listServer(body, status = 200) {
  const asked = [];
  const fetchFn = async (url) => {
    asked.push(url);
    return { ok: status < 400, status, json: async () => body };
  };
  return { asked, fetchFn };
}

describe("a token list's logos", () => {
  it("are kept by lower-case contract address, https logos only", () => {
    const map = logos.logosOfTokenList(LIST);
    assert.equal(map.get(HEX.toLowerCase()), HEX_LOGO);
    assert.equal(map.size, 2, "no entry for a token without an https logo");
  });
});

describe("a token list's symbols", () => {
  it("are kept by lower-case contract address, a token with none left out", () => {
    const map = logos.symbolsOfTokenList(LIST);
    assert.equal(map.get(WPLS.toLowerCase()), "WPLS");
    assert.equal(map.size, 4, "no entry for the token with no symbol");
  });

  it("are none for a list with no tokens, or a token with an empty symbol", () => {
    assert.equal(logos.symbolsOfTokenList({}).size, 0);
    const list = { tokens: [{ address: HEX, symbol: "" }, null] };
    assert.equal(logos.symbolsOfTokenList(list).size, 0);
  });
});

describe("the token logos the page shows", () => {
  it("are all the placeholder on a chain with no list, which nobody is asked for", async () => {
    await learnChain([]);
    const server = listServer(LIST);
    await logos.loadTokenLogos({ fetchFn: server.fetchFn });
    assert.deepEqual(server.asked, []);
    assert.equal(logoSrcOf(HEX), logos.TOKEN_LOGO_PLACEHOLDER);
    assert.equal(logos.tokenSymbol(HEX), null, "and no token has a symbol");
  });

  it("are all the placeholder when the list cannot be read, which the console says", async () => {
    await learnChain([LIST_URL]);
    const warned = [];
    await logos.loadTokenLogos({
      fetchFn: listServer(LIST, 503).fetchFn,
      warnFn: (...args) => warned.push(args.join(" ")),
    });
    assert.equal(logoSrcOf(HEX), logos.TOKEN_LOGO_PLACEHOLDER);
    assert.equal(warned.length, 2);
    assert.ok(warned[0].includes(LIST_URL), "names the list's url");
    assert.match(warned[1], /every token shows a placeholder/);
  });

  it("come from the chain's list, matched by address in any case", async () => {
    await learnChain([LIST_URL]);
    const server = listServer(LIST);
    await logos.loadTokenLogos({ fetchFn: server.fetchFn });
    assert.deepEqual(server.asked, [LIST_URL]);
    assert.equal(logoSrcOf(HEX), HEX_LOGO);
    assert.equal(logoSrcOf(HEX.toUpperCase().replace("0X", "0x")), HEX_LOGO);
    assert.equal(logoSrcOf(UNLISTED), logos.TOKEN_LOGO_PLACEHOLDER);
    assert.equal(logoSrcOf(undefined), logos.TOKEN_LOGO_PLACEHOLDER);
  });

  it("come with each token's symbol from the same list, matched by address in any case", () => {
    assert.equal(logos.tokenSymbol(HEX), "HEX");
    assert.equal(logos.tokenSymbol(WPLS.toLowerCase()), "WPLS");
    assert.equal(logos.tokenSymbol(UNLISTED), null);
    assert.equal(logos.tokenSymbol(undefined), null);
  });

  it("give a coin's symbol where one is wanted, cut to the length asked for", () => {
    assert.equal(logos.coinSymbol(HEX, "HEX", 12), "HEX");
    assert.equal(logos.coinSymbol(WPLS, "Wrapped Pulse", 12), "WPLS");
    assert.equal(logos.coinSymbol(LONG_SYMBOL, "x", 12), "TWELVELETTER");
    assert.equal(logos.coinSymbol(LONG_SYMBOL, "x", 8), "TWELVELE\u2026");
  });

  it("give the dashboard's own name for a coin the list leaves out, cut the same way, and nothing for a coin with neither", () => {
    assert.equal(
      logos.coinSymbol(UNLISTED, "Wrapped Pulse", 13),
      "Wrapped Pulse",
    );
    assert.equal(
      logos.coinSymbol(UNLISTED, "Wrapped Pulse", 8),
      "Wrapped \u2026",
    );
    assert.equal(
      logos.coinSymbol(undefined, "Wrapped Pulse", 8),
      "Wrapped \u2026",
    );
    for (const name of [undefined, null, "", 7])
      assert.equal(logos.coinSymbol(UNLISTED, name, 8), null);
  });

  it("show the placeholder when a logo fails to load", () => {
    const img = logos.tokenLogoImg(HEX);
    assert.equal(img.src, HEX_LOGO);
    img.dispatchEvent(new window.Event("error"));
    assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER);
  });

  it("sit left of each token's name in the Pool line", () => {
    logos.paintTokenPair("wsPool", "HEX", "WPLS", HEX, WPLS);
    const parts = [...document.getElementById("wsPool").childNodes];
    assert.deepEqual(
      parts.map((n) => (n.nodeName === "IMG" ? n.src : n.textContent)),
      [HEX_LOGO, "HEX", " / ", WPLS_LOGO, "WPLS"],
    );
    assert.equal(parts[0].className, "9mm-pos-mgr-token-logo");
  });

  it("sit left of each token's name atop Position Stats, smaller, and are placeholders with no position", () => {
    logos.paintStatTokenLogos({ token0: HEX, token1: UNLISTED });
    const img = (n) =>
      document.getElementById(`statT${n}Name`).previousElementSibling
        .firstElementChild;
    assert.equal(img(0).src, HEX_LOGO);
    assert.equal(img(1).src, logos.TOKEN_LOGO_PLACEHOLDER);
    assert.match(img(0).className, /9mm-pos-mgr-token-logo-sm/);
    logos.paintStatTokenLogos(null);
    assert.equal(img(0).src, logos.TOKEN_LOGO_PLACEHOLDER);
  });
});

describe("what the range bar's prices are in", () => {
  /*-
   *  A position as the store holds it. The dashboard's own name for a
   *  token is its name on the chain, which the list's symbol is shorter
   *  than.
   */
  const POSITION = {
    token0: HEX,
    token1: WPLS,
    token0Symbol: "HEX",
    token1Symbol: "Wrapped Pulse",
  };
  const SLOTS = ["pmUnit", "rlLUnit", "rlRUnit"];
  /*-
   *  A slot's parts in order. A coin is its logo's address and the text
   *  after the logo; what is between two coins is a run of text.
   */
  const parts = (id) =>
    [...document.getElementById(id).childNodes].map((node) =>
      node.nodeName === "SPAN"
        ? [node.querySelector("img").src, node.textContent]
        : node.textContent,
    );

  it("is said after each of its three prices: the second coin's logo and symbol, a slash, and the first coin's", () => {
    logos.paintRangeUnits(POSITION);
    for (const id of SLOTS)
      assert.deepEqual(parts(id), [
        [WPLS_LOGO, "WPLS /"],
        " ",
        [HEX_LOGO, "HEX"],
      ]);
    assert.equal(logos.rangeUnitText(POSITION), "WPLS / HEX");
  });

  it("keeps each coin with its logo and the slash with the coin before it, so a line breaks only between the two coins", () => {
    logos.paintRangeUnits(POSITION);
    for (const id of SLOTS) {
      const [first, between, second] = document.getElementById(id).childNodes;
      for (const coin of [first, second]) {
        assert.equal(coin.className, "9mm-pos-mgr-range-coin", id);
        assert.equal(coin.firstChild.nodeName, "IMG", id);
      }
      // A space of its own, in no coin: the one place a line may break.
      assert.equal(between.nodeType, window.Node.TEXT_NODE, id);
      assert.equal(between.textContent, " ", id);
    }
  });

  it("has each logo at the size of the text it is in", () => {
    logos.paintRangeUnits(POSITION);
    const images = document.getElementById("rlLUnit").querySelectorAll("img");
    assert.equal(images.length, 2);
    for (const image of images)
      assert.equal(
        image.className,
        "9mm-pos-mgr-token-logo 9mm-pos-mgr-token-logo-text",
      );
  });

  it("names a coin the list leaves out by the dashboard's name for it, cut to eight characters, with the placeholder for its logo", () => {
    const position = { ...POSITION, token1: UNLISTED };
    logos.paintRangeUnits(position);
    for (const id of SLOTS)
      assert.deepEqual(parts(id), [
        [logos.TOKEN_LOGO_PLACEHOLDER, "Wrapped \u2026 /"],
        " ",
        [HEX_LOGO, "HEX"],
      ]);
    assert.equal(logos.rangeUnitText(position), "Wrapped \u2026 / HEX");
  });

  it("cuts a symbol of the list's that is over eight characters to eight", () => {
    const position = { ...POSITION, token0: LONG_SYMBOL };
    assert.equal(logos.tokenSymbol(LONG_SYMBOL), "TWELVELETTER");
    assert.equal(logos.rangeUnitText(position), "WPLS / TWELVELE\u2026");
    logos.paintRangeUnits(position);
    assert.equal(parts("pmUnit")[2][1], "TWELVELE\u2026");
  });

  it("shows a question mark for a coin with neither a symbol nor a name", () => {
    const position = { token0: HEX, token1: UNLISTED };
    assert.equal(logos.rangeUnitText(position), "? / HEX");
  });

  it("is said by nothing once no position is on screen", () => {
    logos.paintRangeUnits(POSITION);
    logos.paintRangeUnits(null);
    for (const id of SLOTS)
      assert.equal(document.getElementById(id).childNodes.length, 0);
    assert.equal(logos.rangeUnitText(null), "");
  });
});

describe("the dashboard's own painting", () => {
  const POSITION = {
    walletAddress: "0x1111111111111111111111111111111111111111",
    contractAddress: "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2",
    positionType: "nft",
    tokenId: "101",
    token0: HEX,
    token1: WPLS,
    token0Symbol: "HEX",
    token1Symbol: "WPLS",
    fee: 2500,
    tickLower: -100,
    tickUpper: 100,
    liquidity: "1000",
  };
  const poolLogos = () =>
    [...document.getElementById("wsPool").querySelectorAll("img")].map(
      (img) => img.src,
    );
  const statLogos = () =>
    [0, 1].map(
      (n) => document.getElementById(`statT${n}Logo`).firstElementChild.src,
    );
  const rangeLogos = () =>
    [...document.getElementById("pmUnit").querySelectorAll("img")].map(
      (img) => img.src,
    );
  let store, positions;

  before(async () => {
    /*-
     *  TEST-ONLY global swap: the position modules ask the server through
     *  the browser's fetch and take no stand-in for it. This answers for
     *  the server for the rest of the file, so it stays in place: the
     *  file runs in a process of its own, which no other file shares.
     */
    globalThis.fetch = async () => ({
      ok: false,
      status: 404,
      json: async () => ({}),
    });
    await learnUiSettings();
    store = await import("../src/client/web/js/dashboard-positions-store.js");
    positions = await import("../src/client/web/js/dashboard-positions.js");
  });

  it("puts a position's logos in the Pool line and atop Position Stats as it comes on screen", () => {
    store._applyLocalPositionData(POSITION);
    assert.deepEqual(poolLogos(), [HEX_LOGO, WPLS_LOGO]);
    assert.deepEqual(statLogos(), [HEX_LOGO, WPLS_LOGO]);
  });

  it("says what the range bar's prices are in as a position comes on screen, and takes the price of the one before away", () => {
    document.getElementById("pmPrice").textContent = "1.5";
    store._applyLocalPositionData(POSITION);
    assert.deepEqual(rangeLogos(), [WPLS_LOGO, HEX_LOGO]);
    assert.equal(document.getElementById("pmUnit").textContent, "WPLS / HEX");
    assert.equal(document.getElementById("pmPrice").textContent, "");
  });

  it("paints the Pool line's logos again when the position strip repaints", () => {
    document.getElementById("wsPool").replaceChildren();
    store.posStore.add(POSITION);
    store.posStore.select(0);
    store.updatePosStripUI();
    assert.deepEqual(poolLogos(), [HEX_LOGO, WPLS_LOGO]);
  });

  it("shows placeholders atop Position Stats once no position is on screen", () => {
    positions.clearPositionDisplay();
    const none = logos.TOKEN_LOGO_PLACEHOLDER;
    assert.deepEqual(statLogos(), [none, none]);
  });

  it("no longer says what the range bar's prices are in once no position is on screen", () => {
    store._applyLocalPositionData(POSITION);
    assert.equal(rangeLogos().length, 2);
    positions.clearPositionDisplay();
    for (const id of ["pmUnit", "rlLUnit", "rlRUnit"])
      assert.equal(document.getElementById(id).childNodes.length, 0);
  });
});

describe("startup", () => {
  it("reads the token list only once the Disclosure is accepted", () => {
    /*-
     *  The order lives in dashboard-init.js, whose import runs the whole
     *  page, so it is read rather than run. Startup waits on
     *  `initDisclaimer()`, which resolves when the Disclosure is accepted
     *  and never when it is declined. Only its callback starts
     *  `_afterDisclaimer`, and the list is read there and nowhere else.
     *  Until the list is read, every logo is the placeholder, which is
     *  drawn from the page itself and asks no host.
     */
    const src = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "src",
        "client",
        "web",
        "js",
        "dashboard-init.js",
      ),
      "utf8",
    );
    const gate = src.indexOf("initDisclaimer().then(");
    const gateEnd = src.indexOf("\n});", gate);
    const start = src.indexOf("_afterDisclaimer();");
    const body = src.indexOf("function _afterDisclaimer()");
    const bodyEnd = src.indexOf("} // end _afterDisclaimer");
    const read = src.indexOf("loadTokenLogos(");
    assert.ok(gate > -1, "startup waits on the Disclosure");
    assert.ok(start > gate && start < gateEnd, "then starts the page");
    assert.equal(src.split("_afterDisclaimer();").length, 2, "only there");
    assert.ok(read > body && read < bodyEnd, "which reads the list");
    assert.equal(src.split("loadTokenLogos(").length, 2, "only there");
    /*-
     *  Once the list is read, the page paints again what shows a logo or
     *  a symbol of the list's: the position strip, the logos atop
     *  Position Stats, what the range bar's prices are in, and the two
     *  coins' names in the chart of the position in its entire pool.
     */
    const then = src.slice(read, src.indexOf("\n  });", read));
    for (const repaint of [
      "updatePosStripUI();",
      "paintStatTokenLogos(posStore.getActive());",
      "paintRangeUnits(posStore.getActive());",
      "renamePoolChartCoins(posStore.getActive());",
    ])
      assert.ok(then.includes(repaint), repaint);
  });
});
