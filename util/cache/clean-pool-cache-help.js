/**
 * @file util/cache/clean-pool-cache-help.js
 * @description
 * --help text for `clean-pool-cache.js`. Extracted to a sibling module
 * so the main CLI script stays under the 500-LOC cap as new cache
 * surfaces are documented. No behavior here — pure data. The names of
 * the LP Position Accounting Ledgers' folder and files come from the
 * one module that spells them
 * (src/lib/lp-position-accounting-ledger-names.js).
 */

"use strict";

const {
  LEDGERS_FOLDER,
  LEDGER_FILE_PREFIX,
  WAITING_FILE_PREFIX,
} = require("../../src/lib/lp-position-accounting-ledger-names");

const HELP_TEXT = `
clean-pool-cache.js — wipe every cached entry for one pool

USAGE
  node util/cache/clean-pool-cache.js <poolAddress> \\
       --chain <name> --nft-factory <addr> [options]

ARGUMENTS
  <poolAddress>
        0x-prefixed 20-byte hex address of the V3 pool to clean.
        Required.

REQUIRED OPTIONS
  --chain <name>
        Blockchain identifier.  Accepts either the abbreviated key
        (e.g. "pulsechain", "pulsechain-testnet") or the full
        human-readable display name (e.g. "PulseChain", "PulseChain
        Testnet v4").  Match is case-insensitive.  The set of valid
        values is whatever lives in app-config/
        app-defaults-for-user-configurable/chains.json on this checkout.

        How to find it: open the in-app "Pool Details" dialog
        (gear-icon area on the dashboard).  The blockchain name is
        printed as the subtitle directly beneath the "Pool Details"
        title at the top of the dialog.

  --nft-factory <addr>
        0x-prefixed 20-byte hex address of the NonfungiblePositionManager
        (the NFT-issuing contract for this pool's protocol — for 9mm
        Pro V3 on PulseChain that is
        0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2).

        How to find it: open the same "Pool Details" dialog.  The
        "NFT Contract" row in the details list shows this address.
        Click the copy icon next to it to copy.

OPTIONS
  --preserve-pool-history
        Skip the event-cache, P&L-epochs, liquidity-pair-details,
        lp-position-cache, and LP Position Accounting Ledger
        surfaces.  Only the small lookup caches
        (pool-creation-blocks, gecko-pool) are cleared.  Use this when
        you want to verify a cold pool-creation-block lookup WITHOUT
        triggering a full event re-scan or losing accumulated P&L
        history for the pool.  --chain and --nft-factory are still
        REQUIRED in this mode for consistency, even though they are
        not used by the lookup-only surfaces.

  -h, --help
        Print this message and exit.

DEFAULT BEHAVIOUR (no options)
  Cleans EVERY pool-scoped cache surface for the given pool, each a file
  in the scan-cache folder, app-data/scan-cache/:

    1. pool-creation-blocks-cache.json
         Removes this chain's entry for the pool: the key that begins
         with the chain and ends with the pool address, in either
         letter case. Another chain's entry for the same address is
         kept.

    2. gecko-pool-cache.json
         Removes this chain's entry for the pool, matched the same way.

    3. event-cache-*.json   (one file per wallet that has positions
                             in this pool)
         Resolves (token0, token1, fee) by calling pool.token0/1/fee()
         on the address, then deletes every event-cache file whose
         filename matches both prefix
         event-cache-{chain:5}-{nftFactory:6hex}- AND suffix
         -{token0:8hex}-{token1:8hex}-{fee}.json (wallet wildcarded).

    4. pnl-epochs-cache.json
         Removes every internal key of the form
         {chain}.{nftFactory}.{wallet}.{token0}.{token1}.{fee} that
         matches the supplied chain + nft-factory + token0 + token1 +
         fee (wallet wildcarded), so accumulated P&L history for this
         pool configuration is dropped.

    5. liquidity-pair-details-cache.json
         Removes every top-level key whose prefix
         {chain:5}-{nftFactory:6hex}- AND suffix
         -{token0:8hex}-{token1:8hex}-{fee} match this pool's scope
         (wallet wildcarded). Drops the cached "Initial Wallet Residual
         (Pool)" snapshot so the next scan re-resolves wallet balances
         + historical prices at the first-mint block.

    6. lp-position-cache-*.json   (one file per wallet that has
                                    any positions on this chain +
                                    nft-factory)
         Surgically removes every entry from the cached positions[]
         array whose (token0, token1, fee) matches this pool's scope.
         Other pools' entries in the same file are preserved, and the
         file's lastBlock cursor is left untouched so the freshness
         check for the remaining pools stays valid. If a file's
         positions[] becomes empty after filtering, the whole file is
         deleted.

    7. ${LEDGERS_FOLDER}/
       ${LEDGER_FILE_PREFIX}*.json   (one file per position)
         Deletes the LP Position Accounting Ledger of every position
         in this pool. A ledger's file names its position, not its
         pool, so the pool is told from what the ledger holds: a
         ledger of this chain + nft-factory is deleted when it holds
         an entry and every entry it holds is in token0 or token1
         (wallet wildcarded). That takes the ledger of a position in
         a pool of the same two coins at another fee with it. LP
         Ranger builds all of a wallet's ledgers again from the
         blockchain at the next scan that finds a running position
         without one. The wallet's file of deposits that wait
         (${WAITING_FILE_PREFIX}*.json) is left
         alone, since that rebuild writes it again.

  Match dimensions enforced TOGETHER across surfaces 3-6: blockchain,
  nft-factory, token0, token1, fee. Surface 7 matches blockchain,
  nft-factory, token0 and token1. Wallet is the only dimension
  wildcarded on purpose in surfaces 3-6 — every wallet's entry for
  the same pool configuration is wiped — and surface 7 wildcards the
  fee too.

  Caches that are NOT touched (intentional — not pool-scoped):
    - historical-price-cache.json   keyed by chain + token + block or day
    - nft-mint-date-cache.json      keyed by chain + nft-factory + tokenId
    - block-time-cache.json         keyed by chain + block
    - token-symbol-cache.json       keyed by chain + token

REQUIREMENTS
  Default mode reads token0/token1/fee from the pool via RPC.  Tries
  each configured endpoint in turn (chains.json rpc.urls, overridable
  with RPC_URL / RPC_URL_FALLBACK / RPC_URL_FALLBACK_2 in .env).  If
  every endpoint is unreachable, default mode aborts with a
  non-zero exit and surfaces 3-7 are NOT touched.  Use
  --preserve-pool-history to clean only the lookup caches without
  needing RPC.

EXAMPLES
  Full wipe (default), abbreviated chain name:
    node util/cache/clean-pool-cache.js \\
         0xE8FdBb02cdfbDb43807E33190Ebcea809316f2B9 \\
         --chain pulsechain \\
         --nft-factory 0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2

  Full wipe, full chain display name:
    node util/cache/clean-pool-cache.js \\
         0xE8FdBb02cdfbDb43807E33190Ebcea809316f2B9 \\
         --chain "PulseChain" \\
         --nft-factory 0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2

  Lookup-caches only (preserves event cache + P&L epochs + lp-position cache
  + the ledgers):
    node util/cache/clean-pool-cache.js \\
         0xE8FdBb02cdfbDb43807E33190Ebcea809316f2B9 \\
         --chain pulsechain \\
         --nft-factory 0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2 \\
         --preserve-pool-history

  Print this help:
    node util/cache/clean-pool-cache.js --help

EXIT CODES
  0 — completed (even if zero entries matched)
  1 — invalid args, unparseable cache file, unknown blockchain, or
      RPC failure in default mode
`;

module.exports = { HELP_TEXT };
