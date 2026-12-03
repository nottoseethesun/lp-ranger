"use strict";

/**
 * @file src/bot/nft-events-batch.js
 * @module nft-events-batch
 * @description
 * Fetches `IncreaseLiquidity` / `Collect` / `DecreaseLiquidity` history
 * for a WHOLE chain of NFTs in one pass, instead of one pass per NFT.
 * A caller that needs only some of the three names them, and pays only
 * for those.
 *
 * ## Why
 *
 * `scanNftEvents` in `src/bot/compounder.js` pins its filter to a single
 * token (`topics: [topicHash, tidHex]`), so a caller walking a chain
 * runs it once per NFT. Each NFT is scanned from its own mint block to
 * the chain head, so the windows overlap almost completely — the oldest
 * NFT covers the pool's whole life and every younger one re-reads
 * blocks its elders already read. On a 132-rebalance chain that is
 * ~53,000 paced requests, hours of wall clock.
 *
 * `tokenId` is the first **indexed** parameter on all three events, and
 * a JSON-RPC topic slot accepts an array of values matched as OR. One
 * filter can therefore carry the entire chain, collapsing those
 * overlapping passes into a single sweep of their union: three event
 * types over the union range, in two id groups, about 1,000 requests for
 * the same chain.
 *
 * The node does the filtering. This is not "fetch more and discard" —
 * the same logs come back, in one response set rather than 133.
 *
 * ## The contract that makes it safe
 *
 * Batching moves the token identity from the *request* to the
 * *response*: a per-NFT result set is implicitly labelled by the id the
 * caller asked about, whereas here the logs arrive interleaved and are
 * partitioned by `topics[1]`. Two rules keep that sound:
 *
 * 1. **Every requested id gets an entry**, with empty arrays when it
 *    genuinely has no events. A caller that reads a missing key as
 *    "no events" would silently lose an NFT's history; `eventsFor`
 *    throws instead, so a lookup that was never prepared with the right
 *    query fails loudly rather than returning a plausible zero.
 * 2. **Each NFT's logs are re-floored to its own mint block.** The
 *    union range starts at the earliest floor in the set, which is
 *    below most NFTs' own floors. Filtering per id afterwards makes the
 *    batched result identical to what a per-NFT scan returns, so
 *    batching changes the cost and not the meaning.
 *
 * The head block is resolved ONCE for the whole batch, so every NFT and
 * every event type ends at the same block, each NFT starting at its own
 * floor. The per-NFT path resolves it once per event type for the same
 * reason.
 *
 * ## One NFT's newest events
 *
 * `fetchNewestNftEvents` is the one read here that does not fetch a
 * whole history. A caller that wants only an NFT's latest event of a
 * type walks the windows from the head down and stops at the first that
 * holds one. It shares the query, the decoder and the order with the
 * batch read, so the two cannot disagree about a log.
 */

const config = require("../lib/config");
const sendTx = require("./send-transaction");
const { scanChunked } = require("./get-logs-chunked");
const { nftScanFrom } = require("./nft-mint-blocks");
const { IFACE, parseLogs } = require("./nft-event-parse");
const { topicForTokenId } = require("./nft-token-topic");
const { emojiId } = require("./logger");

/**
 * Token ids per filter.
 *
 * The shipped PulseChain endpoints accept a 132-value topic array
 * over a 9,000-block window. The JSON-RPC spec sets no such minimum,
 * though, and an operator's own node may cap the array. Chunking caps
 * every request at 100 ids, so a chain of any length reads on any node
 * that accepts 100, at ceil(n/100) passes rather than n.
 */
const ID_BATCH_SIZE = 100;

/** The three events this module fetches, in a fixed order. */
const EVENT_NAMES = Object.freeze([
  "IncreaseLiquidity",
  "Collect",
  "DecreaseLiquidity",
]);

/** The result field each event's history is stored under. */
const FIELD_OF = Object.freeze({
  IncreaseLiquidity: "ilEvents",
  Collect: "collectEvents",
  DecreaseLiquidity: "dlEvents",
});

/**
 * The event types a batch fetches, checked and in `EVENT_NAMES` order.
 *
 * A caller that needs only some of the histories names them. Each event
 * type is a full pass over the union range, so a reader that uses only
 * `Collect` and `DecreaseLiquidity` would otherwise pay half as much
 * again for `IncreaseLiquidity` logs it never reads.
 *
 * Checked before any request is made, so a misspelled name fails
 * immediately rather than after a long scan.
 *
 * @param {Iterable<string>} [requested]  Defaults to all three.
 * @returns {string[]}
 */
function eventNamesOf(requested) {
  if (requested === undefined || requested === null) return [...EVENT_NAMES];
  const wanted = new Set(requested);
  for (const name of wanted) {
    if (!EVENT_NAMES.includes(name)) {
      throw new Error(
        `nft-events-batch: unknown event "${name}" — expected one of ` +
          EVENT_NAMES.join(", "),
      );
    }
  }
  if (wanted.size === 0) {
    throw new Error("nft-events-batch: no event types requested");
  }
  return EVENT_NAMES.filter((name) => wanted.has(name));
}

/**
 * Recover the token id a log belongs to.
 *
 * Reads `topics[1]` — the indexed `tokenId` — rather than decoding the
 * whole log, so partitioning cannot depend on the ABI being right about
 * the unindexed fields.
 *
 * @param {{topics: string[]}} log
 * @returns {string|null}  Decimal id, or null when the log has no
 *   second topic (not one of ours).
 */
function tokenIdOfLog(log) {
  if (log === undefined || log === null) return null;
  if (!Array.isArray(log.topics) || log.topics.length < 2) return null;
  try {
    return BigInt(log.topics[1]).toString(10);
  } catch {
    return null;
  }
}

/**
 * Split a list into fixed-size groups. The last group holds the
 * remainder, and no group is empty.
 *
 * @template T
 * @param {T[]} ids
 * @param {number} size  Largest group.
 * @returns {T[][]}
 */
function _chunkIds(ids, size) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/**
 * Per-id scan floor for every id in the set, and the union floor.
 *
 * Each id keeps its own floor — that is what the batched result is
 * filtered back to — while the single request covers from the lowest of
 * them. `nftScanFrom` owns how a mint block and the shared floor combine
 * (`Math.max`: the later of the two wins); see docs/engineering.md §
 * "Per-NFT Scan Windows".
 *
 * @param {string[]} tokenIds
 * @param {Map<string, number>} mintBlocks  tokenId -> mint block, as
 *   `mintBlocksByTokenId` builds it. Only a Map is read: any other value
 *   leaves every id at `sharedFloor`.
 * @param {number} sharedFloor  Floor beneath every id's own, such as the
 *   pool's creation block.
 * @returns {{floors: Map<string, number>, unionFrom: number}}
 */
function scanFloors(tokenIds, mintBlocks, sharedFloor) {
  const floors = new Map();
  let unionFrom = null;
  for (const id of tokenIds) {
    const from = nftScanFrom(mintBlocks, id, sharedFloor);
    floors.set(String(id), from);
    if (unionFrom === null || from < unionFrom) unionFrom = from;
  }
  return { floors, unionFrom: unionFrom === null ? sharedFloor : unionFrom };
}

/**
 * Empty result shape, so every requested id has a real entry.
 *
 * Carries a field only for each event type that was fetched. An entry
 * from a `Collect`/`DecreaseLiquidity` batch has no `ilEvents` at all,
 * rather than an empty one, so a consumer reaching for a history that
 * was never requested fails on `undefined` instead of reading `[]` as
 * "this NFT never added liquidity".
 *
 * @param {string[]} [names=EVENT_NAMES]  Event types fetched.
 * @returns {{ilEvents?: object[], collectEvents?: object[], dlEvents?: object[], ilLogsCount?: number}}
 */
function emptyEvents(names = EVENT_NAMES) {
  const entry = {};
  for (const name of names) entry[FIELD_OF[name]] = [];
  if (names.includes("IncreaseLiquidity")) entry.ilLogsCount = 0;
  return entry;
}

/**
 * Run one chunked scan for a single (event type, id-group) pair.
 *
 * The label names the group's first NFT and how many follow it, so the
 * progress lines of two reads running at once can be told apart.
 *
 * @param {object} o  Scan options shared by every group. `direction` and
 *   `onChunk`, when given, go to `scanChunked` as they are: a read of
 *   an NFT's newest events walks from the head down and stops early
 *   (`fetchNewestNftEvents`).
 * @param {string} name  Event type.
 * @param {string[]} groupIds  The group's token ids, in decimal.
 * @returns {Promise<object[]>}  Raw logs.
 */
async function _scanGroup(o, name, groupIds) {
  const topics = groupIds.map(topicForTokenId);
  const eventTopic = o.iface.getEvent(name).topicHash;
  const first = groupIds[0];
  const label = `nft-batch ${name} #${first} ${emojiId(first)} +${groupIds.length - 1}`;
  return scanChunked({
    provider: o.provider,
    fromBlock: o.fromBlock,
    toBlock: o.toBlock,
    chunkSize: o.chunkSize,
    direction: o.direction,
    onChunk: o.onChunk,
    label,
    query: (f, t) =>
      o.provider.getLogs({
        address: o.address,
        fromBlock: f,
        toBlock: t,
        topics: [eventTopic, topics],
      }),
  });
}

/**
 * Chain order: block, then position within the block.
 *
 * Callers depend on this order. `classifyCompounds` reads an NFT's FIRST
 * `IncreaseLiquidity` as the mint deposit and every later one as a
 * compound. A compound sorted ahead of the mint would be skipped, and
 * the mint counted as a compound, with nothing logged either way.
 *
 * The transport already delivers this order: `scanChunked` walks windows
 * in sequence, and each id lives in exactly one id-group. Sorting here
 * keeps the order a property of this module, whatever its dependencies
 * do. `Array.prototype.sort` is stable, so logs lacking an `index` keep
 * their arrival order.
 *
 * @param {{blockNumber: number, index?: number}} a
 * @param {{blockNumber: number, index?: number}} b
 * @returns {number}  Negative when `a` comes first.
 */
function _byChainOrder(a, b) {
  if (a.blockNumber !== b.blockNumber) return a.blockNumber - b.blockNumber;
  const ai = typeof a.index === "number" ? a.index : 0;
  const bi = typeof b.index === "number" ? b.index : 0;
  return ai - bi;
}

/**
 * Drop logs that fall below the id's OWN floor, then put each id's logs
 * in chain order.
 *
 * The single request covers from the lowest floor in the set, which is
 * below most ids' floors. Re-flooring here makes the batched result
 * identical to a per-NFT scan of each id. A log whose id has no floor
 * was not requested, and is dropped.
 *
 * @param {object[]} logs  Raw logs from every id-group.
 * @param {Map<string, number>} floors  Requested id -> its floor.
 * @returns {Map<string, object[]>}  Kept logs per id, in chain order.
 */
function _keepAtOrAbove(logs, floors) {
  const out = new Map();
  for (const log of logs) {
    const id = tokenIdOfLog(log);
    if (id === null) continue;
    const floor = floors.get(id);
    if (floor === undefined) continue;
    if (typeof log.blockNumber === "number" && log.blockNumber < floor)
      continue;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push(log);
  }
  for (const list of out.values()) list.sort(_byChainOrder);
  return out;
}

/**
 * Fetch the three event histories for a whole chain of NFTs at once.
 *
 * @param {object} o
 * @param {string[]} o.tokenIds     Every NFT in the chain. An empty list
 *   reads nothing and returns an empty Map.
 * @param {Map<string, number>} o.mintBlocks tokenId -> mint block; see
 *   `scanFloors`.
 * @param {number} o.sharedFloor    Floor beneath every id's own, such as
 *   the pool's creation block.
 * @param {object} o.provider       ethers provider.
 * @param {object} o.iface          ethers Interface carrying the three events.
 * @param {string} o.address        NonfungiblePositionManager address.
 * @param {number} [o.toBlock]      Head block. Resolved once when absent,
 *   so every id and event type ends at the same block.
 * @param {number} [o.chunkSize]    Block-window width.
 * @param {Function} o.parseLogs    (iface, logs) -> decoded events.
 *   Required: called for each event type that finds logs.
 * @param {Iterable<string>} [o.eventNames]  Event types to fetch;
 *   defaults to all three. See `eventNamesOf`.
 * @returns {Promise<Map<string, object>>}  One entry per requested id.
 */
async function fetchChainNftEvents(o) {
  const names = eventNamesOf(o.eventNames);
  /*-
   *  De-duplicated: a repeated id would take a second slot in the topic
   *  array, and the id-group size is what bounds that array.
   */
  const ids = [...new Set((o.tokenIds ?? []).map(String))];
  if (ids.length === 0) return new Map();
  const { floors, unionFrom } = scanFloors(ids, o.mintBlocks, o.sharedFloor);
  const head =
    typeof o.toBlock === "number"
      ? o.toBlock
      : await o.provider.getBlockNumber();
  const groups = _chunkIds(ids, ID_BATCH_SIZE);

  /*-
   *  Result skeleton FIRST, so every requested id has an entry even if
   *  the scans return nothing for it. A missing key would otherwise be
   *  indistinguishable from an NFT with no history.
   */
  const byId = new Map();
  for (const id of ids) byId.set(id, emptyEvents(names));

  const base = {
    provider: o.provider,
    iface: o.iface,
    address: o.address,
    fromBlock: unionFrom,
    toBlock: head,
    chunkSize: o.chunkSize,
  };
  for (const name of names) {
    const scans = groups.map((g) => _scanGroup(base, name, g));
    const perGroup = await Promise.all(scans);
    const logsOfType = perGroup.flat();
    const split = _keepAtOrAbove(logsOfType, floors);
    for (const [id, logs] of split.entries()) {
      const entry = byId.get(id);
      if (entry === undefined) continue;
      entry[FIELD_OF[name]] = o.parseLogs(o.iface, logs);
      if (name === "IncreaseLiquidity") entry.ilLogsCount = logs.length;
    }
  }
  return byId;
}

/**
 * One NFT's newest events of each type asked for: the events in the
 * newest window of blocks that holds any, in chain order.
 *
 * For a caller that wants an NFT's LATEST event of a type and not its
 * whole history. A rebalance that found its NFT already empty wants that
 * NFT's final `Collect` and its last `DecreaseLiquidity`
 * (src/bot/earlier-drain.js). Both sit near the chain's head, while the
 * floor sits at the NFT's mint, or at the pool's creation when no mint
 * is named. Read oldest first, the walk pays for the NFT's whole life,
 * or the pool's, to reach them. This walks each type's windows from the
 * head down and stops at the first one that answers, so the cost is how
 * long ago the event was, not how old the NFT is.
 *
 * Each type is walked on its own, so the two fields can come from
 * different windows. A type with no event at or above the floor is
 * walked to the floor, and its field is empty.
 *
 * @param {object} o
 * @param {string|number} o.tokenId  The NFT.
 * @param {number} o.fromBlock   The NFT's floor, which the caller takes
 *   through src/bot/nft-mint-blocks.js as every per-NFT scan does.
 * @param {object} o.provider    ethers provider.
 * @param {object} o.iface       ethers Interface carrying the events.
 * @param {string} o.address     NonfungiblePositionManager address.
 * @param {number} [o.toBlock]   Head block. Resolved once when absent, so
 *   every event type starts from the same block.
 * @param {number} [o.chunkSize] Block-window width.
 * @param {Function} o.parseLogs (iface, logs) -> decoded events.
 * @param {Iterable<string>} [o.eventNames]  Event types to fetch;
 *   defaults to all three. See `eventNamesOf`.
 * @returns {Promise<object>}  One entry, shaped as `emptyEvents` shapes
 *   it: a field for each event type asked for.
 * @throws When a window's read fails.
 */
async function fetchNewestNftEvents(o) {
  const names = eventNamesOf(o.eventNames);
  const id = String(o.tokenId);
  const head =
    typeof o.toBlock === "number"
      ? o.toBlock
      : await o.provider.getBlockNumber();
  const base = {
    provider: o.provider,
    iface: o.iface,
    address: o.address,
    fromBlock: o.fromBlock,
    toBlock: head,
    chunkSize: o.chunkSize,
    direction: "desc",
    onChunk: (found) => found.length > 0,
  };
  const scans = names.map((name) => _scanGroup(base, name, [id]));
  const perName = await Promise.all(scans);
  const entry = emptyEvents(names);
  names.forEach((name, i) => {
    const logs = [...perName[i]].sort(_byChainOrder);
    entry[FIELD_OF[name]] = o.parseLogs(o.iface, logs);
    if (name === "IncreaseLiquidity") entry.ilLogsCount = logs.length;
  });
  return entry;
}

/**
 * One read, shared by every consumer in a pass.
 *
 * The first call starts the read, and every later call gets the same
 * promise, so the chain is read once however many consumers ask. A read
 * that fails is not kept: a call after the failure starts a fresh one.
 * Callers waiting on the read when it fails all get its error.
 *
 * @template T
 * @param {() => Promise<T>} readOnce  Performs the read.
 * @returns {() => Promise<T>}
 */
function shareRead(readOnce) {
  let pending = null;
  return function sharedRead() {
    if (pending === null) {
      pending = readOnce().catch((err) => {
        pending = null;
        throw err;
      });
    }
    return pending;
  };
}

/**
 * Read one NFT's events out of a batch result.
 *
 * Throws when the id was not part of the batch. That is the point: a
 * caller reaching for an id the query was never prepared with has a
 * bug, and returning an empty result would hide it as "this NFT has no
 * history" — which downstream reads as a closed epoch with no fees.
 *
 * @param {Map<string, object>} batch
 * @param {string|number} tokenId
 * @returns {object}
 */
function eventsFor(batch, tokenId) {
  const id = String(tokenId);
  const hit = batch.get(id);
  if (hit === undefined) {
    throw new Error(
      `nft-events-batch: no events fetched for #${id} — the batch was ` +
        `prepared for ${batch.size} other id(s). Add it to tokenIds.`,
    );
  }
  return hit;
}

/**
 * The whole-chain counterpart of `scanNftEvents`.
 *
 * Supplies what `scanNftEvents` supplies for itself — the managed read
 * provider (with its RPC failover), the configured position manager,
 * the shared ABI interface and decoder — so a caller swaps one for the
 * other without learning the wiring. The chunk width is left to
 * `scanChunked`'s own default, exactly as `scanNftEvents` leaves it,
 * so both paths read the same `getLogsChunkSize` setting.
 *
 * @param {Iterable<string|number>} tokenIds  Every NFT to fetch.
 * @param {object} o
 * @param {Map<string, number>} o.mintBlocks  tokenId -> mint block; see
 *   `scanFloors`.
 * @param {number} o.sharedFloor     Floor beneath every id's own, such
 *   as the pool's creation block.
 * @param {Iterable<string>} [o.eventNames]  Event types to fetch;
 *   defaults to all three.
 * @returns {Promise<Map<string, object>>}  One entry per id.
 */
function scanChainNftEvents(tokenIds, o) {
  const provider = sendTx.getManagedReadProvider();
  return fetchChainNftEvents({
    tokenIds: [...tokenIds],
    mintBlocks: o.mintBlocks,
    sharedFloor: o.sharedFloor,
    eventNames: o.eventNames,
    provider,
    iface: IFACE,
    address: config.POSITION_MANAGER,
    parseLogs,
  });
}

module.exports = {
  ID_BATCH_SIZE,
  EVENT_NAMES,
  eventNamesOf,
  tokenIdOfLog,
  scanFloors,
  emptyEvents,
  fetchChainNftEvents,
  fetchNewestNftEvents,
  scanChainNftEvents,
  shareRead,
  eventsFor,
  _chunkIds,
  _keepAtOrAbove,
  _byChainOrder,
};
