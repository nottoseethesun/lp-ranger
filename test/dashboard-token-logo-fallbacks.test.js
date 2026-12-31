"use strict";

/**
 * @file test/dashboard-token-logo-fallbacks.test.js
 * @description What a token's logo falls back on
 *   (src/client/web/js/dashboard-token-logos.js). A chain names its token
 *   lists in its order of preference, and the page reads every one of
 *   them. A token's logo is the first list's that has one for it; when
 *   that logo does not load, the image asks for the next list's, down to
 *   the last, and then shows the transparent placeholder. A token's
 *   symbol is the first list's that names it. A list that cannot be read
 *   is passed over, and the others serve. So is a list not read within
 *   the time limit the server sends (`tokenListTimeoutMs`), so a host
 *   that never answers does not keep the other lists from showing.
 *
 *   A logo address that did not load goes to the back of its token's
 *   line, so the next image of the token asks first for an address that
 *   has not just failed. When every address of a token fails in turn,
 *   the line ends in the order it began.
 *
 *   Each list and each logo is asked for with no referrer: the list's
 *   read by its options, the image by an attribute it has before its
 *   first address.
 *
 *   Runs the real modules under jsdom, on the page's markup from
 *   src/client/web/index.html, and last drives the dashboard's own
 *   painting: a position coming on screen and the position strip's
 *   repaint. The chain is learned through the real `loadActiveChain`,
 *   the lists are read through a scripted fetch, and a logo that does
 *   not load is the image's own `error` event, so no test asks an
 *   outside service.
 */

require("global-jsdom/register");

const { describe, it, before } = require("node:test");
const assert = require("node:assert/strict");
const { indexHtmlDocument } = require("./helpers/index-html");
const { learnUiSettings } = require("./helpers/ui-settings");

// The chain's token lists, in its order of preference.
const URLS = [
  "https://first.example/tokens.json",
  "https://second.example/tokens.json",
  "https://third.example/tokens.json",
];
const PLSX = "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab";
const WPLS = "0xA1077a294dDE1B09bB078844df40758a5D0f9a27";
const HEX = "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39";
const INC = "0x2fa878Ab3F87CC1C9737Fc071108F904c0B0C95d";
const UNLISTED = "0x" + "77".repeat(20);

/** A logo's address at one of the test's own hosts. */
const logoAt = (host, name) => `https://${host}.example/${name}.png`;

/*-
 *  Three token lists in the Uniswap format, by url. PLSX has a logo in
 *  all three. The first list names WPLS without a logo, and only the
 *  third has one for it. HEX is in the second and the third alone, and
 *  the third gives it no symbol. The first and the third give INC the
 *  same logo address.
 */
const LISTS = {
  [URLS[0]]: {
    tokens: [
      { address: PLSX, symbol: "PLSX", logoURI: logoAt("first", "plsx") },
      { address: WPLS, symbol: "WPLS" },
      { address: INC, symbol: "INC", logoURI: logoAt("shared", "inc") },
    ],
  },
  [URLS[1]]: {
    tokens: [
      {
        address: PLSX.toLowerCase(),
        symbol: "PLSX of the second",
        logoURI: logoAt("second", "plsx"),
      },
      { address: HEX, symbol: "HEX", logoURI: logoAt("second", "hex") },
    ],
  },
  [URLS[2]]: {
    tokens: [
      {
        address: PLSX,
        symbol: "PLSX of the third",
        logoURI: logoAt("third", "plsx"),
      },
      {
        address: WPLS,
        symbol: "Wrapped Pulse",
        logoURI: logoAt("third", "wpls"),
      },
      { address: INC, symbol: "INC", logoURI: logoAt("shared", "inc") },
      { address: HEX, logoURI: logoAt("third", "hex") },
    ],
  },
};
const PLSX_LOGOS = ["first", "second", "third"].map((host) =>
  logoAt(host, "plsx"),
);

let chain, logos;

before(async () => {
  document.body.innerHTML = indexHtmlDocument().body.innerHTML;
  chain = await import("../src/client/web/js/dashboard-chain.js");
  logos = await import("../src/client/web/js/dashboard-token-logos.js");
  // The lists' time limit is one of the settings, learned as at startup.
  await learnUiSettings();
  await chain.loadActiveChain({
    fetchFn: async () => ({
      ok: true,
      json: async () => ({ chainId: "pulsechain", tokenListUrls: URLS }),
    }),
    onUnanswered: () => {},
    onAnswered: () => {},
  });
});

/**
 * A request to a host that never answers, as a browser's fetch runs it:
 * it fails with the signal's reason once the page stops it, and a
 * request the page gave no signal fails at once, since nothing could
 * ever end it. Node's time limit does not keep a process running, as an
 * open tab does, so a timer is held until the request is stopped.
 * @param {AbortSignal|undefined} signal  The request's signal.
 * @returns {Promise<never>}
 */
function neverAnswered(signal) {
  if (signal === undefined)
    return Promise.reject(new Error("a request with nothing to stop it"));
  return new Promise((_resolve, reject) => {
    const held = setInterval(() => {}, 1000);
    signal.addEventListener("abort", () => {
      clearInterval(held);
      reject(signal.reason);
    });
  });
}

/**
 * A scripted fetch answering each list's url with its list. It records
 * each url as it is asked (`asked`), the options it is asked with
 * (`askedWith`) and each url as its list is handed over (`answered`). A
 * url in `down` answers http 503. The url `last`, if any, answers only
 * once every other list has been read. The url `silent`, if any, is a
 * host that never answers: its request ends only when the page stops it
 * (`neverAnswered`).
 */
function listServer({ down = [], last, silent } = {}) {
  const asked = [];
  const askedWith = [];
  const answered = [];
  const fetchFn = async (url, options) => {
    asked.push(url);
    askedWith.push(options);
    if (url === silent) return neverAnswered(options.signal);
    // Runs once every step already waiting has run: the other lists' reads.
    if (url === last) await new Promise((resolve) => setImmediate(resolve));
    const ok = !down.includes(url);
    return {
      ok,
      status: ok ? 200 : 503,
      json: async () => {
        answered.push(url);
        return LISTS[url];
      },
    };
  };
  return { asked, askedWith, answered, fetchFn };
}

/** Where a new image of a token's logo loads from first, as the dashboard builds it. */
function logoSrcOf(address) {
  return logos.tokenLogoImg(address).src;
}

/** Have the page read the chain's lists afresh; answers what was warned. */
async function readLists(opts) {
  const warned = [];
  const server = listServer(opts);
  await logos.loadTokenLogos({
    fetchFn: server.fetchFn,
    warnFn: (...args) => warned.push(args.join(" ")),
  });
  return { ...server, warned };
}

/** Have an image's logo not load. */
function fail(img) {
  img.dispatchEvent(new window.Event("error"));
}

describe("several token lists' logos and symbols", () => {
  it("are, for each token, one logo address from each list that has one for it, in the lists' order, an address two lists share kept once", () => {
    const choices = logos.logoChoices(
      URLS.map((url) => logos.logosOfTokenList(LISTS[url])),
    );
    assert.deepEqual(choices.get(PLSX.toLowerCase()), PLSX_LOGOS);
    assert.deepEqual(choices.get(WPLS.toLowerCase()), [
      logoAt("third", "wpls"),
    ]);
    assert.deepEqual(choices.get(HEX.toLowerCase()), [
      logoAt("second", "hex"),
      logoAt("third", "hex"),
    ]);
    assert.deepEqual(choices.get(INC.toLowerCase()), [logoAt("shared", "inc")]);
    assert.equal(choices.size, 4, "no entry for a token no list has");
  });

  it("are, for each token, the symbol of the first list that names it", () => {
    const symbols = logos.firstSymbols(
      URLS.map((url) => logos.symbolsOfTokenList(LISTS[url])),
    );
    assert.equal(symbols.get(PLSX.toLowerCase()), "PLSX");
    assert.equal(symbols.get(WPLS.toLowerCase()), "WPLS");
    assert.equal(symbols.get(HEX.toLowerCase()), "HEX");
    assert.equal(symbols.size, 4);
  });
});

describe("the token lists the page reads", () => {
  it("are every list the chain names, each from its own url", async () => {
    const { asked, warned } = await readLists();
    assert.deepEqual(asked, URLS);
    assert.deepEqual(warned, []);
  });

  it("are each asked for with no referrer", async () => {
    const { askedWith } = await readLists();
    assert.deepEqual(
      askedWith.map((options) => options.referrerPolicy),
      URLS.map(() => "no-referrer"),
    );
  });

  it("are each read under a time limit, which a list read in time never meets", async () => {
    const { askedWith, warned } = await readLists();
    for (const options of askedWith) {
      assert.ok(options.signal instanceof AbortSignal, "a signal to stop it");
      assert.equal(options.signal.aborted, false, "not stopped");
    }
    assert.deepEqual(warned, []);
  });

  it("pass over a list not read within the server's time limit, which the console says, and the others serve", async () => {
    // A limit of the test's own, sent as the server sends the setting.
    await learnUiSettings({ tokenListTimeoutMs: 20 });
    try {
      const { asked, warned } = await readLists({ silent: URLS[0] });
      assert.deepEqual(asked, URLS, "every list is still asked for");
      assert.equal(warned.length, 1);
      assert.ok(warned[0].includes(URLS[0]), "names the list's url");
      assert.ok(warned[0].includes("not read within 20 ms"), warned[0]);
      assert.equal(logoSrcOf(PLSX), PLSX_LOGOS[1]);
      assert.equal(logos.tokenSymbol(PLSX), "PLSX of the second");
      assert.equal(logos.tokenSymbol(WPLS), "Wrapped Pulse");
    } finally {
      await learnUiSettings();
    }
  });

  it("give a token the logo of the first list that has one for it, and the symbol of the first list that names it", async () => {
    await readLists();
    assert.equal(logoSrcOf(PLSX), PLSX_LOGOS[0]);
    assert.equal(logos.tokenSymbol(PLSX), "PLSX");
    // The first list names WPLS and has no logo for it; the third has one.
    assert.equal(logoSrcOf(WPLS), logoAt("third", "wpls"));
    assert.equal(logos.tokenSymbol(WPLS), "WPLS");
    // The first list leaves HEX out.
    assert.equal(logoSrcOf(HEX), logoAt("second", "hex"));
    assert.equal(logos.tokenSymbol(HEX), "HEX");
    assert.equal(logoSrcOf(UNLISTED), logos.TOKEN_LOGO_PLACEHOLDER);
    assert.equal(logos.tokenSymbol(UNLISTED), null);
  });

  it("keep the chain's order when the list to prefer is the last to answer", async () => {
    const { answered } = await readLists({ last: URLS[0] });
    assert.deepEqual(answered, [URLS[1], URLS[2], URLS[0]]);
    assert.equal(logoSrcOf(PLSX), PLSX_LOGOS[0]);
    assert.equal(logos.tokenSymbol(PLSX), "PLSX");
  });

  it("pass over a list that cannot be read, which the console says, and the others serve", async () => {
    const { asked, warned } = await readLists({ down: [URLS[0]] });
    assert.deepEqual(asked, URLS, "every list is still asked for");
    assert.equal(warned.length, 1);
    assert.ok(warned[0].includes(URLS[0]), "names the list's url");
    assert.ok(warned[0].includes("503"), "and what its host answered");
    assert.equal(logoSrcOf(PLSX), PLSX_LOGOS[1]);
    assert.equal(logos.tokenSymbol(PLSX), "PLSX of the second");
    assert.equal(logos.tokenSymbol(WPLS), "Wrapped Pulse");
  });

  it("show every token the placeholder when none can be read, which the console says", async () => {
    await readLists();
    const { warned } = await readLists({ down: URLS });
    for (const token of [PLSX, WPLS, HEX, INC]) {
      assert.equal(logoSrcOf(token), logos.TOKEN_LOGO_PLACEHOLDER);
      assert.equal(logos.tokenSymbol(token), null);
    }
    assert.equal(warned.length, URLS.length + 1);
    URLS.forEach((url, i) => assert.ok(warned[i].includes(url), url));
    assert.match(warned.at(-1), /no token list could be read/);
    assert.match(warned.at(-1), /every token shows a placeholder/);
  });
});

describe("an image of a token's logo", () => {
  it("asks for the next list's logo each time one does not load, down to the last, then shows the placeholder", async () => {
    await readLists();
    const img = logos.tokenLogoImg(PLSX);
    for (const logo of PLSX_LOGOS) {
      assert.equal(img.src, logo);
      fail(img);
    }
    assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER);
    fail(img);
    assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER, "and stays there");
  });

  it("asks with no referrer, from its first address on", async () => {
    await readLists();
    const img = logos.tokenLogoImg(PLSX);
    assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");
    // An element keeps its attributes in the order they were set.
    const names = img.getAttributeNames();
    assert.ok(
      names.indexOf("referrerpolicy") < names.indexOf("src"),
      `set before the first address: ${names}`,
    );
    fail(img);
    assert.equal(img.src, PLSX_LOGOS[1]);
    assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");
  });

  it("shows the placeholder at once for a token no list has a logo for", async () => {
    await readLists();
    for (const token of [UNLISTED, undefined]) {
      const img = logos.tokenLogoImg(token);
      assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER);
      fail(img);
      assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER);
    }
  });

  it("asks for nothing more once it shows the placeholder, so a placeholder that did not load is not asked for without end", async () => {
    await readLists();
    const img = logos.tokenLogoImg(UNLISTED);
    // Count each address the image is told to load from here on.
    const src = Object.getOwnPropertyDescriptor(
      window.HTMLImageElement.prototype,
      "src",
    );
    let asks = 0;
    Object.defineProperty(img, "src", {
      get: () => src.get.call(img),
      set: (address) => {
        asks += 1;
        src.set.call(img, address);
      },
    });
    fail(img);
    fail(img);
    assert.equal(asks, 0);
  });
});

describe("a logo address that did not load", () => {
  it("goes to the back of its token's line, so the next image of the token asks first for one that has not just failed", async () => {
    await readLists();
    fail(logos.tokenLogoImg(PLSX));
    assert.equal(logoSrcOf(PLSX), PLSX_LOGOS[1]);
    const next = logos.tokenLogoImg(PLSX);
    assert.equal(next.src, PLSX_LOGOS[1]);
    fail(next);
    assert.equal(next.src, PLSX_LOGOS[2]);
    fail(next);
    assert.equal(next.src, PLSX_LOGOS[0], "asked again, after the others");
  });

  it("leaves every other token's line as it was", async () => {
    await readLists();
    fail(logos.tokenLogoImg(PLSX));
    assert.equal(logoSrcOf(HEX), logoAt("second", "hex"));
    assert.equal(logoSrcOf(WPLS), logoAt("third", "wpls"));
  });

  it("is said in the console once, with the token's symbol and the address that comes next, however many images of the token it failed for", async (t) => {
    await readLists();
    /*-
     *  TEST-ONLY global swap: the dashboard's log writes through
     *  `console.log` (src/client/web/js/dashboard-log.js) and takes no
     *  stand-in for it, so its lines are read from here. The test runner
     *  puts the original back when this test ends.
     */
    const said = t.mock.method(console, "log", () => {});
    const images = [1, 2, 3, 4, 5].map(() => logos.tokenLogoImg(PLSX));
    images.forEach(fail);
    for (const img of images) assert.equal(img.src, PLSX_LOGOS[1]);
    const lines = said.mock.calls
      .map((call) => call.arguments.join(" "))
      .filter((line) => line.includes("[token-logos]"));
    assert.equal(lines.length, 1, lines.join("\n"));
    for (const part of ["PLSX", PLSX_LOGOS[0], PLSX_LOGOS[1]])
      assert.ok(lines[0].includes(part), `${part} in: ${lines[0]}`);
  });

  it("leaves the line in the order it began when every address of the token fails in turn, as with the network down", async () => {
    await readLists();
    const img = logos.tokenLogoImg(PLSX);
    PLSX_LOGOS.forEach(() => fail(img));
    assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER);
    // The next image starts over from the list the chain prefers.
    const next = logos.tokenLogoImg(PLSX);
    assert.equal(next.src, PLSX_LOGOS[0]);
    fail(next);
    assert.equal(next.src, PLSX_LOGOS[1]);
  });

  it("is asked for again by the next image when it is the token's only one", async (t) => {
    await readLists();
    /*-
     *  TEST-ONLY global swap: the dashboard's log writes through
     *  `console.log` and takes no stand-in for it, so a line it wrote
     *  would be counted here. The test runner puts the original back when
     *  this test ends.
     */
    const said = t.mock.method(console, "log", () => {});
    const img = logos.tokenLogoImg(WPLS);
    fail(img);
    assert.equal(img.src, logos.TOKEN_LOGO_PLACEHOLDER);
    assert.equal(logos.tokenLogoImg(WPLS).src, logoAt("third", "wpls"));
    assert.equal(said.mock.callCount(), 0, "with nothing next to say");
  });
});

describe("the dashboard's own painting", () => {
  const POSITION = {
    walletAddress: "0x1111111111111111111111111111111111111111",
    contractAddress: "0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2",
    positionType: "nft",
    tokenId: "101",
    token0: PLSX,
    token1: WPLS,
    token0Symbol: "PulseX",
    token1Symbol: "Wrapped Pulse",
    fee: 2500,
    tickLower: -100,
    tickUpper: 100,
    liquidity: "1000",
  };
  const poolImages = () => [
    ...document.getElementById("wsPool").querySelectorAll("img"),
  ];
  const statImage = (n) =>
    document.getElementById(`statT${n}Logo`).firstElementChild;
  const rangeImages = () => [
    ...document.getElementById("pmUnit").querySelectorAll("img"),
  ];
  let store;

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
    await readLists();
  });

  it("shows the next list's logo, in the Pool line, atop Position Stats and on the range bar, where the first list's does not load", () => {
    store._applyLocalPositionData(POSITION);
    // The Pool line's first coin, Position Stats' first, the range bar's second.
    const images = [poolImages()[0], statImage(0), rangeImages()[1]];
    for (const img of images) assert.equal(img.src, PLSX_LOGOS[0]);
    images.forEach(fail);
    for (const img of images) assert.equal(img.src, PLSX_LOGOS[1]);
    // The other coin's logo is untouched.
    assert.equal(poolImages()[1].src, logoAt("third", "wpls"));
  });

  it("asks for that logo first when the position strip repaints, and when the position comes on screen again", () => {
    store.posStore.add(POSITION);
    store.posStore.select(0);
    store.updatePosStripUI();
    assert.equal(poolImages()[0].src, PLSX_LOGOS[1]);
    store._applyLocalPositionData(POSITION);
    assert.equal(statImage(0).src, PLSX_LOGOS[1]);
    assert.equal(rangeImages()[1].src, PLSX_LOGOS[1]);
  });

  it("asks for every logo on the page with no referrer", () => {
    store._applyLocalPositionData(POSITION);
    // The Pool line, Position Stats' two coins, the range bar's three prices.
    const places = [
      "wsPool",
      "statT0Logo",
      "statT1Logo",
      "pmUnit",
      "rlLUnit",
      "rlRUnit",
    ];
    const images = places.flatMap((id) => [
      ...document.getElementById(id).querySelectorAll("img"),
    ]);
    assert.equal(images.length, 10);
    for (const img of images)
      assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");
  });
});
