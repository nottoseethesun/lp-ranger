/**
 * @file src/bot/pool-ticks.js
 * @module pool-ticks
 * @description
 * One reading of where a pool's liquidity starts and stops along its
 * price scale, all at one block.
 *
 * A pool's price scale is divided into ticks, and a position may start
 * and stop only at every `tickSpacing`-th of them. The pool keeps a
 * bitmap with one bit for each such tick, set when some position starts
 * or stops there, and for each of those ticks it keeps the net change:
 * how much the liquidity in use rises as the price crosses the tick
 * going up. Adding the net changes from the lowest tick gives the
 * liquidity between each tick and the next, which is what the chart
 * under Position Stats draws.
 *
 * The reading takes the whole bitmap first, then the net change at each
 * tick whose bit is set. That is hundreds of small reads, so they go
 * through Multicall3, a contract that makes many calls in one request
 * and hands back every answer. An endpoint refuses to send an answer
 * above a size of its own, so the calls are split across as many
 * requests as keep each answer under `answerBytesMax`. A small answer is
 * also quick to decode: ethers copies the rest of an answer for each call
 * in it, so one twice the size takes four times as long, which is where
 * that setting's range stops (setting-bounds.json). The first request
 * also asks for the block it ran in and for the pool's tick and
 * liquidity in use at that block, and every later request is pinned to
 * it: the whole reading is of one moment. That is why the tick is asked
 * for here, though whoever names the pool has read its state already
 * (`getPoolState`, src/bot/rebalancer-pools.js): that tick is of an
 * earlier block than the net changes.
 *
 * A reading is checked before it is handed back. Every position adds at
 * its start what it takes away at its stop, so the net changes add up to
 * zero, and added up to the pool's current tick they equal the liquidity
 * the pool itself says is in use. One that fails either is thrown away
 * and read again.
 *
 * The reading is asked as every read the dashboard waits on is
 * (`boundedRead`, src/bot/bounded-read.js): on the endpoint the app's
 * failover holds, each request spaced by the app's queue, within the
 * budget of attempts. `readPoolLiquidity` (src/bot/pool-liquidity.js)
 * asks for it and turns it into the chart's bars
 * (src/bot/pool-bars.js).
 */

"use strict";

const { log } = require("../lib/log");
const rangeMath = require("./range-math");
const { POOL_ABI } = require("./rebalancer-pools");
const { boundedRead } = require("./bounded-read");

/** What the reading asks of Multicall3. */
const _MULTICALL3_ABI = [
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
  "function getBlockNumber() view returns (uint256 blockNumber)",
];

/** What the reading asks of the pool: `slot0`, and these three. */
const _POOL_TICKS_ABI = [
  ...POOL_ABI,
  "function liquidity() view returns (uint128)",
  "function tickBitmap(int16 wordPosition) view returns (uint256)",
  "function ticks(int24 tick) view returns (uint128 liquidityGross, int128 liquidityNet, uint256 feeGrowthOutside0X128, uint256 feeGrowthOutside1X128, int56 tickCumulativeOutside, uint160 secondsPerLiquidityOutsideX128, uint32 secondsOutside, bool initialized)",
];

/** The bits in one word of the pool's bitmap, a tick each. */
const _TICKS_PER_WORD = 256;

/*-
 *  How Multicall3's answer is laid out, in the 32-byte words the chain
 *  encodes values in. The answer opens with two words, where the list
 *  starts and how many answers it holds. Each call then takes four
 *  beside its own answer: where its entry starts, whether it succeeded,
 *  where its answer starts and how long that is.
 */
const _WORD_BYTES = 32;
const _ANSWER_HEAD_WORDS = 2;
const _CALL_HEAD_WORDS = 4;

/** The budget of attempts was spent with no reading of a pool's ticks. */
class PoolTicksUnavailableError extends Error {
  /**
   * @param {number} attempts  How many attempts were made.
   * @param {Error} lastErr    The last attempt's failure.
   */
  constructor(attempts, lastErr) {
    super(
      `The pool's ticks could not be read in ${attempts} attempt(s): ` +
        lastErr.message,
      { cause: lastErr },
    );
    this.name = "PoolTicksUnavailableError";
  }
}

/**
 * One call for Multicall3 to make: the contract, the function, and how
 * many bytes of the answer it takes. Every function asked here answers
 * with values of a fixed size, a word each, so its answer is as many
 * words as the function has outputs.
 *
 * @param {string} target  The contract to call.
 * @param {object} iface   The contract's ethers Interface.
 * @param {string} method  The function's name.
 * @param {Array} args     Its arguments.
 * @returns {{target: string, iface: object, method: string,
 *   callData: string, answerBytes: number}}
 */
function _call(target, iface, method, args) {
  const outputs = iface.getFunction(method).outputs.length;
  return {
    target,
    iface,
    method,
    callData: iface.encodeFunctionData(method, args),
    answerBytes: (_CALL_HEAD_WORDS + outputs) * _WORD_BYTES,
  };
}

/**
 * Split calls across requests, in order, so that no request's answer is
 * above the size an endpoint sends.
 *
 * @param {object[]} calls        From `_call`.
 * @param {number} answerBytesMax  The largest answer to ask for.
 * @returns {object[][]}  The calls of each request.
 */
function _requestsOf(calls, answerBytesMax) {
  const head = _ANSWER_HEAD_WORDS * _WORD_BYTES;
  const requests = [];
  let request = [];
  let bytes = head;
  for (const call of calls) {
    if (request.length > 0 && bytes + call.answerBytes > answerBytesMax) {
      requests.push(request);
      request = [];
      bytes = head;
    }
    request.push(call);
    bytes += call.answerBytes;
  }
  if (request.length > 0) requests.push(request);
  return requests;
}

/**
 * Make one request of Multicall3 and read each call's answer.
 *
 * `aggregate3` can pay the contracts it calls, so it is not marked a
 * read; `staticCall` asks it as one. With `allowFailure` off, one call
 * that fails fails the request, and the reading with it.
 *
 * @param {object} multicall  The Multicall3 contract, on one endpoint.
 * @param {object[]} calls    From `_call`.
 * @param {number} [block]    The block to ask at; the latest when absent.
 * @returns {Promise<object[]>}  Each call's decoded answer, in order.
 */
async function _ask(multicall, calls, block) {
  const overrides = block === undefined ? {} : { blockTag: block };
  const answers = await multicall.aggregate3.staticCall(
    calls.map((c) => ({
      target: c.target,
      allowFailure: false,
      callData: c.callData,
    })),
    overrides,
  );
  return calls.map((c, i) =>
    c.iface.decodeFunctionResult(c.method, answers[i].returnData),
  );
}

/**
 * The first and the last word of a pool's bitmap.
 *
 * A bit stands for a tick a position can start or stop at, counted in
 * steps of `tickSpacing` from zero, and a word holds 256 of them, so the
 * words run from the one holding the lowest such tick to the one holding
 * the highest.
 *
 * @param {number} tickSpacing  The pool's.
 * @returns {{first: number, last: number}}
 */
function _wordRange(tickSpacing) {
  const highestStep = Math.floor(rangeMath.MAX_TICK / tickSpacing);
  return {
    first: Math.floor(-highestStep / _TICKS_PER_WORD),
    last: Math.floor(highestStep / _TICKS_PER_WORD),
  };
}

/**
 * The ticks whose bit is set in one word of the bitmap, lowest first.
 *
 * @param {bigint} bits         The word.
 * @param {number} word         Its place in the bitmap.
 * @param {number} tickSpacing  The pool's.
 * @returns {number[]}
 */
function _ticksInWord(bits, word, tickSpacing) {
  const ticks = [];
  if (bits === 0n) return ticks;
  for (let bit = 0; bit < _TICKS_PER_WORD; bit++) {
    if (((bits >> BigInt(bit)) & 1n) === 1n)
      ticks.push((word * _TICKS_PER_WORD + bit) * tickSpacing);
  }
  return ticks;
}

/**
 * Refuse a reading that does not add up.
 *
 * @param {{tick: number, net: bigint}[]} ticks  Lowest first.
 * @param {number} currentTick  The pool's current tick.
 * @param {bigint} inUse  The liquidity the pool says is in use.
 * @throws {Error} Naming what does not add up, so that the reading is
 *   read again and not drawn.
 */
function _checkAddsUp(ticks, currentTick, inUse) {
  let running = 0n;
  let atPrice = 0n;
  for (const t of ticks) {
    running += t.net;
    if (t.tick <= currentTick) atPrice = running;
  }
  if (running !== 0n)
    throw new Error(
      `the net changes at the pool's ticks add up to ${running}, not zero`,
    );
  if (atPrice !== inUse)
    throw new Error(
      `the net changes up to the pool's tick ${currentTick} add up to ` +
        `${atPrice}, and the pool says ${inUse} is in use`,
    );
}

/**
 * The net change at each tick set in the bitmap, lowest first.
 *
 * @param {object} multicall  The Multicall3 contract, on one endpoint.
 * @param {object} pool       The pool's ethers Interface.
 * @param {object[]} words    Each bitmap word's answer, lowest first.
 * @param {number} block      The block the reading is of.
 * @param {object} o          The reading's request (`readPoolTicks`).
 * @returns {Promise<{ticks: {tick: number, net: bigint}[],
 *   requests: number}>}  The net changes, and how many requests they
 *   took.
 */
async function _netChanges(multicall, pool, words, block, o) {
  const { first } = _wordRange(o.tickSpacing);
  const set = words.flatMap(([bits], i) =>
    _ticksInWord(bits, first + i, o.tickSpacing),
  );
  const calls = set.map((tick) => _call(o.poolAddress, pool, "ticks", [tick]));
  const requests = _requestsOf(calls, o.answerBytesMax);
  const answers = await Promise.all(
    requests.map((request) => _ask(multicall, request, block)),
  );
  const ticks = answers
    .flat()
    .map((answer, i) => ({ tick: set[i], net: answer.liquidityNet }));
  return { ticks, requests: requests.length };
}

/**
 * One attempt at the reading, on one endpoint.
 *
 * @param {object} provider   The endpoint's provider.
 * @param {object} ethersLib  ethers.
 * @param {object} o          The reading's request (`readPoolTicks`).
 * @returns {Promise<object>}  The reading (`readPoolTicks`).
 * @throws {Error} When a request fails, or the reading does not add up.
 */
async function _readPoolTicksOnce(provider, ethersLib, o) {
  const multicall = new ethersLib.Contract(
    o.multicall3,
    _MULTICALL3_ABI,
    provider,
  );
  const pool = new ethersLib.Interface(_POOL_TICKS_ABI);
  const { first, last } = _wordRange(o.tickSpacing);
  const calls = [
    _call(o.multicall3, multicall.interface, "getBlockNumber", []),
    _call(o.poolAddress, pool, "slot0", []),
    _call(o.poolAddress, pool, "liquidity", []),
  ];
  for (let word = first; word <= last; word++)
    calls.push(_call(o.poolAddress, pool, "tickBitmap", [word]));
  const [opening, ...later] = _requestsOf(calls, o.answerBytesMax);
  /*-
   *  The opening request runs at the latest block and says which one
   *  that was; every other request is then asked at that block.
   */
  const [blockAnswer, slot0, inUse, ...openingWords] = await _ask(
    multicall,
    opening,
    undefined,
  );
  const block = Number(blockAnswer.blockNumber);
  const laterWords = await Promise.all(
    later.map((request) => _ask(multicall, request, block)),
  );
  const { ticks, requests } = await _netChanges(
    multicall,
    pool,
    [...openingWords, ...laterWords.flat()],
    block,
    o,
  );
  const tick = Number(slot0.tick);
  _checkAddsUp(ticks, tick, inUse[0]);
  log.info(
    "[pool-ticks] pool %s at block %d: the price is in tick %d, liquidity changes at %d tick(s), read in %d request(s)",
    o.poolAddress,
    block,
    tick,
    ticks.length,
    1 + later.length + requests,
  );
  return { block, tick, sqrtPriceX96: slot0.sqrtPriceX96, ticks };
}

/**
 * Read where a pool's liquidity starts and stops, at one block.
 *
 * @param {object} ethersLib  ethers.
 * @param {object} o
 * @param {string} o.multicall3    The chain's Multicall3 contract
 *   (chains.json → `contracts.multicall3`).
 * @param {string} o.poolAddress   The pool.
 * @param {number} o.tickSpacing   The pool's tick spacing.
 * @param {number} o.answerBytesMax   The largest answer to ask an endpoint
 *   for in one request (bot-config-defaults.json →
 *   `poolLiquidityChart.answerBytesMaxPerRequest`).
 * @returns {Promise<{block: number, tick: number, sqrtPriceX96: bigint,
 *   ticks: {tick: number, net: bigint}[]}>}  The block read at, the
 *   pool's tick and price at that block, and each tick where the pool's
 *   liquidity changes with its net change, lowest first.
 * @throws {PoolTicksUnavailableError} When the budget of attempts is
 *   spent with no reading that adds up, the last failure its `cause`.
 */
function readPoolTicks(ethersLib, o) {
  return boundedRead({
    tag: "pool-ticks",
    label: `the ticks of pool ${o.poolAddress}`,
    // The whole reading on one endpoint, since its requests share a block.
    run: (provider) => _readPoolTicksOnce(provider, ethersLib, o),
    onExhausted: (attempts, lastErr) => {
      throw new PoolTicksUnavailableError(attempts, lastErr);
    },
  });
}

module.exports = {
  readPoolTicks,
  PoolTicksUnavailableError,
  _readPoolTicksOnce,
  _requestsOf,
};
