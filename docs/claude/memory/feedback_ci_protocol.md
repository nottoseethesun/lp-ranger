---
name: Always follow full CI protocol
description: Never skip the local merge-to-main check before pushing a branch
type: feedback
originSessionId: 6410b15f-f74f-4f19-a2ae-51cdd70744eb
modified: 2027-01-01T05:11:44.386Z
---
Always follow ALL 8 steps of the CI protocol in `docs/claude/CLAUDE-CI.md` before pushing. Most critically: after checks pass on the feature branch, merge to main LOCALLY and run `npm run check` again to catch integration issues, then `git reset --hard origin/main` to undo the local merge before pushing the branch.

**Why:** The user has explicitly called this out. Skipping the local merge-to-main verification risks pushing broken code to the remote, which is a shared resource.

**How to apply:** Every single time before `git push`, do the local merge check. No exceptions. Verified path on 2026-05-04 (PR #123): branch → check → checkout main → merge feature branch → check → reset --hard origin/main → push branch → PR → watch checks → `gh pr merge --merge` → pull main → `gh run list -b main -L 2` to confirm post-merge CI green.

## Also (merged from feedback_ci_workflow)

ALWAYS read docs/CLAUDE-CI.md before starting ANY merge workflow. Every single time. Do not work from memory — open and read the file first.

**Why:** User corrected me for jumping straight to merging on main instead of following the documented protocol (push branch first, wait for CI green, then PR).

**How to apply:** Before any merge workflow, read docs/CLAUDE-CI.md and follow steps 1-7 in order. Key points: local check on branch (step 2), local merge-to-main check (step 3), undo local merge (step 4), push branch (step 5), wait for CI green, then PR (step 6).

## "Full c.i."

The user's "Do full c.i. to `main`" (2026-10-21) is the whole protocol: all eight steps of docs/claude/CLAUDE-CI.md, step 3's local merge check and step 6's PR merge included, each check on both of CI's Node versions (24 and 26 since 2026-11-23, 24 and 22 before). The user's "do standard c.i. and merge to `main`" (2026-11-23) asks for the same, and so does "do c.i. and merge to main" (2026-12-02). Run that way for PR #232: branch check, commit, local merge check, push, PR checks watched, `gh pr merge --merge` with the branch kept, `main` pulled, and `main`'s CI, Security Audit and Pages runs watched to green. Step 4 used `git reset --keep origin/main` ([[reset-keep-not-hard]]).

The user's "it's time to push and release" (2026-12-01), said after
their manual test and with their server stopped. The word "merge" was
absent, so I asked once whether it included the merge, while the first
gate ran; the user chose "Merge when green". My reading: after a manual
test, "push and release" is the full c.i. with the merge, and the
release itself stays the user's to cut ([[feedback_git_workflow]]).
Asking at the start cost less than stopping at a green PR. That day
`main` had not moved, so the merge was the branch's own tree and step 3
needed no checkout: the branch's gate was the merge check (PR #240). On 2026-12-31 (PR
#260) `main` had not moved either, and I said so before the commit and
proposed to leave step 3 out; the user: "yes, as proposed; permission to
merge to `main`." They answered the same proposal with the same words
later that day, for PR #261.

## With the user's server up

On 2026-12-29 (PR #254) the user asked for the c.i. while their
`npm run build-and-start` server ran, and it stayed up to the end.
Observed by me; the user did not comment. No step needed it down,
because both gates had passed that afternoon on the same files, and
`main` had not moved (`git merge-base --is-ancestor origin/main HEAD`),
so the merge was the branch's own files.

- That server watches the front end, so checking out an older `main`
  would rebuild the user's dashboard from old files. For step 7, run
  `git fetch origin main:main`, check that `git rev-parse` gives
  `main^{tree}` and `HEAD^{tree}` the same id, then `git switch main`:
  no file on disk is touched.
- The commit hook's lint writes the version file again once HEAD has
  moved, so a branch's second commit sets off one build in the watch. An
  open tab still finds its files.
- When a gate has to run, or `main` has moved, ask the user to stop the
  server first.

## Step 8 is finished before an exit

Asked to save memories and exit while `main`'s runs for a merge were
still going (PR #248, 2026-12-07), I offered to leave them for the user
to check. The user: *"Yes, complete local c.i. of course."* How to
apply: an exit request does not end the c.i. Watch `main`'s runs for the
merge commit to the end, report them, and only then say it is ready to
exit.

## When GitHub Actions fails at startup

Learned on PR #247 (2026-12-07), during a major GitHub Actions outage.
Both workflows ended in `startup_failure` with no job created, and
GitHub blamed "a workflow file issue" that wasn't there. Before
anything else, check <https://www.githubstatus.com/api/v2/summary.json>
for the Actions component. Wait for it to read operational, then:

- `gh run rerun` may refuse ("cannot be retried"), or restart into
  another startup failure while the incident is still being monitored.
- A run started by hand (`gh workflow run … --ref <branch>`) puts its
  check runs on the head commit, but branch protection does not count
  them for the PR: the merge stays BLOCKED and `gh pr merge` says "the
  base branch policy prohibits the merge". Never `--admin` past that.
- What worked: `gh pr close <n>` then `gh pr reopen <n>`. The reopen
  fires the `pull_request` event, both workflows run as the PR's own,
  and the five required checks count.
- `gh pr checks --watch` started before any check registers exits at
  once with "no checks reported"; wait until five are listed first.

## The pull request's text

Write it to a new file named for the branch, and see that the write went
through before `gh pr create`. For PR #255 (2026-12-30) the write was
refused, since a file of that name was left from PR #254, and the create
sent in the same turn put #254's text on #255. It was corrected 20
seconds later with `gh pr edit --body-file`.
