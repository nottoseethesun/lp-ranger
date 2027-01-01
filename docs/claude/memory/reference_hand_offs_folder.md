---
name: reference-hand-offs-folder
description: "Hand-offs for Claude Code sessions, in the user's other projects or in this one, are kept in ~/tmp/hand-offs/, one Markdown file each"
metadata:
  node_type: memory
  type: reference
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2027-01-01T03:45:43.527Z
---

A hand-off the user asks for, for a Claude Code session in another of
their projects or for the next one in this project, is one Markdown file
in `~/tmp/hand-offs/`, outside every repository. That is where the
earlier ones were already. Files it needs go in a folder beside it, named
after it, since `/tmp` is emptied at each boot.

- `lp-ranger-after-pr-260.md` (2026-12-31, at the user's word, as they
  changed models: "Give me a hand-off for the next model.") is for this
  project, with nothing in flight: where `main` stands after pull request
  #260, the two open bugs for the next branch, and no release on that
  merge. Its files are in `lp-ranger-after-pr-260-files/`: the scripts
  that look at the built dashboard's layout at many window widths.

- `pool-liquidity-chart.md` (2026-12-30, at the user's word, as they
  changed models) is for this project: the pool liquidity chart, partway
  through. Its files are in `pool-liquidity-chart-files/`.

- `cache-busting-by-file-name.md` (2026-12-29, at the user's word) is the
  general one on the build's stamp in file names: the rationale, the
  research and the how-to, with the user's own rulings quoted. As built
  here: "The build's stamp in file names" in
  CLAUDE-ARCHITECTURE-DASHBOARD.md.

**How to apply:** save a new hand-off there unless the user names another
place, and tell them its full path. The user's rulings that shaped the one
above are in [[cache-bust-in-the-filename]] and
[[what-a-watch-builds]].
