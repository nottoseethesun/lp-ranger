# Read the Wallet's NFT Transfers and Each Mint Only Once

> **Status:** Nice-to-have / a clean-up for another branch — not a bug.
> Every figure is correct today. Funds are never at risk.

## Plain language

LP Ranger reads two kinds of fact from the blockchain more than once.

- **The wallet's NFT moves, once for each pool.** Each managed position
  has its pool's history read, to find its rebalances. That read asks
  for every NFT that came into or left the wallet, whatever its pool.
  It then asks which pool each NFT is in, and keeps its own. A wallet
  with positions in two pools has the same NFT moves read twice, and
  each NFT's pool asked twice.
- **A position's mint, again for its HODL baseline.** When a position's
  loop starts with no HODL baseline saved, LP Ranger searches the
  pool's history for the mint of the position's NFT. It then reads the
  mint's receipt, for the coins put in and the gas. The pool's history
  read finds the same mint, and the Lifetime scan reads the coins it
  put in.

Nothing is wrong with the answers. The cost is time, and requests spent
from the rpc endpoints' allowance. Both reads wait in the same paced
queue as every other read.

## Detail

| Read | Where | What it repeats |
| --- | --- | --- |
| The NFT transfers into and out of the wallet | `queryChunk`, `src/bot/event-scanner.js`, once per pool's scan | The same logs, for each other managed pool |
| Each NFT's pool, by `positions()` | `_lookupTokenPools`, from `_filterByPool`, same file | The same question, in each other pool's scan |
| The current NFT's mint: the position manager's `Transfer` from the zero address | `_findMintEvent`, `src/bot/hodl-baseline.js`, from `initHodlBaseline` at the loop's start (`src/bot/bot-loop.js`) | The mint the pool's history records: a rebalance's `newTokenId`, `txHash` and `blockNumber`, or the first mint's fields |
| The mint's receipt, for the coins and the gas | `_readMintedAmounts`, same file | The coins the Lifetime scan reads from the NFT's first `IncreaseLiquidity` |

Each pool's history read keeps its own cache, keyed by the wallet, the
position manager and the pool (`_buildCacheKey`). It reads only the
blocks after its cache's last block. So the repeat is per block and per
pool, not of the whole history each time.

The baseline's read runs again when the saved baseline lacks its mint's
time or its dollar value, and after Reload Current Position, which
clears it (`src/bot/reload-position.js`). An unmanaged position's
details make the same read (`getPositionBaseline`, same file).

## What a fix would do

Read each fact once, inside the scan that already reads it, and take it
from the record that scan writes:

- one read of the wallet's NFT transfers for all its pools, with each
  NFT's pool asked once, and each pool's history taken from it;
- the baseline's mint from the pool's history record, and its coins
  from what the Lifetime scan read.

## To settle first

- Whether the mint's gas, which the baseline takes from the receipt, is
  read anywhere else.
- How one record of the wallet's NFT transfers changes the way each
  pool's cache is kept, and what Reload Current Position clears.
