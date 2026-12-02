---
name: bug-only-if-current-stack-breaks
description: "Do not call something a 'bug' (latent or otherwise) if it only fails under a hypothetical alternative module loader / runtime / bundler the project does not use.  Frame it as an incompatibility with that future alternative, not a defect in what ships.  Nor is a guard against a very unlikely scenario a bug: it is a feature, reported as one and never led with (the user, 2026-12-01)."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: d932d59e-01b4-45db-82b1-6d987abcda8f
  modified: 2026-12-02T05:38:36.448Z
---

Do not call something a "bug" — latent or otherwise — when the failing
scenario **only** manifests under a hypothetical alternative to what
the project actually ships.  If it works cleanly under the current
stack (bundler, runtime, module loader), it is not defective; it is
merely **incompatible with an alternative we are not adopting**.

**Why:** The user pushed back on my framing of the ESM circular-dep
TDZ I ran into during the jsdom test migration.  Under esbuild, the
IIFE the bundler emits orders the module bodies safely — circular
deps are known to work.  What actually happened is that my new tests
imported `dashboard-data-deposit.js` directly through Node ESM, which
does not do that ordering.  My change to move a top-level side effect
into an `initDataDepositWiring()` init function was a **test-
infrastructure accommodation** so the direct-ESM import path stopped
tripping — not a bug fix.  Calling it a "latent runtime bug" over-
claimed both the severity and the scope.

**How to apply:**

- Before labeling something a bug, ask: "does this fail under the
  actual runtime this project ships in?"  If the failure is only
  reproducible under a hypothetical alternative loader/runtime/
  bundler the project has no plans to adopt, it is **not a bug**.
- Correct framing: "incompatibility with X" or "prerequisite to
  supporting X", where X is the alternative.  If a change ships
  anyway, call the change what it is — a test-infra accommodation,
  a portability improvement, a defensive refactor — not a bug fix.
- This especially applies to fixes made in service of test tooling
  that imports code paths production never exercises.  A shape
  change to enable a test is not a bug fix even when the shape is
  arguably better.

Related codebase reality: esbuild bundling handles circular deps
without ordering issues; Node's direct ESM does not.  Both are known
and both are fine — the project ships bundled.

## A guard against a very unlikely scenario is a feature, not a bug (2026-12-01)

The thirtieth audit (2026-11-28) reported five "minor bugs": the delete
commands saving empty settings over a `bot-config.json` that is not
valid JSON; a damaged shipped settings file crashing the start without
naming the file; a cache written over a file whose read had failed for
a passing reason; two clean-up commands not seeing a running headless
bot; and a headless bot slow to exit after a file failure. I then
opened several status reports with them as open bugs. The user,
2026-12-01: *"Forget about those minor ones from the 30th audit: They
are all features actually, preventing scenarios that are very unlikely
to ever happen."*

**How to apply** (my reading of that ruling, not the user's words):

- A finding whose failure first needs something very unlikely on a
  working install is hardening, and hardening is a feature. A settings
  file damaged on disk, a read that fails for a passing reason, a
  command run while another program is mid-stop: each of these is a
  fault outside LP Ranger, or an event most installs never see.
- Before calling a finding a bug, name what must happen first for it to
  bite. If that first event is itself a fault or a rarity, report the
  finding as a feature, in a list of its own after the bugs.
- A feature never goes in the first line of a status report. That line
  is for open bugs ([[feedback_lead_with_open_bugs]]).
- Once the user has ruled items features and said to forget them, drop
  them: do not list them, fix them or file them unless asked.

Related: [[feedback_no_finding_without_a_failure]],
[[feedback_bad_operator_not_a_bug]], [[feedback_nice_to_haves_not_bugs]].
