"use strict";

/**
 * @file test/price-lookups-one-order.test.js
 * @description No price lookup has an order of its own.
 *
 *   The operator ranks the price services, and every lookup of a price
 *   follows that ranking: a token's price now, the dust unit's, a pool's
 *   two tokens at a past moment, one token's at a past moment, and the
 *   tools under util/ that price anything. That holds only while one
 *   module builds the list of services for a price now
 *   (src/bot/price-sources-current.js), one walks them for a past price
 *   (src/bot/price-sources-historical.js), and nothing else asks a price
 *   service directly. A lookup written apart from the two would keep
 *   whatever order its author gave it, as three lookups did before.
 *
 *   This is a check of the source. It reads every `.js` file of the app
 *   and its tools, and fails on a file that names a price service's
 *   address, one of the functions that ask a service, or one of the
 *   functions that give the order, unless that file is the one listed
 *   for it here. A new service is asked from one of the two modules, and
 *   a file that has a real reason to ask one itself is added to the list
 *   with that reason.
 */

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

/** The folders that hold the app's code and its tools. */
const FOLDERS = ["src", "util", "scripts"];

/** Folders under them that are not the app's own code. */
const LEFT_OUT = [
  path.join("src", "client", "web", "dist"),
  path.join("util", "test"),
];

const CURRENT = "src/bot/price-sources-current.js";
const HISTORICAL = "src/bot/price-sources-historical.js";

/*-
 *  Each name a file may hold only with a reason, and the files that have
 *  one. A name is matched as a whole word, in code and comments alike.
 */
const ALLOWED = Object.freeze({
  // The services' addresses, read from price-services.json.
  "price-service-urls": [
    "src/lib/price-service-urls.js",
    CURRENT,
    HISTORICAL,
    // Sends every request to CoinGecko, with its key or through GeckoTerminal.
    "src/bot/coingecko-request.js",
    // Where a CoinGecko key of each type is taken; checks such a key.
    "src/lib/coingecko-key.js",
    // Checks that a Moralis key works; its answer is never used as a price.
    "src/lib/moralis-key.js",
    // Asks DefiLlama; asked only by the two modules, through the names below.
    "src/bot/defillama-prices.js",
    // Sends every request to DexTools, a price's and a key check's.
    "src/lib/dextools-key.js",
  ],
  // The functions that ask one service for a price.
  dexToolsCurrent: ["src/bot/dextools-prices.js", CURRENT],
  /*-
   *  The one sender of a request to DexTools, in its turn: the price
   *  lookup's, and the key check's own.
   */
  inDexToolsTurn: ["src/lib/dextools-key.js", "src/bot/dextools-prices.js"],
  dexToolsRequest: ["src/lib/dextools-key.js"],
  _fetchDexScreener: [CURRENT],
  _fetchGeckoTerminalCurrent: [CURRENT],
  _fetchMoralisCurrent: [CURRENT],
  _fetchMoralisHistorical: [HISTORICAL],
  candleCloseAt: ["src/bot/gecko-candles.js", HISTORICAL],
  defiLlamaCurrent: ["src/bot/defillama-prices.js", CURRENT],
  defiLlamaRecordsNear: ["src/bot/defillama-prices.js", HISTORICAL],
  listedCoinPriceNear: ["src/bot/coingecko-listed-history.js", HISTORICAL],
  /*-
   *  The one sender of a request to CoinGecko: a token's price now, a
   *  pool's candles, and the two questions about pools that are no
   *  price (which pool to read, and which side of it).
   */
  coinGeckoPoolsRequest: [
    "src/bot/coingecko-request.js",
    CURRENT,
    "src/bot/gecko-candles.js",
    "src/bot/gecko-pool-cache.js",
  ],
  coinGeckoKeyedRequest: [
    "src/bot/coingecko-request.js",
    "src/bot/coingecko-listed-history.js",
  ],
  // The operator's order, given to the two modules alone.
  currentPriceOrder: ["src/bot/price-order.js", CURRENT],
  pastPriceOrder: ["src/bot/price-order.js", HISTORICAL],
  // The list for a price now, and the lookups built on it.
  currentPriceSources: [
    CURRENT,
    "src/bot/price-fetcher.js",
    "util/diagnostic/verify-compound-usd/index.js",
  ],
  // The steps for a past price, and the lookup built on each.
  historicalPairPrices: [HISTORICAL, "src/bot/price-fetcher.js"],
  historicalTokenPrice: [HISTORICAL, "src/bot/historical-token-price.js"],
});

/** Every `.js` file under `dir`, as a path from the repository's root. */
function jsFilesUnder(dir) {
  const rel = path.relative(ROOT, dir);
  if (LEFT_OUT.includes(rel)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return jsFilesUnder(full);
    return entry.name.endsWith(".js") ? [path.relative(ROOT, full)] : [];
  });
}

/** Whether `text` holds `name` as a whole word. */
function names(text, name) {
  const word = /[A-Za-z0-9_$-]/;
  let from = text.indexOf(name);
  while (from !== -1) {
    const before = text[from - 1] ?? " ";
    const after = text[from + name.length] ?? " ";
    if (!word.test(before) && !word.test(after)) return true;
    from = text.indexOf(name, from + 1);
  }
  return false;
}

/** Each file that holds a name it is not listed for, as "file: name". */
function strays(files) {
  return files.flatMap((file) => {
    const text = fs.readFileSync(path.join(ROOT, file), "utf8");
    const posix = file.split(path.sep).join("/");
    return Object.entries(ALLOWED)
      .filter(
        ([name, allowed]) => !allowed.includes(posix) && names(text, name),
      )
      .map(([name]) => `${posix}: ${name}`);
  });
}

describe("every price lookup follows the one order", () => {
  const files = FOLDERS.flatMap((folder) =>
    jsFilesUnder(path.join(ROOT, folder)),
  );

  it("no file asks a price service, or takes the order, but the ones listed", () => {
    assert.ok(files.length > 100, `only ${files.length} files were read`);
    assert.deepEqual(strays(files), []);
  });

  it("every file listed is there, and holds the name it is listed for", () => {
    for (const [name, allowed] of Object.entries(ALLOWED))
      for (const file of allowed) {
        const text = fs.readFileSync(path.join(ROOT, file), "utf8");
        assert.ok(names(text, name), `${file} does not name ${name}`);
      }
  });

  it("tells a whole word from part of a longer one", () => {
    assert.equal(names("x = pastPriceOrder();", "pastPriceOrder"), true);
    assert.equal(names("x = _pastPriceOrder();", "pastPriceOrder"), false);
    assert.equal(
      names("fetchHistoricalTokenPrice", "historicalTokenPrice"),
      false,
    );
    assert.equal(
      names("historicalTokenPriceUsd(", "historicalTokenPrice"),
      false,
    );
    assert.equal(
      names('require("./price-service-urls")', "price-service-urls"),
      true,
    );
  });
});
