---
name: reference-hand-offs-folder
description: "Hand-offs for Claude Code sessions in the user's other projects are kept in ~/tmp/hand-offs/, one Markdown file each"
metadata:
  node_type: memory
  type: reference
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-30T03:29:31.819Z
---

A hand-off the user asks for, for a Claude Code session in another of
their projects, is one Markdown file in `~/tmp/hand-offs/`, outside every
repository. That is where the earlier ones were already.

- `cache-busting-by-file-name.md` (2026-12-29, at the user's word) is the
  general one on the build's stamp in file names: the rationale, the
  research and the how-to, with the user's own rulings quoted. As built
  here: "The build's stamp in file names" in
  CLAUDE-ARCHITECTURE-DASHBOARD.md.

**How to apply:** save a new hand-off there unless the user names another
place, and tell them its full path. The user's rulings that shaped the one
above are in [[cache-bust-in-the-filename]] and
[[what-a-watch-builds]].
