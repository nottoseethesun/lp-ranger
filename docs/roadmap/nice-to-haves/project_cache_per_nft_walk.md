# Batch And Cache The Per-NFT History Walk

> **Status:** Nice-to-have, not a bug: every figure the walk produces is
> correct. This is about how long producing them takes each time the
> whole chain is read again.

## Plain language

When LP Ranger starts, it reads a position's whole history back from
the blockchain. A position that has rebalanced many times is not one
NFT but a chain of them — each rebalance mints a new one — and the app
reads every NFT in that chain to work out deposits, compounds, fees and
lifetime profit.

It reads the whole chain in one batched pass (`scanChainNftEvents`,
`src/bot/nft-events-batch.js`). It keeps no copy of what it read, so the
pass is repeated in full whenever the whole chain is read again: after
every rebalance (`_needsFullRescan`, src/bot/bot-recorder.js), at
Re-scan Prices and Reload Current Position, and at a start that finds
figures missing. A start with every figure saved skips it
(`lifetimeFiguresSaved`, src/bot/bot-recorder-lifetime.js), and a
complete epoch cache is restored without reading the chain
(src/bot/epoch-reconstructor.js).

## The cost, on a 133-NFT chain

133 NFTs over a span of 1,529,062 blocks, or 170 chunks at the
9,000-block chunk size.

| | Queries | At 222 ms pacing |
| --- | --- | --- |
| One batched pass, in one group of ids | 510 | ~1.9 min |
| Batched + cached, next run (1 day of new blocks) | 30 | ~7 s |

The batch splits the ids into groups of up to 100, in case an endpoint
caps a topic array, so a 133-NFT chain takes two groups: about 1,000
queries, a few minutes.

## How the batch works

`tokenId` is the first indexed parameter on `IncreaseLiquidity`,
`Collect` and `DecreaseLiquidity`, and a JSON-RPC topic slot accepts an
**array** of values, matched as OR. So the whole chain goes in one
filter:

```js
topics: [topicHash, ids.map(tidHex)]
```

That makes one pass over the union range: three event types × 170
chunks = 510 queries. Both shipped endpoints accept a 132-value topic
array over a 9,000-block window. `scanNftEvents`
(`src/bot/compounder.js`), which serves single-NFT reads, filters one
NFT per query.

## The cache, with a high-water mark

Store per-NFT aggregates in `nft-walk-cache.json` alongside a single
`lastScannedBlock`. On start, scan `lastScannedBlock + 1 → head` with
the batched filter and add the deltas.

The obstacle a naive cache hits is that an NFT's history is only
settled while nothing adds liquidity to it, and LP Ranger cannot
guarantee that: the NFT stays in the wallet after being drained, and
its owner can add liquidity to it on 9mm at any time, outside the app.
A write-once cache would serve a stale history for any NFT that came
back to life.

A high-water mark dissolves that problem instead of legislating around
it. A re-funded old NFT emits `IncreaseLiquidity` **in the new range**,
so the next incremental scan sees it and updates that NFT's aggregate.
Nothing has to be forbidden for the cache to stay correct.

What is genuinely fiddly, and what makes this non-trivial:

- Aggregates must be additive, and the compound classifier is
  order-dependent per NFT ("first `IncreaseLiquidity` is the mint
  deposit, later ones are compound candidates"). The cache therefore
  has to record whether an NFT's first `IncreaseLiquidity` has already
  been seen, not just the running totals.
- It needs the same `firstGapFrom` discipline as the pool cache, so a
  partial scan is never mistaken for a complete one.

## Considered and rejected: restrict re-opening instead

If only the *youngest* closed NFT could be re-opened, every older NFT
would be settled and a write-once cache would be correct and trivial.

Rejected on two counts. First, it buys nothing the high-water mark does
not already give, and costs a restriction. Second, and more
importantly, it is not enforceable: LP Ranger can decline to re-open an
old NFT itself, but it cannot stop the owner funding one on 9mm
directly — the same limit that applies to the one-position-per-pool
rule. The failure modes differ, though. A second position in a pool
makes P&L *unattributable*, which is inherently unknowable and can be
stated plainly to the operator. A stale NFT cache makes P&L *silently
wrong*, and the app would go on trusting it. Cheap correctness is worth
more here than a simpler cache file.

## Relation to the other scan nice-to-haves

[Consolidate fee scans](project_consolidate_fee_scans.md) and
[merge per-topic log queries](project_merge_per_topic_log_queries.md)
each make an individual walk cheaper. The batch removes most of the
walks; the cache would remove most of what remains on a restart.
Merging per-topic queries composes directly with the batch — same call,
three topics instead of one — and would take the 510 down further.
