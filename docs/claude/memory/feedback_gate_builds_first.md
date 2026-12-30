---
name: gate-builds-first
description: "The gate (`npm run check`), in dev work and in c.i. alike, runs the build before any check, and checks nothing if the build fails"
metadata:
  node_type: memory
  type: feedback
  originSessionId: fa62e5b7-150c-48d5-ad71-85648aafdf31
  modified: 2026-12-29T20:39:23.665Z
---

The gate's first step is the build. No check runs before the build is
done, in dev work or in c.i., and a build that fails ends the gate with
nothing checked.

**Why:** the user, 2026-12-29: "Make sure that the code is updated so
that when the gate is run as part of dev work and c.i. (the `npm run`
command to do the gate: checks and test), no checks run before the build
is done." The tests read what the build writes
(`src/client/web/dist/`), so one run before it would read an older
build's files, or none.

**How to apply:** a new check goes after the build in
`scripts/check.js`, never into the `precheck` hook or a step of the c.i.
job before `npm run check`. A new npm command that runs the whole suite
builds first too. `test/check-builds-first.test.js` holds all of this.
My own reading, told to the user: the commit hook's `npm run lint` does
not build. It reads the sources alone, and a server may be up while the
user commits. See [[feedback_check_both_node_versions]] and
[[feedback_test_commands]].
