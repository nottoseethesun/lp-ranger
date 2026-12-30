---
name: feedback_no_separate_checkout
description: "Never change the workflow on my own: every change in the user's own checkout, the CI protocol as written; never a git worktree or another copy of the repo unless the user asks"
metadata:
  node_type: memory
  type: feedback
  originSessionId: b6a0b30e-9cd6-4560-a6cd-597053c26378
  modified: 2026-12-30T22:04:51.627Z
---

Never change how the work is done without the user's word. Make every
change in the user's checkout (`lp-ranger/`), on a branch there when one
is needed, and run the CI protocol's steps as docs/claude/CLAUDE-CI.md
writes them. Never make a git worktree or a second copy of the repo
unless the user asks for one.

**Why:** 2026-10-24, I built the folder split for the server and the bot
in a worktree (`../lp-ranger-folders`), so the main copy, which the
user's server ran from during their test of 0.9.11, stayed as it was;
on 2026-10-25 I also ran the CI's local merge check there, on a detached
copy of `origin/main`, instead of on `main` in the user's checkout. The
user, 2026-10-25: "I never asked you to go to a separate checkout; don't
do that and don't do git-worktree unless I tell you, because then I
can't see your work easily." When I began moving the work back: "Just
finish the work here." After the merge: "never make changes to the
workflow like you did with the worktree and entire extra checkout.
Delete that extra checkout now." (It was already removed.)

**How to apply:** When a change would touch files the user's running
server uses, say so and let the user stop the server or decide; don't
route around them with another checkout, another place or another
order of steps. A new tool, step or place to work is the user's to
choose. To read another revision, use `git show <rev>:<path>` or
`git diff <rev>`, never `git stash` ([[feedback_never_stash_to_compare]]).

## A clone the user asked for is theirs to test in (2026-12-03)

On 2026-12-02 the user had me make a fresh clone of the branch in
`/home/christophermbalz/code/lp-ranger-project/extra-checkouts/lp-ranger`
and set it up (pull, `npm install`, build, its own `PORT` in `.env`), for
their own test of the first set-up from scratch. When the test was done,
their word for the c.i. was: "Working, as always, only from
`/home/christophermbalz/code/lp-ranger-project/lp-ranger/`, run c.i. and
merge to `main`."

**How to apply:** the gate, every commit, the push and each step of the
c.i. run from the main copy, also while a clone exists. In the clone I
do what the user names and no more; while its server is up, nothing
there but reading. My reading, not their words: their earlier "have you
work from there to make any changes" covered fixes they would ask for
during that test, and none came up.

## A copy to fix in while the user tests (2026-12-30)

The user, trying the app: "Can you fix the open issues on an lxd instance
or something while I test? Because it takes a long time to iterate here
as LP Ranger has to sync up with the blockchain." I made a copy of the
branch's tree under the scratch folder and ran it in an lxd container
with no network device, on a port of its own from the JSON settings.

**What went wrong:** the fixes sat in the copy, finished, while my status
lines said "in the copy". The user wrote "I'll try it out", reloaded
their tab, saw the old header and asked: "Did you put the changes on my
local?"

**How to apply:**

- The copy is a place to work, never where the user tries the work. Once
  a fix there is built, linted and looked at, copy its files into the
  user's checkout and say so, with what a tab reload will show. "I'll try
  it out" is their word for that, if it is not done yet. Until it is,
  each status line says the fix is not in their checkout.
- Before copying in, compare the checkout's files with what the copy
  started from, so only the new work comes over. Never the copy's own
  settings.
- No test command runs while the user's server listens, a command for the
  copy included: the hook
  `.claude/hooks/block-state-commands-while-server-up.sh` refuses it by
  the command's text. The hook is the user's; I do not change it. In the
  copy, build, lint and look, and write the tests. Run them, each with
  its proof that it fails without its fix, once the server is down. The
  copy is then the place for the deliberate breaks, so the user's
  checkout is never broken.
- The gate, the commit and every step of the c.i. run in the user's
  checkout, as above. Memory files are edited there only.
