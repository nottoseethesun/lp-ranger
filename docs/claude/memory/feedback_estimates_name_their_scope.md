---
name: feedback-estimates-name-their-scope
description: "A time estimate or saving says which work it covers (which chain reads, which computation) and names the slow work it leaves out"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-06T17:45:14.936Z
---

When giving the user a time estimate or a saving, say exactly which work it
covers: which series of rpc reads (and how many requests at what pace), which
computation, and name the slow work it does not touch.

**Why:** on 2026-12-06 a plan's table said the ledgers' first build would
take "~3 min" after the change, under the label "First build, or after
clearing the scan cache". The user checked: "you must mean by 'build', not
the actual time-consuming query series applied to the Archival RPC: That
takes hours, agreed? I am just checking to make sure your wires are not
crossed on that." The figure was the query series itself (requests cut from
35,238 to about 738, each waiting its 222 ms turn), but the label implied the
whole first start, whose pool-history reads still take hours and were not in
the plan.

**How to apply:** label each figure by its work ("the ledgers' first read",
not "the first build"); give the arithmetic behind it (requests × pace,
blocks ÷ stretch); say what dominates the cost today (count of requests, not
slow requests, when the log shows the queue's pace); and add a line for the
slow work the change leaves alone, with its own measured time. Related:
[[feedback_general_to_specific]], [[feedback_verify_before_claiming]].
