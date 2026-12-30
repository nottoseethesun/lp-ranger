---
name: check-the-log-first
description: LP Ranger seems broken? Read logs/lp-ranger.log first. A clean start there and a quick /health answer put the fault in the browser
metadata:
  node_type: memory
  type: feedback
  originSessionId: 354174db-8400-4725-8c2a-8f8d749ca897
  modified: 2026-12-18T04:18:50.375Z
---

When LP Ranger seems broken, read its log first: `logs/lp-ranger.log`.
Each start opens with a `[log-file] Opened at` line, so
`grep -n "Opened at" logs/lp-ranger.log | tail` finds the latest. The
log's times are UTC.

**Why:** 2026-12-17, after a hard shutdown of the machine, the dashboard
spun forever in Brave. I began with ports and processes, and the user
broke in: "Check the log". It showed a clean start, ending in "Wallet
locked — unlock via dashboard to start bot." Later they confirmed the
bot's return the same way: "Check the log now; should be okay".

**How to apply:** If the log shows a clean start and
`curl -m 5 http://127.0.0.1:5555/health` answers at once, the fault is
the browser's. To confirm it, run `ss -tan | grep :5555` while the page
spins. A browser waiting on LP Ranger holds a connection to the port;
none means the request never left the browser. Look for that
connection, not the browser's name: `ss -p` named no Brave socket at
all that day. The user's Brave is a Flatpak (`com.brave.Browser`)
started at login in background mode (`--no-startup-window`), so closing
its windows does not stop it; quit it from its menu (☰ → Exit).
Librefox, their other browser, loaded the page that day. Related:
[[feedback_instrument_before_inferring]], [[feedback-user-launches-app]].
