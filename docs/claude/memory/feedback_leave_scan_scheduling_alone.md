---
name: leave-scan-scheduling-alone
description: "Never optimize the bot loop's scheduling where a running scan pass cancels the position's next scheduled check"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-05T23:30:06.111Z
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

## Nor the retries on an rpc endpoint's certificate error

An rpc endpoint that briefly serves an expired certificate fails the
reads it gets; LP Ranger counts that as the request's fault, the scan
ends, and the next check or the 30-minute retry does the work. Leave it
so: no failover or immediate retry for certificate errors.

**Why:** the user, 2026-12-05, after `rpc.pulsechain.com` twice served
"certificate has expired" for about 15 seconds and I proposed counting
it as the endpoint's fault: "Regarding the expired-cert, no we don't
want to optimize that." They had first confirmed that LP Ranger "just
keeps on retrying".
