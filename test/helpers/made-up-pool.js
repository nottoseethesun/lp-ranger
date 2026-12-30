"use strict";

/**
 * @file test/helpers/made-up-pool.js
 * @description A made-up pool on a made-up chain, for the tests of the
 *   chart of a position in its entire pool (src/bot/pool-ticks.js,
 *   src/bot/pool-bars.js, src/bot/pool-liquidity.js).
 *
 *   `madeUpPool` builds what a pool's contract holds from the positions a
 *   test puts in it: the net change at each tick, the bitmap, the
 *   liquidity in use. `madeUpChain` is an endpoint that answers from it.
 *   The bot asks through the real ethers library, so its requests are
 *   encoded as they are for a real endpoint, and the stand-in decodes
 *   them: a call to the factory, a coin or the pool, and Multicall3's
 *   `aggregate3` with each call inside it. Every request is kept, with
 *   the block it asked at and the size of its answer in bytes, which is
 *   the size a real endpoint holds against its limit. Nothing leaves the
 *   machine.
 */

const ethers = require("ethers");

const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
const POOL = "0x3d3fF0F4FD039f8d94effA935678128072B72f6B";
const TOKEN0 = "0xA0b73E1Ff0B80914AB6fe0444E65848C4C34450b";
const TOKEN1 = "0xAEbcD0F8f69ECF9587e292bdfc4d731c1abedB68";

/*-
 *  The functions the made-up chain answers, as their contracts declare
 *  them. Written out here and not taken from the bot's modules, so that a
 *  function the bot misnames is one this chain does not know.
 */
const _CHAIN_ABI = [
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
  "function getBlockNumber() view returns (uint256)",
  "function getPool(address, address, uint24) view returns (address)",
  "function feeAmountTickSpacing(uint24) view returns (int24)",
  "function decimals() view returns (uint8)",
  "function slot0() view returns (uint160, int24, uint16, uint16, uint16, uint8, bool)",
  "function liquidity() view returns (uint128)",
  "function tickBitmap(int16) view returns (uint256)",
  "function ticks(int24) view returns (uint128, int128, uint256, uint256, int56, uint160, uint32, bool)",
];

/** The bits in one word of a pool's bitmap. */
const _TICKS_PER_WORD = 256;

/**
 * A made-up pool, as its contract would hold these positions.
 *
 * @param {object} o
 * @param {number} o.tickSpacing  The pool's tick spacing.
 * @param {number} o.tick  The tick the price is in.
 * @param {{tickLower: number, tickUpper: number, liquidity: bigint}[]}
 *   o.positions  Every position in the pool.
 * @param {number} [o.decimals0]  The first coin's decimals, 18 unless given.
 * @param {number} [o.decimals1]  The second coin's, 18 unless given.
 * @returns {object}  `tickSpacing`, `tick`, `sqrtPriceX96`, `decimals0`,
 *   `decimals1`; `net` and `gross`, each a Map from a tick to the pool's
 *   figure there; and `inUse`, the liquidity of the positions the price is
 *   inside.
 */
function madeUpPool({
  tickSpacing,
  tick,
  positions,
  decimals0 = 18,
  decimals1 = 18,
}) {
  const net = new Map();
  const gross = new Map();
  const add = (map, at, amount) => map.set(at, (map.get(at) ?? 0n) + amount);
  let inUse = 0n;
  for (const p of positions) {
    add(net, p.tickLower, p.liquidity);
    add(net, p.tickUpper, -p.liquidity);
    add(gross, p.tickLower, p.liquidity);
    add(gross, p.tickUpper, p.liquidity);
    if (p.tickLower <= tick && tick < p.tickUpper) inUse += p.liquidity;
  }
  // The price at the start of its tick, in the contract's fixed point.
  const sqrtPriceX96 = BigInt(Math.floor(Math.sqrt(1.0001 ** tick) * 2 ** 96));
  return {
    tickSpacing,
    tick,
    sqrtPriceX96,
    decimals0,
    decimals1,
    net,
    gross,
    inUse,
  };
}

/** One word of the pool's bitmap: a bit for each tick with a position edge. */
function _bitmapWord(pool, word) {
  let bits = 0n;
  for (const tick of pool.gross.keys()) {
    const step = tick / pool.tickSpacing;
    if (Math.floor(step / _TICKS_PER_WORD) !== word) continue;
    bits |= 1n << BigInt(step - word * _TICKS_PER_WORD);
  }
  return bits;
}

/**
 * A made-up chain holding one pool: an endpoint's provider that answers
 * from it, and what it was asked.
 *
 * @param {object} pool  From `madeUpPool`.
 * @param {object} [o]
 * @param {number} [o.block]  The chain's latest block, 5000 unless given.
 * @param {(tick: number, net: bigint) => bigint} [o.netAt]  What the
 *   pool answers as a tick's net change, for a test of an endpoint that
 *   answers wrongly; the pool's own figure unless given.
 * @param {(request: number) => boolean} [o.failsAt]  Whether the chain
 *   refuses a request, counted from 0 over the chain's whole life; none
 *   unless given.
 * @returns {{provider: {call: Function}, requests: object[],
 *   lib: object}}  `provider`, the endpoint. `requests`, each request made
 *   of it: `calls`, how many calls Multicall3 was handed, or null for a
 *   call made directly; `blockTag`, the block it asked at, undefined for
 *   the latest; `answerBytes`, the size of its answer. `lib`, an ethers
 *   library whose every endpoint answers from this chain, for the app's
 *   failover to be stood up on (`withMockRpc`,
 *   test/helpers/mock-pool-rpc.js).
 */
function madeUpChain(pool, o = {}) {
  const block = o.block ?? 5000;
  const netAt = o.netAt ?? ((_tick, net) => net);
  const failsAt = o.failsAt ?? (() => false);
  const requests = [];
  const abi = new ethers.Interface(_CHAIN_ABI);
  /*-
   *  Each function by its selector, worked out once. The library works a
   *  selector out again each time it is asked for one, and a reading of a
   *  pool with a long bitmap asks thousands of times.
   */
  const bySelector = new Map(
    abi.fragments
      .filter((fragment) => fragment.type === "function")
      .map((fragment) => [fragment.selector, fragment]),
  );
  const aggregate3 = abi.getFunction("aggregate3").selector;

  /** The values one call answers with, by its function. */
  const values = {
    getBlockNumber: () => [block],
    getPool: () => [POOL],
    feeAmountTickSpacing: () => [pool.tickSpacing],
    decimals: (_args, to) => [
      to.toLowerCase() === TOKEN0.toLowerCase()
        ? pool.decimals0
        : pool.decimals1,
    ],
    slot0: () => [pool.sqrtPriceX96, pool.tick, 0, 1, 1, 0, true],
    liquidity: () => [pool.inUse],
    tickBitmap: ([word]) => [_bitmapWord(pool, Number(word))],
    ticks: ([at]) => {
      const tick = Number(at);
      const gross = pool.gross.get(tick) ?? 0n;
      const net = netAt(tick, pool.net.get(tick) ?? 0n);
      return [gross, net, 0, 0, 0, 0, 0, gross > 0n];
    },
  };

  /** Answer one call to one contract. */
  function answer(to, data) {
    const selector = data.slice(0, 10);
    const fragment = bySelector.get(selector);
    if (fragment === undefined)
      throw new Error(`the made-up chain has no function ${selector}`);
    const args = abi.decodeFunctionData(fragment, data);
    return abi.encodeFunctionResult(fragment, values[fragment.name](args, to));
  }

  const provider = {
    async call(tx) {
      const index = requests.length;
      const request = { calls: null, blockTag: tx.blockTag, answerBytes: 0 };
      requests.push(request);
      if (failsAt(index)) throw new Error("the made-up chain refused");
      let hex;
      if (tx.data.startsWith(aggregate3)) {
        const [calls] = abi.decodeFunctionData("aggregate3", tx.data);
        request.calls = calls.length;
        hex = abi.encodeFunctionResult("aggregate3", [
          calls.map((c) => [true, answer(c.target, c.callData)]),
        ]);
      } else hex = answer(tx.to, tx.data);
      request.answerBytes = (hex.length - 2) / 2;
      return hex;
    },
  };

  /** Each endpoint the app's failover builds answers from this chain. */
  function JsonRpcProvider() {
    this.call = (tx) => provider.call(tx);
  }
  const lib = {
    Contract: ethers.Contract,
    Interface: ethers.Interface,
    ZeroAddress: ethers.ZeroAddress,
    JsonRpcProvider,
  };
  return { provider, requests, lib };
}

module.exports = {
  madeUpPool,
  madeUpChain,
  MULTICALL3,
  POOL,
  TOKEN0,
  TOKEN1,
};
