---
name: feedback_no_cross_position_coupling
description: "What is recorded for one position never depends on another position's scan, start or rebalance; a fact a transaction states on the chain is read from the chain, never from the bot's memory of a position"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-04T17:44:29.617Z
---

What LP Ranger records for one position must not depend on the timing or
the state of another position: its scan, its start, its rebalance. A
fact the blockchain states about a transaction, such as which NFT a mint
made, is read from that transaction's own record on the chain, or from
the position's own saved file. It is never taken from the bot's
in-memory picture of a position, which is only as fresh as that
position's last scan.

**Why:** the thirty-third audit (2026-12-04) found that the step that
builds a wallet's LP Position Accounting Ledgers labelled each
position's mint with the NFT id LP Ranger's memory held for that
position. A scan of position Q that ended during position A's rebalance
wrote A's old NFT on A's new mint. I proposed a guard: the ledgers wait
while a rebalance is under way. The user: "why would one position's
designation depend on another position's rebalance ending? It sounds
like you hard-f'd the code, crossing wires like a drunken electrician;
that is not just a bug but some kind of giant mess you created", and
asked for a reviewed plan to redo that batch of code. Three more bugs of
that audit had the same root: a position not started yet, a position not
running, a saved rebalance with no block number.

**How to apply** (the reading below is mine):

- A step that works on several positions at once takes each position's
  facts from the chain or from that position's own file. Before writing
  it, list every fact it needs and where each comes from; any that comes
  from another position's in-memory state is a crossed wire.
- If a design is right only when it "waits until position X has
  finished Y", step one is wrong: fix where the fact comes from. Do not
  add the wait ([[feedback_dont_invent_a_requirement]],
  [[feedback_basic_fix_first]]).
- Several bugs with one root are reported as one root with its
  symptoms, and fixed once. Proposing a separate guard for each is how
  the user came to rule on three patches the root fix made needless
  ([[feedback_dont_chase_downstream_symptoms]]).
- Related: [[feedback_engineering_invariants]],
  [[feedback_no_extra_state]], [[feedback_audit_same_as_previous]].
