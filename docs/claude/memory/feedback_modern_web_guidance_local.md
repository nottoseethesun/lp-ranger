---
name: feedback-modern-web-guidance-local
description: "The modern-web-guidance skill is run from its devDependency, node_modules/.bin/modern-web-guidance, never skipped for want of npx"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-06T23:09:40.550Z
---

Run the `modern-web-guidance` skill's `search` and `retrieve` from the
project's own copy, `node_modules/.bin/modern-web-guidance` (a pinned
devDependency in package.json), not with `npx`. If it were missing, the
answer is to add it as a devDependency, not to skip the skill.

**Why:** the user, 2026-12-06, when I skipped the skill for a CSS change
because [[feedback_no_npx]] forbids npx: "No, you can load
modern-web-guidance as a devDep". The no-npx rule is about how a tool is
run, never a reason to go without one the work calls for.

**How to apply:** before any HTML, CSS or client-side JS change, run
`node_modules/.bin/modern-web-guidance search "<query>" --skill-version <the
SKILL.md's>` and `retrieve` the matching guides into the scratchpad, then
follow them; where a guide conflicts with what the user asked, put the
conflict to the user rather than pick silently.
