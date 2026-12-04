"use strict";

/**
 * @file src/bot/lp-position-accounting-ledger-positions.js
 * @module lp-position-accounting-ledger-positions
 * @description
 * A wallet's running positions as the LP Position Accounting Ledgers'
 * build takes them (src/bot/lp-position-accounting-ledger-build.js),
 * from what each position's bot state already holds.
 *
 * The build needs four things of a position, and a finished scan pass
 * has left each on its state:
 *
 * - its key, from its NFT's id (`activePosition.tokenId`);
 * - its pool's two coins (`activePosition`), as EIP-55 addresses, the
 *   form a ledger's entries hold;
 * - its pool's address, which its Lifetime results keep
 *   (`lifetimeHodlAmounts.poolAddress`): the address a removal's coins
 *   come from and a mint's go to;
 * - every NFT it has had, oldest first, each with the block it was
 *   minted in. Its rebalance events name each later NFT's mint
 *   (`rebalanceEvents`, `mintBlocksByTokenId`). The first NFT's mint is
 *   the first entry of its deposit list (`lifetimeHodlAmounts.deposits`),
 *   which the Lifetime scan enters at that mint's block: the earliest
 *   block the list holds.
 *
 * A position whose scan has not left all four yet cannot be described,
 * and the build waits for it: a ledger built without one of the wallet's
 * positions would count that position's coins as nobody's.
 *
 * **A position is described only once its Lifetime scan is complete**
 * (`lifetimeScanComplete`). Its state holds its Lifetime results from the
 * moment LP Ranger starts, restored from its records, while its rebalance
 * events are there only once a scan pass has read them. Described in
 * between, a position that has rebalanced would have the one NFT it has
 * now for its whole history, and every entry of its ledger would name
 * that NFT; and the ledgers, once built to a block, are not built over
 * again. Every scan pass lowers the flag as it starts, and only a pass
 * that read the rebalance history and saved the Lifetime figures raises
 * it (`_recordScanSuccess`, src/bot/bot-recorder-lifetime.js); a
 * rebalance lowers it until the scan that follows has read the new NFT.
 * It is the flag the Sync badge reads, so the wallet's ledgers wait for
 * a position for as long as its badge reads Syncing.
 *
 * The deposits a position's list holds, each priced at its own block,
 * give the build a deposit's dollar value by its transaction
 * (`depositUsdOf`), so no price is asked for twice.
 *
 * Pure: no files, no chain, no logging.
 */

const { getAddress } = require("ethers");
const { compositeKey } = require("../lib/bot-config-v2");
const { isPlainObject } = require("../lib/plain-object");
const { mintBlocksByTokenId } = require("./nft-mint-blocks");
const { _buildChainOrder } = require("./lifetime-hodl");
const { isCountedEntry } = require("./counted-deposits");

/**
 * The block of a position's first mint: the earliest block its deposit
 * list holds, or null while the list holds none.
 *
 * @param {{deposits?: object[]}} lifetime  The position's Lifetime
 *   results.
 * @returns {number|null}
 */
function _firstMintBlock(lifetime) {
  const blocks = (Array.isArray(lifetime.deposits) ? lifetime.deposits : [])
    .map((d) => d?.block)
    .filter((block) => Number.isInteger(block) && block > 0);
  return blocks.length > 0 ? Math.min(...blocks) : null;
}

/**
 * Every NFT a position has had, oldest first, each with the block it was
 * minted in; null when a later NFT's mint block is not known.
 *
 * @param {string} tokenId  Its NFT now.
 * @param {object[]} events  Its rebalance events.
 * @param {number} firstMint  The block of its first mint.
 * @returns {Array<{tokenId: string, fromBlock: number}>|null}
 */
function _nftsOf(tokenId, events, firstMint) {
  const minted = mintBlocksByTokenId(events);
  const nfts = [];
  for (const [i, id] of _buildChainOrder(tokenId, events).entries()) {
    const fromBlock = minted.get(String(id)) ?? (i === 0 ? firstMint : null);
    if (fromBlock === null) return null;
    nfts.push({ tokenId: String(id), fromBlock });
  }
  return nfts;
}

/**
 * A position's key as its bot state names it now.
 *
 * @param {object} state  The position's bot state.
 * @param {{chain: string, wallet: string, positionManager: string}} where
 *   The chain, the wallet and the position manager.
 * @returns {string}
 */
function ledgerKeyOf(state, where) {
  return compositeKey(
    where.chain,
    where.wallet,
    where.positionManager,
    state.activePosition.tokenId,
  );
}

/**
 * One running position as the build takes it, or null while its Lifetime
 * scan is not complete or has not left what the build needs.
 *
 * @param {object} state  The position's bot state.
 * @param {{chain: string, wallet: string, positionManager: string}} where
 *   The chain, the wallet and the position manager.
 * @returns {{key: string, coins: string[], pool: string, nfts: object[],
 *   firstMint: number, state: object}|null}
 */
function ledgerPositionOf(state, where) {
  const ap = state?.activePosition;
  const lifetime = state?.lifetimeHodlAmounts;
  if (state?.lifetimeScanComplete !== true) return null;
  if (!ap?.token0 || !ap?.token1 || !ap?.tokenId) return null;
  if (!isPlainObject(lifetime)) return null;
  const pool = lifetime.poolAddress ?? state.poolAddress;
  if (typeof pool !== "string" || pool === "") return null;
  const firstMint = _firstMintBlock(lifetime);
  if (firstMint === null) return null;
  const nfts = _nftsOf(ap.tokenId, state.rebalanceEvents, firstMint);
  if (nfts === null) return null;
  return {
    key: ledgerKeyOf(state, where),
    coins: [getAddress(ap.token0), getAddress(ap.token1)],
    pool,
    nfts,
    firstMint,
    state,
  };
}

/**
 * A wallet's running positions as the build takes them, and how many of
 * them it must wait for.
 *
 * @param {object[]} states  The running positions' bot states.
 * @param {{chain: string, wallet: string, positionManager: string}} where
 *   The chain, the wallet and the position manager.
 * @returns {{positions: object[], notReady: number}}
 */
function ledgerPositionsOf(states, where) {
  const described = states.map((state) => ledgerPositionOf(state, where));
  const positions = described.filter((p) => p !== null);
  return { positions, notReady: described.length - positions.length };
}

/**
 * The dollar value of each deposit the positions' lists hold priced, by
 * its transaction's hash, lower-cased: what was priced at the deposit's
 * own block by the Lifetime scan or the deposit count.
 *
 * @param {object[]} states  The running positions' bot states.
 * @returns {Map<string, number>}
 */
function depositUsdOf(states) {
  const usd = new Map();
  for (const state of states) {
    const listed = state?.lifetimeHodlAmounts?.deposits;
    const polled = state?._depositOverlay?.entries;
    for (const e of [
      ...(Array.isArray(listed) ? listed : []),
      ...(Array.isArray(polled) ? polled : []),
    ])
      if (isCountedEntry(e) && typeof e.usd === "number" && e.usd > 0)
        usd.set(e.txHash.toLowerCase(), e.usd);
  }
  return usd;
}

module.exports = {
  ledgerKeyOf,
  ledgerPositionOf,
  ledgerPositionsOf,
  depositUsdOf,
};
