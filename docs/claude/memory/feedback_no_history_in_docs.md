---
name: no-history-in-docs
description: "Docs, code comments included, describe only what the code does now; never an earlier version, a dated incident, a release that changed it, or what it used to do; migration and the README's update steps excepted, since they must name old versions"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-05T16:53:49.219Z
---

The docs never talk about an earlier version, ever: no "an earlier version saved...", "before 0.9.11", "a release before this one", "used to", "no longer", "is gone", "was replaced", or how a bug was found and fixed. They say what the code does now.

**Why:** the user, 2026-12-04, on a passage I had just written in docs/architecture.md ("A list an earlier version saved holds each boundary it read as one entry at the mint's block..."): "You are telling Historical Stories again in the doc ... Remove all Historical Stories now." Then: "We don't talk about 'earlier version' in the doc. Ever."

Then: "Good, remove all dated and/or historical incident and/or version stories from all doc." And: "When I say 'doc' I always mean the code comments as well."

**How to apply:**
- Code comments are docs: no "fixed the bug where...", "reported by the user on <date>", "introduced on branch X", "the old code did Y", audit tags, or PR numbers in a comment. Keep the reason as a present-tense invariant.
- Data an older version wrote that the code still handles is described by its shape, not its origin: "a saved entry that names no transaction is known by its block", never "a list an earlier version saved".
- **Exception: migration may name older versions, because it has to.** The user, 2026-12-05: "Yes, migration can reference older versions, because it has to: Operability trumps all other guidelines." So `util/migration/` (its `from-0.9.12/`-style folders, step and function names, comments and printed lines) and the README's Update section name the releases they update from. See [[operability-trumps-guidelines]].
- The README's Update section is keyed by version, because it is the upgrade procedure; its entries say what to do, not what changed and why.
- History belongs in git and in `docs/claude/memory/`, never in the docs.
- The same rule is written in docs/claude/CLAUDE-BEST-PRACTICES.md and docs/claude/CLAUDE-ENGLISH-AUDIT.md: keep the reason, drop the incident.
- Related: [[docs-always-updated]], [[prose-style]].
