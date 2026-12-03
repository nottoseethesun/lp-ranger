/**
 * @file test/nft-scan-floor-coverage.test.js
 * @description Every per-NFT event scan is bounded by that NFT's own
 *   mint block.
 *
 * An NFT cannot emit `IncreaseLiquidity`, `Collect` or
 * `DecreaseLiquidity` before it is minted, so resolving one floor for
 * the POOL and handing it to every NFT in a rebalance chain makes each
 * NFT walk every block before its own mint. On a long chain that is the
 * dominant cost of the whole scan: for a pool created two years before
 * the wallet's first deposit and a 132-rebalance chain, 954 chunks per
 * NFT across ~133 NFTs at the 9,000-block chunk width — the best part
 * of a day of paced requests, nearly all of it blocks where the NFT did
 * not yet exist.
 *
 * Five files scan a chain of NFTs, and nothing in the code connects
 * them, so this is a structural guard rather than a per-file rule. Any
 * file that scans one NFT's events must route its floor through
 * `src/bot/nft-mint-blocks.js`, or be listed in `EXEMPT` below with a
 * reason. A new scan site fails CI until one of those is true.
 *
 * Sites are identified two ways, by helper name and by shape — see the
 * note on `NFT_LABEL`. Name matching alone only covers helpers the list
 * already knows about, which is the same limitation that let the same
 * mistake be made independently five times.
 */

"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const SRC = path.join(__dirname, "..", "src", "lib");

/*-
 *  The folders whose modules can scan, with their subfolders: the ones
 *  the programs share, in src/lib/, and the server's and the bot's own.
 */
const SCAN_DIRS = [
  SRC,
  ...["server", "bot"].map((d) => path.join(__dirname, "..", "src", d)),
];

/**
 * Every module in those folders and their subfolders, with its source,
 * named by its path within its folder: a file name for one at the top.
 * @returns {{name: string, src: string}[]}
 */
function _modules() {
  const modules = [];
  const walk = (root, dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(root, p);
      else if (e.name.endsWith(".js"))
        modules.push({
          name: path.relative(root, p).split(path.sep).join("/"),
          src: fs.readFileSync(p, "utf8"),
        });
    }
  };
  for (const dir of SCAN_DIRS) walk(dir, dir);
  return modules;
}

/*-
 *  Named calls that scan NFT event history — one NFT at a time, or a
 *  whole chain at once.
 *
 *  The batched pair is here for the same reason as the rest. A caller
 *  of `scanChainNftEvents` supplies the mint blocks the batch floors
 *  each NFT at; hand it an empty map and every NFT silently falls back
 *  to the pool's creation block — the waste this guard exists to catch,
 *  reached through another name.
 */
const SCAN_CALLS =
  /\b(scanNftEvents|detectCompoundsOnChain|scanCollectAndDrain|scanNewestCollectAndDrain|scanChainNftEvents|fetchChainNftEvents|fetchNewestNftEvents)\s*\(/;

/*- The general shape, independent of any helper's name: a chunked scan
 *  whose label names a tokenId is by definition a per-NFT scan.
 *
 *  This detector is what makes the guard complete. The name list above
 *  can only match helpers it already names, so a per-NFT scan reached
 *  through a new helper is invisible to it — and invisible to a guard
 *  is indistinguishable from bounded. */
const NFT_LABEL = /label:\s*`[^`]*#\$\{\s*tokenId\s*\}/;

/**
 * Files allowed to scan without importing the mint-block helper, and
 * why. Each entry is a claim a reader can check.
 */
const EXEMPT = {
  "compounder.js":
    "defines scanNftEvents/detectCompoundsOnChain; the floor is its caller's to set",
  "event-scanner-mint-lookup.js":
    "searches FOR a mint block, so cannot be bounded by one; exits at the first hit instead",
  "hodl-baseline.js":
    "searches FOR the current NFT's mint block, so cannot be bounded by one",
  "position-history-mint.js":
    "searches FOR the chain's oldest NFT's mint block, so cannot be bounded by one",
};

/** Every module that scans one NFT's events, by file name. */
function scanSites() {
  return _modules()
    .filter((m) => SCAN_CALLS.test(m.src) || NFT_LABEL.test(m.src))
    .map((m) => m.name);
}

/*-
 *  A load of the shared helper, src/bot/nft-mint-blocks.js. Only a bot
 *  module may load it: one at the top of src/bot/ names it
 *  `./nft-mint-blocks`, one in a subfolder `../nft-mint-blocks`, with a
 *  `../` more for each level deeper.
 */
const LOADS_HELPER = /require\(["'](?:\.\/|(?:\.\.\/)+)nft-mint-blocks["']\)/;

/**
 * Whether a module routes its floor through the shared helper.
 * @param {string} file  The module's name, as `_modules` gives it.
 * @returns {boolean}
 */
function isBounded(file) {
  const { src } = _modules().find((m) => m.name === file);
  return LOADS_HELPER.test(src);
}

describe("per-NFT scan floors", () => {
  it("finds the scan sites at all", () => {
    /*- Guards the guard: if the call names are ever renamed, this test
     *  would quietly pass by matching nothing. */
    assert.ok(
      scanSites().length >= 4,
      `expected several NFT scan sites, found ${scanSites().join(", ")}`,
    );
  });

  it("reads the modules in subfolders, and takes their load of the helper", () => {
    /*-
     *  A scan site in a subfolder of src/bot/ is read like any other, and
     *  its `../nft-mint-blocks` counts as the floor.
     */
    const names = _modules().map((m) => m.name);
    assert.ok(
      names.includes("telegram-notifications/balanced-notifier.js"),
      "the walk does not reach src/bot/telegram-notifications/",
    );
    assert.ok(LOADS_HELPER.test('require("./nft-mint-blocks")'));
    assert.ok(LOADS_HELPER.test("require('../nft-mint-blocks')"));
    assert.ok(LOADS_HELPER.test('require("../../nft-mint-blocks")'));
  });

  it("finds sites by label as well as by call name", () => {
    /*- If the label detector stops matching — a label reworded, the
     *  interpolation renamed — the guard narrows to name matching alone
     *  and still reports success. */
    const byLabel = _modules()
      .filter((m) => NFT_LABEL.test(m.src))
      .map((m) => m.name);
    assert.ok(
      byLabel.length >= 3,
      `the per-NFT label detector matched only ${byLabel.join(", ") || "nothing"}`,
    );
  });

  it("bounds every scan site by the NFT's own mint block", () => {
    const unbounded = scanSites().filter(
      (f) => !isBounded(f) && !(f in EXEMPT),
    );
    assert.deepEqual(
      unbounded,
      [],
      `these scan NFT events without a per-NFT floor: ${unbounded.join(", ")}. ` +
        "Use nftScanFrom() from src/bot/nft-mint-blocks.js, or add an entry to " +
        "EXEMPT in this test saying why the NFT's mint block is not the " +
        "right lower bound.",
    );
  });

  it("keeps the exemption list honest", () => {
    /*- An exemption for a file that no longer scans is dead weight that
     *  makes the list look more considered than it is. */
    const sites = scanSites();
    for (const f of Object.keys(EXEMPT)) {
      assert.ok(
        sites.includes(f),
        `${f} is exempted but no longer scans NFT events — drop the entry`,
      );
    }
  });
});

describe("the reads that cover a rebalance chain", () => {
  /*-
   *  The shape this guard is about: one read for a whole chain of NFTs.
   *  The batch floors each NFT at the mint block its caller hands it, so
   *  every such caller must pass the chain's mint blocks — without them
   *  every NFT silently falls back to the shared floor.
   */
  const CHAIN_READS = [
    "bot-recorder-scan-helpers.js",
    "position-history-scan-helpers.js",
  ];

  /*-
   *  The batch call, with its arguments, naming the mint blocks — and
   *  not as an empty map, which floors nothing.
   */
  const PASSES_MINT_BLOCKS =
    /scanChainNftEvents\([^;]*\bmintBlocks\b(?!:\s*new Map)/;

  it("recognises a batch call that passes the mint blocks", () => {
    // Guards the guard, in both argument styles the code uses.
    assert.match(
      "scanChainNftEvents(ids, {\n  mintBlocks,\n  sharedFloor,\n});",
      PASSES_MINT_BLOCKS,
    );
    assert.match(
      "scanChainNftEvents(ids, { mintBlocks: mintBlocksByTokenId(e) });",
      PASSES_MINT_BLOCKS,
    );
    assert.doesNotMatch(
      "scanChainNftEvents(ids, { mintBlocks: new Map(), sharedFloor });",
      PASSES_MINT_BLOCKS,
    );
  });

  for (const file of CHAIN_READS) {
    it(`${file} reads the chain in one batch, floored per NFT`, () => {
      const src = fs.readFileSync(
        path.join(__dirname, "..", "src", "bot", file),
        "utf8",
      );
      assert.match(
        src,
        PASSES_MINT_BLOCKS,
        `${file} must read the chain in one batch and pass each NFT's ` +
          "mint block to it",
      );
    });
  }
});
