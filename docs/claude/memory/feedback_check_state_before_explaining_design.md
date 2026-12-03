---
name: feedback_check_state_before_explaining_design
description: "Before explaining a code oddity as deliberate design, check PROJECT-STATE.md for an entry that already calls it a known duplication or deferred item. Answering from the code alone produces a defense of something already on the list."
metadata:
  node_type: memory
  type: feedback
  originSessionId: 5204a00a-4efb-4764-869d-4cdadbf354e2
  modified: 2026-12-03T19:52:22.147Z
---

When the answer to "why does the code do X" is about to be
"deliberately", open [PROJECT-STATE.md](PROJECT-STATE.md) first. An
entry there may already call X a known duplication or a deferred
cleanup, which turns a defense into the accurate answer: yes, and it is
on the list.

**Why.** On 2026-10-01 the user asked why a `[pool-state]` failure
against one rpc endpoint had no success line after it. I read the code
and answered correctly on the facts — success logs nothing, and the walk
had stepped to another endpoint — then framed that private endpoint walk
as clean design, since it builds its own providers so process-wide
selection is not disturbed. The user pushed back: *"Doesn't make sense,
because we have one failoverToNextRPC."*

They were right. The app has one `failoverToNextRPC` and two private
walks that bypass it, and
[[project_consolidate_rpc_retry]] had named those exact two
orchestrators as a known duplication since June. **The answer was in
memory the whole time.** I had split the index minutes earlier and
written the instruction to open the state half before touching an area
it covers — then did not open it myself.

**How to apply.**

- A question of the form "how come the code does X" is a prompt to check
  the recorded items, not only the source. The source says what happens;
  the entry says whether anyone already decided it was wrong.
- "Deliberate" and "known duplication" are not alternatives. Both were
  true here: the walk is intentional *and* it is slated for
  consolidation. Say both.
- Do not grade the design in the answer. State what the code does, then
  what is recorded about it, and let the user draw the conclusion. The
  defense is what drew the pushback, not the facts.

## Name the property that is missing, not the mechanism

The second pushback followed from my wording: having said the walk does
not call `failoverToNextRPC`, the user read *"So you are telling me we
have no failover for `getPoolState`?"*

Fair reading of what I wrote, and wrong about the code. That walk **is**
failover for its own read — it tries every endpoint in order and gives up
only when all are spent. What it does not do is change the selection
every other concurrent read uses, which is the part that logs.

So when describing a mechanism a path skips, name the property it lacks
rather than the function it omits. Resilience and selection are separate
claims, and "does not call the failover function" collapses them
([[feedback_distinct_terms_for_distinct_things]]).

## The same check before calling something a bug (2026-12-03)

Before telling the user that something found in the code or in their
data is an open bug, search what is already recorded about it: the
roadmap pages (`docs/roadmap/`), docs/engineering.md, this folder's
notes and the README's rows. A filed nice-to-have is not a bug, and its
note may say not to implement it.

**Why.** Reviewing a real rebalance on 2026-12-03, I saw that the
install's event cache had no record of it, found the cause in the event
scanner, and reported it to the user as "Open, found in the real case",
with a fix offered. They answered: "Please go ahead and fix any bugs
that are definitely bugs and that have a clear best fix." I wrote the
fix, its tests and its proofs. Only when I went to update the docs did I
find the paragraph in docs/engineering.md that describes this exact gap,
its roadmap page "Record Rebalances Made Outside LP Ranger Without a
Reload" (status: "Nice-to-have — not a bug"), with the same fix written
down, and its memory note (removed since, when the user had it built):
"Do not implement until user explicitly picks it up." The scanner's own comment and its
log line had named the gap too. One grep of the docs for the log line
would have shown all of it before I said "bug".

**The same day, the other way round: work the user asked for had a
page too.** They asked for the Activity Log figures of a rebalance made
from an emptied position, and I planned it from the code and their
message. The work was their filed nice-to-have "Calculate the Activity
Log's Loss/Gain When a Prior Rebalance Failed". Its page said their road
was Manage, and under "To settle first": "a move of another managed
position whose pool holds one of the same coins. The figure has to leave
those out." The audit then found two bugs in my work, one on each of
those two lines. So: before planning work the user asks for, grep
`docs/roadmap/` for it. A page there holds what they already decided.

**How to apply.**

- Grep first, with the words the code itself uses: a log line, a
  function name, a comment's phrase.
- When it is filed, say so: "this is your filed nice-to-have X", with
  what the case adds, and do not offer it as a bug.
- A go-ahead the user gave on my wrong label is not their word on the
  filed item. Tell them the label was wrong, take the work out of the
  tree, keep it where it can be put back, and wait for their explicit
  word ([[feedback_nice_to_haves_not_bugs]],
  [[feedback_wait_for_signoff]]).

Related: [[feedback_verify_before_claiming]],
[[feedback_dont_invent_a_requirement]].
