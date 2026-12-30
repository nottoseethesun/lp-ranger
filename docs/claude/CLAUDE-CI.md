# CI and Merge Protocol

Companion to [CLAUDE.md](../../CLAUDE.md). Defines the exact steps for
getting code from a feature branch into `main`. The remote must
**always stay clean** — no failures should ever appear on GitHub.

---

## The Eight Steps

| Step | What | Command / Action |
| ---- | ---- | ---------------- |
| **1** | Fix on feature branch | Never commit directly to `main` |
| **2** | Local check on feature branch | `npm run check` (the build, then lint + tests + coverage + security) |
| **3** | Local merge-to-main check — **ASK FIRST** | Requires the user's explicit say-so. `git checkout main && git merge <branch>` then `npm run check` — verifies the merged result passes locally before touching the remote |
| **4** | Undo local merge | `git reset --hard origin/main` — main stays clean locally |
| **5** | Push branch to GitHub | `git push -u origin <branch>` — remote CI runs automatically |
| **6** | PR + merge on GitHub | `gh pr create` then `gh pr checks <number> --watch` then `gh pr merge --merge` — never squash, never delete branch |
| **7** | Pull main locally | `git pull origin main` |
| **8** | Verify main CI green | `gh run list -b main -L 2` — confirm the merge commit's CI passes on main before starting new work |

### Why this order?

- **Step 2** catches issues before they touch any shared state.
- **Steps 3–4** catch merge conflicts and integration failures locally,
  then undo the local merge so main stays at `origin/main`. The remote
  CI in step 5 should never fail because step 3 already verified it.
- **Step 3 is the one step that needs permission every time.** It is the
  only step that leaves the feature branch, and
  [CLAUDE-BEST-PRACTICES.md § Git & CI](CLAUDE-BEST-PRACTICES.md#git--ci)
  forbids checking out `main` until the user says so. The two rules are
  one rule: step 3 is available, and it is the user's call whether to
  run it. Ask, and say plainly that step 4 puts `main` back — from
  outside, `git checkout main && git merge` is indistinguishable from
  merging, which is why asking is not a formality. If the answer is no,
  skip to step 5; the remote CI then carries the risk step 3 would have
  retired.
- **Step 6** merges via PR on GitHub (not a direct push) so that
  branch protection gates the merge on its five required status checks:
  Check (Node 24), Check (Node 26), Dependency Audit, Security Lint and
  Secret Scan.
- The principle: the remote is a shared resource. All breakage stays
  local.

---

## What `npm run check` Covers

`npm run check` (`scripts/check.js`) is the one gate, for dev work and
for CI (`.github/workflows/ci.yml`) alike.

**No check runs before the build is done.** The gate's first step is
`npm run build`, because the checks read what the build writes: run
before it, they would read an older build's files, or find none on a
fresh checkout. A build that fails ends the gate there, with nothing
checked. CI's job runs the gate and no check beside it. `npm test`,
`npm run test:coverage` and `npm run test:watch`, which run the suite
alone, build first too. `test/check-builds-first.test.js` holds all of
this. The three jobs of the Security Audit workflow
(`security-audit.yml`) build nothing: they read the lockfile and the
sources, never what a build writes.

After the build, the gate runs:

| Check | Detail |
| ----- | ------ |
| **ESLint** | JS lint of `JS_TARGETS` in `scripts/lint-targets.js`: `src/` (the web client's `dashboard-*.js` modules included), `test/`, `scripts/`, `util/`, `eslint-rules/`, `stylelint-rules/` — 0 warnings |
| **stylelint** | CSS lint (`src/client/web/css/*.css`) |
| **markdownlint** | Markdown lint of `MARKDOWN_TARGETS` in `scripts/lint-targets.js`: `README.md`, `CLAUDE.md`, most of `docs/` and `docs/claude/`, the bookkeeping docs and `docs/roadmap/`; not `CLAUDE-CI.md`, `CLAUDE-CODE-STYLE.md` or `docs/release-notes-header.md` |
| **lint-svg** | `src/client/web/icons/*.svg` — strict XML, no `id=` attributes (`scripts/lint-svg.js`) |
| **zizmor** | The workflows' security problems, by zizmor, an outside project's checker of GitHub Actions workflows, which crypto-price-fetchers' `run-zizmor` runs from zizmor's official release, checked against the SHA-256 it pins — fails on a finding of high severity alone |
| **knip (files)** | Dead files — `knip --include files`. Only the `files` issue type gates; unused *exports* are deliberate seams, not defects. `knip.json` declares every real entry point (`scripts/`, `util/`, `src/bot.js`, `src/telegram-send.js`, the dashboard bundle root, tests), without which CLI tools read as unreachable |
| **unused-src-modules** | A module under `src/` no part of the app loads: a dependency walk (madge) from the app's entry points, the tests left out (`scripts/check-unused-src-modules.js`). knip counts the tests as entry points, so it passes a module only its own tests load |
| **openapi-sync** | `docs/openapi.json` still matches the code — every registered route documented, every documented route still served, every `POST /api/config` key in its schema, every operation summarised, every tag declared |
| **Config values** | The tests of the shipped config files themselves, run before every other test, so a wrong value is reported as the cause before what it broke — all must pass |
| **Tests** | `node --test` on every other `*.test.js` in `test/`, `test/eslint-rules/`, `test/stylelint-rules/` and `util/test/` — all must pass |
| **Folders kept** | After the tests, the shipped settings folder, `app-config/user-configurable/` and `app-data/` hold exactly what they held before them; each file created, removed or written is named (`scripts/_folder-snapshot.js`) |
| **Coverage** | 80% line coverage minimum |
| **Security: deps** | `npm run audit:deps` — no high-severity CVEs; then `npm run audit:zizmor`, every archive of zizmor's release matching the SHA-256 `run-zizmor` pins |
| **Security: lint** | `npm run audit:security` — eslint-plugin-security |
| **Security: secrets** | `npm run audit:secrets` — secretlint scan |

All of these must pass for `npm run check` to exit 0.

`check.js` does not shell out to `npm run lint` — it invokes each tool
itself, because the report table needs machine-readable output the plain
lint script does not produce. That means the two tool lists are
maintained separately and can drift: `lint-svg` was in `npm run lint`
only, so CI never ran it. Both lists now match. **When you add a lint
tool, add it in both places.**

The **openapi-sync** gate also runs inside `npm run lint`, so the husky
pre-commit hook rejects an API change that leaves the spec behind rather
than letting it reach the remote. It reads the real route registrations
and the real `SETTING_POSITION_KEYS` / `GLOBAL_KEYS` allowlists, so adding a
route or a config key without documenting it fails locally at step 2.
Source: [`scripts/check-openapi-sync.js`](../../scripts/check-openapi-sync.js);
the update workflow is in `docs/engineering.md` § "API Documentation".

---

## Rules

- **Never push main directly.** The merge to `main` always happens on
  GitHub through a PR.
- **Never commit to main.** Always fix on the feature branch first.
- **Run Prettier before commit.** Run `npm run format` before
  committing (it formats every JavaScript file `JS_TARGETS` in
  `scripts/lint-targets.js` lists; `npm run lint:fix` does not format
  JavaScript), then re-run `npm run check`.  Prettier can expand compact lines past the 500-line
  `max-lines` limit, so formatting first keeps the line-count check
  accurate.  The pre-commit hook runs `npm run lint`, which now *checks*
  formatting rather than rewriting it — an unformatted file fails the
  commit instead of being silently reformatted underneath a check that
  already passed.
- **Never skip local checks.** Run `npm run check` before every push.
- **Never merge a red branch.** Wait for remote CI to pass before
  creating the PR merge.  Use `gh pr checks <number> --watch` to confirm
  all checks are green before running `gh pr merge`.
- **Never delete a branch.** Do not use `--delete-branch` with
  `gh pr merge`.  Branches are cheap and serve as history.

---

## Release-Cutting Reminder (Claude behavior)

Whenever the user mentions that they are about to cut a release (or
uses similar phrasing such as "I'll cut a release", "cutting release
X.Y.Z", "ready to release"), Claude MUST reply with a short manual
reminder that reads:

> **Reminder: prepend `docs/release-notes-header.md` to the release
> body.** The file holds the standard first-time-install / update
> instructions blockquote that every release ships with. Copy its
> current contents into the top of the GitHub release notes before
> publishing.

The reminder fires even if Claude is not the one cutting the release
(the user always cuts every release themselves:
[feedback_git_workflow.md](memory/feedback_git_workflow.md)). The purpose is a checklist prompt, not an action Claude
performs.
