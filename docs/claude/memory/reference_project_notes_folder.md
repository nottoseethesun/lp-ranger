---
name: reference-project-notes-folder
description: "Notes the user asks to keep outside the git checkout are in `../notes/` beside `lp-ranger/`, one Markdown file each, with a folder of its files beside it"
metadata:
  node_type: memory
  type: reference
  originSessionId: 30f378f8-434c-4a59-9c7f-2cf1324265a8
  modified: 2026-12-30T08:55:13.832Z
---

A note the user asks for that is to stay out of the repository is one
Markdown file in `/home/christophermbalz/code/lp-ranger-project/notes/`,
the project folder beside the `lp-ranger/` checkout. Files it needs go in
a folder beside it, named after it and ending `-files`.

The user, 2026-12-30: "please save a Markdown summary to the project
notes somewhere outside of the git checkout." No such folder existed, so
I made this one, told them, and named `~/tmp/hand-offs/` as the other
place it could go. They answered "Great" and named no other place.
Choosing this folder was mine.

- `fusionscan-as-a-secondary-rpc.md` (2026-12-30): the check of
  FusionScan as an rpc endpoint, [[project-fusionscan-rpc-check]]. Its
  scripts and the plans answer fetched that day are in
  `fusionscan-as-a-secondary-rpc-files/`.

**How to apply:** save the next such note there unless the user names
another place, and tell them its full path. A hand-off for a Claude Code
session is a different thing and goes in `~/tmp/hand-offs/`
([[reference-hand-offs-folder]]). Before reporting a note, check it with
the project's Markdown settings:
`node_modules/.bin/markdownlint-cli2 --config .markdownlint-cli2.jsonc <file>`.
