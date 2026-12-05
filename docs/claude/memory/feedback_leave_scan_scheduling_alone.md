---
name: leave-scan-scheduling-alone
description: "Never optimize the bot loop's scheduling where a running scan pass cancels the position's next scheduled check"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-05T18:32:08.857Z
---

Don't try to optimize the bot loop's scheduling where a scan pass, as it
starts, cancels the position's next scheduled check and runs one check
of its own when it ends (`_scanPass`, src/bot/bot-loop.js). Its cost, a
position getting no move decision while a pass runs, is accepted.

**Why:** the user, 2026-12-05: "I definitely do not want you to try to
optimize the current set-up where a current pass cancels the next
scheduled check, because that could lead to a whole lot of painful
bugs."

**How to apply:** when passes run long or often, fix what makes them
run (a request that should not be made, a pass that cannot help), never
the schedule around them. Don't propose interleaving checks with a
running pass. Related: [[reliability-before-responsiveness]].
