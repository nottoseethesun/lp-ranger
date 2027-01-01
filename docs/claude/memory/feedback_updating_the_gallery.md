---
name: feedback-updating-the-gallery
description: "Asked to update the Screenshot Gallery or the README's picture: the gallery tool, the user's picture choices in the private note, their own unlock of the copy, my preview with its link, and no check while a copy runs"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-31T22:58:54.438Z
---

# Updating the Screenshot Gallery

Asked on 2026-12-31 to "update the Gallery and the screenshot(s) on the
README" (branch `update-gallery`, pull request #259), the user set how
this task goes. The same holds the next time.

## What the user said

Their words where quoted:

- The pictures come from a copy of LP Ranger on their own settings and
  caches, in an lxd instance: "Spin up LP Ranger on an lxd instance
  using my current settings and cache here and take the screenshots". A
  headless Chrome on this machine takes them, not one in the instance
  ("That's fine.").
- The tooling is "only in NodeJS" and "under `util/`". It is the gallery
  tool, `npm run create-gallery-screenshots`, whose docs are in
  `docs/util/gallery-screenshots/`.
- They unlock the copy's wallet themselves: "I can paste in the wallet
  password", "in a password field". Never ask for the password, and
  never read it.
- Which of their positions each picture shows is theirs to say. Their
  choices are in the machine-local note
  `private/project_gallery_picture_choices.md`, with the exact `shoot`
  command. The Lifetime panel shows one pair only, the one they named.
- The pool chart gets "four or five close-ups", "including some with
  that large tool-tip", which is the chart's details pop-over.
- "For the dialogs and so forth that have not changed, no need to change
  those."
- "build locally so I can take a look": the pictures wait for their look
  before any commit ([try before commit](feedback_try_before_commit.md)).

**Why:** the pictures show their own positions, so what appears is
theirs to choose, and they see the result before it is published.

## How to apply

1. Read the private note first, then the tool's user manual.
2. Before `start`, look for a copy that runs already, theirs or mine
   (`lxc list lp-ranger-gallery-copy`). One copy runs at a time, and
   theirs is never mine to stop.
3. Start the copy as a background task, give them its address, and wait
   for their word that the wallet is unlocked.
4. Take the pictures, look at every one, and copy the good ones into
   `docs/images/` under the gallery's file names.
5. Start `npm run show-gallery` myself as a background task, see that
   the page and its pictures answer, and give the link
   ([[feedback-user-launches-app]]).
6. Keep coin names, NFT ids, the wallet address and figures out of alt
   texts, captions, tracked notes, the commit text and the pull request
   text. The pictures themselves show them, with Privacy Mode on, at the
   user's word.

## What I learned running the tool

These are my own notes, not the user's words.

- **No check while a copy or a `shoot` runs.** Both write under
  `app-data/`, and `npm run check` then fails its Folders kept row. Stop
  the copy first, and look for the user's own copy as well.
- **Never pause the copy** (`lxc pause`) to get a check through. The
  requests the pause caught failed when the copy resumed, the copy moved
  to its second rpc endpoint, which was down, and every chain read was
  held for an hour.
- **A `start` that I stop as a background task is killed before it
  removes the copy's folder**, which holds the encrypted wallet file.
  Run `npm run create-gallery-screenshots -- stop` after, and check that
  `app-data/util/gallery-screenshots/copy/` is gone.
- A picture takes about a minute, since each waits for the dashboard to
  finish loading.
- A rebalance mints a new NFT, so the ids in the private note are
  checked against the copy's dashboard before a run.
- **An example amount in a test, a comment or a doc is made up, never
  one read from a picture.** On 2026-12-31, fixing a blur the pictures
  had shown to be missing, I put the position's own Price Change, read
  off the published picture, into a test's amounts and a code comment.
  I saw it before any commit and replaced both with made-up amounts. A
  figure in a picture is the user's, and that fix was to hide that very
  figure.
