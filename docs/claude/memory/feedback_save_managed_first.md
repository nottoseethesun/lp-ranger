---
name: feedback_save_managed_first
description: "Manage saves a position as managed first thing, before any other operation (signer, loop start, a re-open's rebalance); a failed start's undo saves the rollback"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 35edc9ed-ea8c-4ae2-b7a2-7bb7baface35
  modified: 2026-12-04T20:44:39.369Z
---

When the operator manages a position, LP Ranger saves it as managed in
the settings before anything else happens: before the signer is fetched,
the loop starts, or its first check reads or sends anything. A start
that then fails undoes the save, and saves the undo too, so no
"managed" entry stays behind a failure.

**Why:** the user, 2026-12-04: "LP Ranger should of course always save a
position as 'Managed' first thing before any other operations proceed."
Said about a gap I had listed as unchecked: Manage started the loop
first (a re-open rebalances in its first check) and saved the position
as managed only after (`_start`, `src/bot/position-lifecycle.js`), so for
that moment another position's ledger build would not see it as managed
and would enter its moves as coins moved by hand. The code saved late on
purpose: an earlier failed start had left a phantom "managed" entry on
disk. The undo that saves its rollback answers that.

**How to apply:** any new step that starts managing a position saves its
managed status before its other work, and its failure path restores and
saves the slot as it was. When a design shows a window in which a
position acts before it is saved as managed, the fix is the order, not a
guard around the window. Related: [[feedback_no_cross_position_coupling]],
[[feedback_basic_fix_first]].
