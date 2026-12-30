---
name: project-fusionscan-rpc-check
description: "FusionScan (scan.pulsefusion.io) checked 2026-12-30 as an rpc endpoint: archival and correct, but it cannot go in `rpc.urls`, since its json-rpc path refuses to send and refuses reads LP Ranger makes; the note and its scripts are outside the checkout"
metadata:
  node_type: memory
  type: project
  originSessionId: 30f378f8-434c-4a59-9c7f-2cf1324265a8
  modified: 2026-12-30T08:55:22.054Z
---

The user asked on 2026-12-30 whether FusionScan, the PulseChain explorer
at `https://scan.pulsefusion.io`, is archival and could be a secondary
behind the official rpc. It was checked that day, answer by answer,
against `https://rpc.pulsechain.com`. The user took the result ("Great,
thanks") and decided nothing further.

**The result.** Its data is archival, and every answer it gave matched
the official rpc's. It cannot go into `chains.json` → `rpc.urls`:

- Only `/api/eth-rpc` is json-rpc. `/api/v2/…` and
  `/api?module=…&action=…` are the explorer's own dialects.
- `/api/eth-rpc` refuses `eth_sendRawTransaction`. It answers gas
  estimates, so the failover would choose it for a send
  (`_estimateWithFailover`, src/bot/send-transaction.js), and every send
  would be refused.
- It takes at most 16 values in a topic list, where LP Ranger sends up to
  100 (`ID_BATCH_SIZE`). It refuses a log answer above 492 KiB, the
  wrapped coin's logs for a wallet over 500 blocks or more, and a request
  body above about 64 KiB.
- Without a key it allows 5 requests a second. LP Ranger sends about 4.5.

**The full write-up**, with each limit's error message and what was not
checked:
`/home/christophermbalz/code/lp-ranger-project/notes/fusionscan-as-a-secondary-rpc.md`
([[reference-project-notes-folder]]). The scripts beside it compare a
json-rpc endpoint with the official one. To check another endpoint,
change the url in their `lib.js`.

**Why:** an endpoint in the list serves sends as well as reads, and the
scans ask for wide windows and long topic lists. An explorer's rpc path
that reads well can still fail as a secondary.

**How to apply:**

- Asked about FusionScan again, read the note first. Check again only if
  something changed. Its keyed plans were listed and not on sale, and
  whether a key lifts the send refusal is unknown.
- Asked about another endpoint, run the scripts against it. It has to
  send by json-rpc, serve state at old blocks, and serve LP Ranger's log
  reads as the code sends them on that day.
- The user recalled that LP Ranger needs trace calls ("Iirc `lp-ranger`
  needs trace rpc calls too"). It made none on 2026-12-30: no `trace_*`
  or `debug_*` call in `src/`, `util/` or `scripts/`. Search again before
  saying so.
