---
name: operability-trumps-guidelines
description: "Operability trumps every other guideline: when a rule would make LP Ranger harder to install, update, run or recover, the operator's need wins"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-05T16:53:53.724Z
---

Operability trumps all other guidelines. When a style or code rule would
make LP Ranger harder for an operator to install, update, run or
recover, the operator's need wins.

**Why:** the user, 2026-12-05, on whether the migration tool may name
the releases it updates from (`util/migration/from-0.9.12/`): "Yes,
migration can reference older versions, because it has to: Operability
trumps all other guidelines."

**How to apply:**
- Before applying a rule such as [[no-history-in-docs]] or a naming
  rule to update, migration or recovery code and its instructions, ask
  whether following it would leave the operator less able to do the
  job. If so, the rule gives way there, and only there.
- Migration steps and the README's Update section name old versions
  freely: an operator has to know which steps apply to their install.
- Don't raise such a conflict as a finding to fix; at most, note that
  the rule gives way for operability.
