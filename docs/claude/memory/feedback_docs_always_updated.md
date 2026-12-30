---
name: docs-always-updated
description: "A doc a change makes stale is updated in the same change; a setting's meaning and range are stated once, with no lists of refused values; user-facing rules live in the manual and the other docs point there"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-08T01:18:04.303Z
---

# Docs

Merged from: feedback_docs_dont_restate_checks, feedback_doc_set_one_home_per_fact — those slugs no longer exist
separately; search this one.

## "doc" includes the code comments

When the user says "doc" or "docs", the code comments (JSDoc, file
headers, inline comments) are always included, with the Markdown, the
User Manual and the help text, and so are test titles, log and report
text, error messages and the names of things (identifiers). A rule for
the docs is a rule for all of them.

**Why:** the user, 2026-12-04, after a sweep that cleaned the Markdown
and left the comments: "When I say 'doc' I always mean the code
comments as well. Fix those now." Then, of the history wording left in
test titles, log strings and identifiers: "that is part of doc,
actually."

**How to apply:** a docs sweep, audit or update greps `src/`, `scripts/`,
`util/`, `test/` and the lint rules' comments too. Related:
[[no-history-in-docs]].

## docs always updated

When a change makes a doc stale (the guide, `docs/engineering.md`, the
User Manual, a `--help` text, CLAUDE.md), update that doc in the same
change. Do not ask whether to.

**Why:** the user, 2026-10-20, asked whether the bookkeeping docs should be
updated along with a tool change: "Yes always."

**How to apply:** list the docs a change touches while planning it, and
treat their update as part of the work, like its tests. A scope limit the
user sets for code (such as "only util/bookkeeping") does not stop the
docs that describe that code. Related: [[feedback_verify_symbols_a_comment_names]],
[[feedback_audit_before_declaring_done]].

## docs don't restate checks

Where the code checks a value's kind and range, the docs do not repeat
the check. A setting's entry says what it does and its range, once. The
one statement that a wrong value stops startup lives in "Checking the
Settings" (docs/configuration.md), and nowhere else.

**Why:** in the eleventh audit the docs listed `.env` variables that stop
startup, and repeated "stops startup" for files and values across
several pages. The user, 2026-10-19: "if the datatype and range-bounds
checking are correct, why are they even mentioned in the documentation?
Sounds like you have been spewing unnecessary bulk like that all over
the place; if you agree, please stop and fix what you did." Also: "the
doc must not contradict itself on anything". A repeated rule is a second
copy that drifts: the manual still said pacing 0 turns pacing off after
the range was raised to 5.

**How to apply:** before adding a sentence about what a value may be,
check whether a check enforces it; if so, give the range in the
setting's own entry and stop. When discussing a numeric setting, name it
and state its range, and check the range is sane for what the setting
does, not just derived from a generic multiple. Related:
[[feedback_prose_style]], [[feedback_one_literal_per_shipped_default]].

## one home per fact in a doc set

When a tool gets a set of documents (a user manual, a commands
reference, an engineering reference), each fact lives in one of them,
and the others point to it rather than restate it:

- Quick Start belongs in the user manual, not the engineering reference.
- The engineering reference's Commands section only points to the
  commands document: no table, nothing more.
- What a user sees and does (time zones and the last whole day, prompts,
  messages, what to do when a run stops) lives in the user manual. The
  engineering reference keeps how each part works and refers to the
  manual's section; the commands document's notes refer to it too.

**Why:** the user, 2026-10-21, on the bookkeeping tools' docs: "You need
to look more at what you are doing: 'Quick Start' belongs in the
`user-manual.md`, not in the `engineering.md`! The commands section only
needs to point to the `commands.md`, nothing more. For time-zone info
such as 'The Last Whole Day', refer the reader to the appropriate
section in the user-manual." I had carried each example document's
sections into every new one, and stated the same facts in all three.

**How to apply:** before writing, give each topic one document by its
reader: a user's steps and answers to the manual, command syntax to the
commands reference, mechanism to the engineering reference. Elsewhere,
a one-line pointer to that section. After writing, read the documents
side by side for any fact said twice. Related:
[[docs-dont-restate-checks]], [[docs-always-updated]].

## an exception rewords the claim it qualifies

Rewriting the User Manual's sentence on how the Activity Log's figures
add up (2026-12-07), I added a paragraph on why the sum can differ from
the Lifetime figure, and left the flat claim above it: "come to the
Lifetime panel's, give or take rounding". The user: *"Did you realize
you'd still left the falsehood in there?"* They rewrote it as "one
component, and almost always by far the largest component".

**Why:** a passage that states a rule and then its exception says two
things, and the reader takes the first as true.

**How to apply:** when a change adds an exception or a limit, reread the
whole passage, and the docs that repeat it, for every statement the
exception now contradicts, and reword those in the same change. A flat
claim becomes a qualified one ("one component of", "usually").

**Not every general opener is such a claim.** I then flagged the same
passage's first sentence, "The Activity Log and the panels measure the
same Impermanent Loss/Gain, split up in different ways", as conflicting
with "one component". The user: *"'the same' in English can mean the
core idea which here is 'Impermanent Loss/Gain'. The accompanying
sentences provide the refining clarity. This is top-down explanation
writing style."* The test: a precise statement that is false as stated,
such as one figure that "comes to" another, gets reworded. A general
framing, true at its level and refined by the sentences after it, stays,
and is not raised again. Related: feedback_general_to_specific.md.
