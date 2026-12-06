---
name: feedback_reads_belong_to_the_scan
description: "Before planning any read of the blockchain, list what LP Ranger's scans already read and record; a feature's chain reading goes into the existing scan (for the ledgers, the Lifetime scan), each fact read once; no extra record or machinery to show figures before everything is loaded"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-04T20:44:33.714Z
---

LP Ranger's scans read the blockchain when a managed position loads, and
record what they find in json files: the pool's event cache (every
rebalance's NFTs and mint transaction), the epoch cache (pool address,
first mint, deposits with prices, each NFT's period), the position
records (compounds). A new feature takes its facts from those records.
What it must read from the chain, it reads inside the scan that already
reads the chain, and no fact is read twice.

**Why:** 2026-12-04, planning the fix of the LP Position Accounting
Ledgers' build, my drafts kept adding reads: receipts per removal and
mint, the position manager's NFT transfers, `positions()` and `getPool`
per position each build. The user, in turn: "LP Ranger already keeps a
cache of the scan results for all coin movements; why are you talking
about adding a whole scan?"; "It's not clear that you are not
duplicating blockchain-scan work already done by LP Ranger: Remember,
to load a managed position, LP Ranger scans the blockchain and records
every fact for the position in a json file"; "it looks like we need to
consolidate the new read operations that are required ... into the
basic blockchain scan that LP Ranger already does"; "Confirm that there
is no duplication in reading the actual blockchain"; "I think that the
Lifetime Scan should take care of any blockchain reading that is
required for this feature." The inventory showed the build re-read what
the Lifetime scan and the deposit count read and dropped (they keep only
the deposits among the wallet's transfers), and two more readers of the
same facts. I also proposed a separate file of coin moves so the deposit
count would never wait on the ledgers; the user: "I don't understand
what would be gained by 'b' because everything needs to be read and
loaded before any figures can be displayed."

**How to apply** (the reading of these is mine):

- Before a plan names a chain read, make the table: each fact the
  feature needs, the record that holds it today, and the one reader that
  reads it. A read for a fact a record holds is a duplicate.
- Grep every reader of the same logs (`getLogs`, receipts, senders,
  balances) before claiming a read is the only one; a receipt carries
  the transaction's transfers too.
- The reading goes into the scan that already reads those logs, not into
  a step of its own; a feature's own step reads nothing.
- Do not add a record, a file or a fallback whose only gain is showing
  something before loading completes: nothing displays until everything
  is loaded.
- Duplicates found outside the task are reported and filed as a
  nice-to-have, not folded in ([[feedback_filing_a_nice_to_have]]).
- Related: [[feedback_no_duplication]], [[feedback_minimize_caching]],
  [[feedback_no_cross_position_coupling]], [[feedback_think_ahead]].
