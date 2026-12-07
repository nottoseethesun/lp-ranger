---
name: feedback_release_notes_style
description: Release notes need an Overview section naming the release after a Texas Ranger plus a one-line summary; every change states its user-visible consequence; technical bullets carry a category label and spell out causal links and payoffs. American spelling.
metadata: 
  node_type: memory
  type: feedback
  originSessionId: fbb9ad2b-bfb6-4113-a2f4-fcb15a7900da
  modified: 2026-12-07T05:31:17.737Z
---

# Writing release notes

Derived from the user's own edits to the 0.9 notes on 2026-08-08 —
compare what was drafted against what shipped:
<https://github.com/nottoseethesun/lp-ranger/releases/tag/0.9>

The structure I proposed was kept (Highlights → themed sections →
Technical at the bottom, under 200 words). Six things were changed, and
they are the pattern to follow.

## 1. Open with an Overview section

Every release gets an `## Overview` before Highlights, containing two
things:

- **A namesake line.** Releases are named after **notable, honorable
  gunslingers of the Old West**, Texas included but not limited to it —
  NOT Texas Rangers specifically, though a namesake may happen to have
  been one. 0.9 was "Williamson was the first official Texas Ranger,
  guardian of the Lone Star State." The line names the figure and says
  in one clause why they are remembered.

  "Honorable" is a real criterion, not decoration: the theme is the
  admirable side of the Old West, matching the project's identity (the
  README tagline, the tooled-leather crest, the Lone Star). Outlaws and
  killers do not qualify however famous.
- **A one-line summary of the release's character.** 0.9's was "Last
  couple stylistic (visual-only) items for dialogs, and an updated
  Screenshot Gallery." It tells an operator whether this release affects
  behavior at all.

Do NOT invent the namesake — propose the section and ask which Ranger, or
leave a clear placeholder. The name is the user's call.

## 2. Say what the change does FOR the reader

Not just what changed. The Close-button bullet gained "which was taking
up too much vertical space" — the reason it mattered. A change without a
consequence reads as churn.

## 3. Label technical bullets by category

"Close button pinned to the dialog box" became "**Dialog layout:** Close
button pinned…". The label lets a reader skip or seek by area.

## 4. Spell out causal links

An em-dash joining cause and effect was replaced with "since": "`line-height: 0`
**, since** at any positive value it made the paragraph's first line
taller". Related: [[feedback_prose_style]] favors a period or an explicit
connective over an em-dash continuation.

## 5. Name things fully

"New `npm run show-gallery` previews the Pages site" became "New
`npm run show-gallery` **project command** **builds and** previews". Say
what kind of thing it is and everything it does.

## 6. State the payoff

The shared-builder bullet gained "avoiding any duplication of logic".
Having explained a mechanism, say what it buys.

## 7. Draft short, then cut it in half again

Added 2026-09-28, drafting 0.9.5. A ~730-word draft was cut to ~300 on
the instruction *"Trim the word count by 60%"*, and one 75-word bullet
was then cut again to 20: *"Reduce to 20 words; the reader does not care
about details such as 'no saved value'."* Four rules came out of that
pass.

- **No history.** *"don't mention old stuff."* Cut the incident recap,
  the "down from 50%" framing, the before/after test numbers, and the
  "if you want the old behavior" paragraph. A release note says what the
  release does, not what the last one did. The operator reading it has
  no memory of the bug being fixed and does not need one.
- **Cut qualifiers that narrow who is affected.** "A position with no
  saved value…" is true and was struck anyway. Conditions and caveats
  live in the help dialog and the Manual; the bullet carries the
  headline.
- **End the bullet on the decision, with the reasons leading to it.**
  The Guard bullet started as "**now defaults to 15%.** <reasons>" and
  the user rewrote the tail as "…fees may never earn it back, **so the
  default loss is capped at 15% now**." Reason → reason → conclusion.
  When the figure moves to the end, drop it from the bold lead — it was
  stated twice otherwise, and the lead becomes a plain category label.
- **A word budget is a real number.** "20 words" meant twenty. Count
  them.

Still keep a change's consequence (rule 2) — the cut is to explanation,
never to the payoff. The one item that changes behavior on an install
that does nothing may keep more room than the others.

**Cutting is not the same as omitting a whole area.** Drafting 0.9.6 I
left out a release's worth of `util/` work — test coverage, layout,
argument parsing — judging it invisible to an operator. The user added
it back as one Technical Details line: *"Cleaned up `util/` with regard
to test coverage and organization, and code re-use."* The lesson is the
grain, not the length: compress an area to a line, do not decide on the
reader's behalf that it did not happen. A release is also a record of
where the work went.

**And it was still too long after all that.** The user's verdict on the
shipped 0.9.5 draft: *"yes you still had bulked up the release notes and
obfuscated the main points a lot."* Three rounds of cutting landed at
~300 words and that was roughly three times what it should have been.
So the instinct is not merely "trim" — it is wrong at the outset, and
the correction is structural:

- **One line per change, and the line is the change.** Not the change
  plus its mechanism plus its trade-off. If a bullet needs a second
  sentence, the second sentence is usually the part to drop.
- **Technical Details is two to four sentences total, not paragraphs
  per topic.** It says what was wrong and what now happens. It is not
  the commit message, and pasting the commit body in is the specific
  habit that bloated 0.9.5.
- **Target a hundred words for the whole body.** Every explanatory
  clause competes with the four things a reader came for, and burying
  them is the actual failure — length is only the symptom.

## 8. "Fixes bug" is itself a reason to upgrade

Added 2026-09-29, drafting 0.9.7. I pushed twice to expand a bare
`- Fixes RPC Failover` into a consequence clause, citing rule 2. The
user: *"'Fixes bug' is a reason to upgrade."*

Rule 2 asks that a change not read as churn. A stated fix does not read
as churn — an operator upgrades for it without being told why it
matters. So rule 2 binds on additions, refinements and behavior
changes, not on the word "fixes."

Where expansion IS worth proposing: when the previous release also led
with fixing the same area, since two releases running that both open
with "fixes X" read as though the first did not take. Name what is
different, not what was wrong before. Propose once, then drop it.

**And "discuss" means a recommendation, not a survey.** Asked to
discuss the point, I produced three paragraphs and three phrasings.
The user: *"You are spewing on me."* Give the one line you would use
and stop; they will ask if they want the reasoning.

## 9. Two bullets about one named feature get a parent bullet

Added 2026-10-01, from the user's edit to the shipped 0.9.8 notes. My
draft had two flat Overview bullets about Rpc Failover — one for the
refusal miscount, one for the receipt wait. They shipped nested under a
new parent:

```markdown
- Fixes edge-case bugs with Rpc Failover
  - Fixes Rpc Failover in a second place: one endpoint refusal was being counted as hundreds
  - A transaction waiting to confirm now follows failover to a working endpoint
```

The parent names the feature and sizes the news ("edge-case"), so a
reader who does not care stops at one line instead of reading two. Flat
bullets about the same feature make a release look like it has more
separate concerns than it does.

The same edit changed "one carrying text Telegram would not parse" to
"one **alert** carrying text…". A bare "one" after a plural noun reads
as a count, not a referent — name the thing
([[feedback_distinct_terms_for_distinct_things]]).

## 10. Two sections, each with a word budget

Added 2026-12-01, drafting the release after 0.9.11. The user's ask, in
full: *"Create the Release Notes listing the improvements, divided into
Overview (less than 100 words) and Technical (less than 200 words)."*

The draft delivered:

- **Overview**, 89 words: a one-line summary, then five one-line
  improvements in operator terms, then an **Updating** bullet with what
  an operator must do (Node 24 or later; the `.env` line to remove).
- **Technical**, 188 words: ten bullets, each with its category label
  (rule 3), the last the test count.
- The PR list after both, outside the budgets, as every shipped release
  has it. The title, the quote and the header stay the user's.

Count the words twice, once with the list dashes left out and once with
them in, and keep both counts under the budget. Then the count holds
however the user counts.

My reading, not the user's words: this shape and these budgets are the
default for the next draft, in place of section 7's hundred-word target,
until the user says otherwise.

**What the user changed before publishing** (0.9.12's published notes
against the draft, compared 2026-12-01). From Overview on, two wordings
changed; every other word shipped as drafted.

- **The summary line says what the point is, for the end user.** Mine
  listed the areas touched: "Fixes and safeguards for the wallet, the
  start-up and LP Ranger's files." The user's: "Fixes and safeguards to
  avoid having to restart and re-sync the app." The user, the same day:
  *"notice how I summarized the changes for the end-user: I told them
  what the point was, to avoid having to restart and resync the app.
  That makes sense to a human."* How to apply (my reading): before
  writing the line, ask what the release spares the person running the
  app, or gives them, and say that. The parts of the app that changed
  are not the point (rule 2).
- **A new first Technical bullet,** with no label: "Major code clean-up
  to ensure clean Separation of Concerns between Server and Bot." My
  draft had that work second from last, as "Architecture: the server
  reaches the bot through one small interface", which the user kept
  too. My reading: the release's largest engineering change leads
  Technical, in plain words.
- **The update steps went into the header as well.** The user ended the
  header's "Updating an existing install?" paragraph with "Also for this
  version only: Now needs Node 24 or later. Also, remove
  `RPC_URL=https://rpc-pulsechain.g4mm4.io` from your `.env`, since that
  endpoint has shut down.", and kept the Overview's Updating bullet.
- With the new bullet, Technical was 201 words. My reading: the budget
  is for my draft, so leave about fifteen words of room in each section
  for what the user adds.

## 11. Every bullet names what the reader gets, not only what changed

Added 2026-12-07, drafting the release after 0.9.12. My draft read
"Scrollbars turn electric blue". The user: *"you state that fact but
omit the important thing: Scrollbars are now easily visible to the
user. Re-do the release notes with that kind of writing guideline in
mind."* Rule 2 again, broken while trimming to the word budget: the
fact survived and the payoff did not.

How to apply (my reading): before presenting, read each bullet and ask
what the person running LP Ranger now sees, saves, avoids or can do.
That is the bullet; the fact may stay only as the means to it ("easy to
see, in the electric blue of the buttons"). Technical bullets too: each
says what its mechanism buys. When over budget, cut the mechanism or a
qualifier, never the consequence.

**What the user changed before publishing 1.0.0** (2026-12-07, the
published notes against the draft written to rule 11). Every Overview
bullet, every Technical bullet and the PR list shipped as drafted. The
user changed four things:

- The title, an H1 heading naming a film role: "John Wayne as J.B.
  Books in 'The Shootist' (1976)", with no number after it.
- A long quote, theirs.
- The release's one-time update step as its own line after the header:
  "> **Important if Updating**: Required: run `npm run
  clear-blockchain-scan-cache` before the first start, …", the
  Overview's Updating bullet word for word.
- The summary line. Mine: "See what each position really earned and
  lost, in figures that add up." Theirs, two lines: "Now, get insight
  into each Rebalance and Compound!" and "Also, enjoy accurate P&L
  figures when two LP positions share the same type of coin." My
  reading: the summary names the release's headline deliveries, each
  as what the reader gets, spoken to them, with some warmth.

## Also

- American spelling — see [[feedback_prose_style]].
- Prepend `docs/release-notes-header.md` — see
  [[reference_release_notes_header]].
- Scope the notes from the latest non-`v` tag; `--sort=-v:refname` puts
  legacy `v0.2.x` tags on top, see [[project_tag_format_no_v]].
