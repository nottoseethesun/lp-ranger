/**
 * @file scripts/check.js
 * @description Run the build, then lint + tests + coverage + security
 * audits, and emit a full report of the results.
 *
 * No check runs before the build is done: the checks read what the build
 * writes, and would otherwise read an older build's files, or find none on
 * a fresh checkout. A build that fails ends the run with nothing checked.
 *
 * Outputs (all under test/report-artifacts/, gitignored; each file is
 * listed in docs/engineering.md § "Check Report Artifacts"):
 *   raw-data/                  Machine-readable tool outputs, among them
 *                              exit-codes.json with every tool's exit
 *                              code, kept-folders.json with what the
 *                              tests changed in the install's folders,
 *                              and lcov.info, the test run's coverage
 *   text-reports/              Human-readable outputs: the summary, the
 *                              test rollup, and the text-only tools'
 *   config-values.tap          Raw TAP v14 from the shipped-config tests,
 *                              which run before the rest of the suite
 *   tests.tap                  Raw TAP v14 from `node --test`
 *   report.pdf                 Unified PDF of all results (pdfmake)
 *
 * The operator's error log is not touched: under `node --test` a test
 * that records a failure writes a file of its own process's
 * (src/lib/error-log.js).
 *
 * After capturing raw outputs this script delegates to
 * scripts/check-report.js to parse, print the terminal summary, and
 * write summary.txt + tests-summary.txt + report.pdf. The aggregator's
 * exit code (0 = all checks green, 1 = at least one failed) becomes
 * this script's exit code — so GitHub CI still fails on any red result.
 *
 * See docs/engineering.md § Check Report Artifacts for the full layout
 * and regeneration workflow.
 */

"use strict";

const { log } = require("../src/lib/log");
const {
  removeLeftoverTestTempFolders,
} = require("../src/lib/test-temp-folders");
const {
  LEDGERS_FOLDER,
} = require("../src/lib/lp-position-accounting-ledger-names");
const { runAsync } = require("./_run-async");
const { keptFoldersOutcome } = require("./_kept-folders");
const { folderSnapshot, snapshotChanges } = require("./_folder-snapshot");
const {
  JS_TARGETS,
  SECURITY_TARGETS,
  SECRET_TARGETS,
  MARKDOWN_TARGETS,
} = require("./lint-targets");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");

/** Per-install operator-state directories.  Files in each are
 *  gitignored, but each directory ships with a tracked README.md
 *  (which the backup pass explicitly preserves so it doesn't vanish
 *  across the wipe).  Declared at module top so the backup/wipe/
 *  restore functions called from the top-level script body (lines
 *  below) can reference them without hitting the temporal-dead-zone. */
const _USER_CFG_DIR = path.join("app-config", "user-configurable");
const _APP_DATA_DIR = "app-data";
// The scan caches (src/lib/scan-cache-dir.js), a folder inside app-data/.
const _SCAN_CACHE_DIR = path.join("app-data", "scan-cache");
/*-
 *  The LP Position Accounting Ledgers, a folder inside the scan caches'
 *  (src/lib/lp-position-accounting-ledger-names.js). Each folder's files
 *  are set aside and not its subfolders, so it is listed on its own.
 */
const _LEDGERS_DIR = path.join(_SCAN_CACHE_DIR, LEDGERS_FOLDER);
const _OPERATOR_STATE_DIRS = [
  _USER_CFG_DIR,
  _APP_DATA_DIR,
  _SCAN_CACHE_DIR,
  _LEDGERS_DIR,
];

/*-
 *  The folders no test may write, held to what they held before the
 *  tests (scripts/_folder-snapshot.js): the shipped settings, which every
 *  test process reads at once, and the operator's own, which a test run
 *  outside this script would change.
 */
const _KEPT_FOLDERS = [
  path.join("app-config", "app-defaults-for-user-configurable"),
  _USER_CFG_DIR,
  _APP_DATA_DIR,
];

/*-
 *  The file-name predicate used by the backup/wipe/restore helpers.
 *  Hoisted up here because the script body calls those helpers before
 *  the helpers section is reached (restoreProdFiles from runTestStages's
 *  `finally`), and a later declaration would still be in its
 *  temporal-dead-zone then.
 */
const _IS_README = (n) => n === "README.md";
process.chdir(ROOT);

const REPORT_DIR = "test/report-artifacts";
const RAW_DIR = path.join(REPORT_DIR, "raw-data");
const TXT_DIR = path.join(REPORT_DIR, "text-reports");

/*-
 *  Node 25 and later put their own `localStorage` and `sessionStorage`
 *  on the global object. Without a storage file, `localStorage` reads as
 *  `undefined`. `global-jsdom` adds to the global only what is not there
 *  yet, so the dashboard tests got Node's storage, not jsdom's, and a
 *  hundred of them failed on Node 26. This flag switches Node's off, so
 *  every version runs them on jsdom's, as a browser has it. Node 24
 *  takes the flag and changes nothing. The npm `test` scripts pass it too.
 */
const NO_NODE_WEB_STORAGE = "--no-experimental-webstorage";

/*-
 *  Node's test runner gives a test no time limit of its own, so a test
 *  or hook that never settles would hold the run open until something
 *  killed it. With this limit it fails after a minute, by name, and the
 *  rest of its file runs. The limit is per test, not per suite or file:
 *  about six times the slowest test today, which takes nine seconds. A
 *  test file that leaves a timer running, and so never exits, is past
 *  its reach; in CI the check job's 20-minute cap ends that. The npm
 *  `test` scripts pass the same limit.
 */
const TEST_TIMEOUT = "--test-timeout=60000";

/** Resolve a binary in node_modules/.bin. */
function bin(name) {
  return path.join(ROOT, "node_modules", ".bin", name);
}

/** Run a command synchronously, return { status, stdout, stderr }.
 *  maxBuffer defaults to 128 MiB: the test suite's TAP + coverage output
 *  is past a megabyte, and a buffer it overflows ends the child with a
 *  spurious SIGTERM + ENOBUFS.  Callers can still override. */
function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    ...opts,
    stdio: opts.stdio || ["ignore", "pipe", "pipe"],
  });
  return {
    status: res.status === null ? 1 : res.status,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

/** Ensure a file exists; if empty or absent, write `fallback`. */
function ensureOrWrite(filePath, fallback) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
    fs.writeFileSync(filePath, fallback);
  }
}

// ── Clean prior outputs so stale artifacts don't leak into a new run ──────
fs.rmSync(REPORT_DIR, { recursive: true, force: true });
fs.mkdirSync(RAW_DIR, { recursive: true });
fs.mkdirSync(TXT_DIR, { recursive: true });

// ── Build ──────────────────────────────────────────────────────────────────
/*-
 *  First, and here rather than in the `precheck` npm script, which npm
 *  skips under its `ignore-scripts` setting: every check below runs on
 *  this build. Its output goes straight to the terminal, so a build that
 *  fails has said why.
 */
const buildRun = run("npm", ["run", "build"], { stdio: "inherit" });
if (buildRun.status !== 0) {
  log.error("[check] The build failed, so nothing was checked.");
  process.exit(buildRun.status);
}

// ── Lint (JS) ──────────────────────────────────────────────────────────────
// TIMING=1 writes the slowest-rules table to stdout AFTER the JSON blob
// (which is itself a single line). Split: line 1 is the JSON, lines 2+
// are the TIMING table.
const eslintRun = run(
  bin("eslint"),
  [
    /*- Same targets as the `lint` npm script, from the shared list, so
     *  `npm run check`, the gate CI runs, lints every file `npm run lint`
     *  does. */
    ...JS_TARGETS,
    "--max-warnings",
    "0",
    "--format",
    "json-with-metadata",
  ],
  { env: { ...process.env, TIMING: "1" } },
);
const eslintLines = eslintRun.stdout.split("\n");
fs.writeFileSync(
  path.join(RAW_DIR, "eslint.json"),
  (eslintLines[0] || "") + "\n",
);
fs.writeFileSync(
  path.join(TXT_DIR, "eslint-timing.txt"),
  eslintLines.slice(1).join("\n"),
);

// Resolved-config dump — true "rules loaded" count for the report, since
// eslint.json's rulesMeta is empty when nothing fires.
fs.writeFileSync(
  path.join(RAW_DIR, "eslint-config.json"),
  run(bin("eslint"), ["--print-config", "src/server.js"]).stdout,
);

// ── Lint (CSS) ─────────────────────────────────────────────────────────────
const stylelintRun = run(bin("stylelint"), [
  "src/client/web/css/*.css",
  "--formatter",
  "json",
  "-o",
  path.join(RAW_DIR, "stylelint.json"),
]);
ensureOrWrite(path.join(RAW_DIR, "stylelint.json"), "[]");

fs.writeFileSync(
  path.join(RAW_DIR, "stylelint-config.json"),
  run(bin("stylelint"), ["--print-config", "src/client/web/css/style.css"])
    .stdout,
);

// ── Lint (HTML) ────────────────────────────────────────────────────────────
const htmlValidateRun = run(bin("html-validate"), [
  "-f",
  "json",
  ...listPublicHtmlFiles(),
]);
fs.writeFileSync(
  path.join(RAW_DIR, "html-validate.json"),
  htmlValidateRun.stdout,
);
// html-validate's JSON reporter omits clean files entirely; count them here.
const htmlFileCount = listPublicHtmlFiles().length;

// ── Lint (Markdown) ───────────────────────────────────────────────────────
// markdownlint-cli2 has no native JSON reporter — capture stylish text
// into a single combined stream file (matches old bash `>file 2>&1`).
const markdownlintRun = run(bin("markdownlint-cli2"), [...MARKDOWN_TARGETS]);
fs.writeFileSync(
  path.join(TXT_DIR, "markdownlint.txt"),
  markdownlintRun.stdout + markdownlintRun.stderr,
);

// ── Lint (JS) — Prettier --check ──────────────────────────────────────────
// JS formatting is verified here, not only by the pre-commit hook: a
// file that never went through the hook, or whose formatting drifted
// outside it, would otherwise pass both `npm run lint` and this gate.
// The glob list is the one `npm run format:check` uses and mirrors the
// ESLint targets, so src/ and util/ are covered to the same depth by
// both passes.
const prettierJsRun = run(bin("prettier"), [
  "--check",
  "--log-level=warn",
  ...JS_TARGETS,
]);
fs.writeFileSync(
  path.join(TXT_DIR, "prettier-js.txt"),
  prettierJsRun.stdout + prettierJsRun.stderr,
);

// ── Lint (JSON) — Prettier --check ────────────────────────────────────────
// Prettier has no JSON reporter, so capture stdout/stderr to a text file
// and surface the exit code through the aggregator. .prettierignore at the
// repo root excludes package-lock.json plus runtime/generated state.
const prettierJsonRun = run(bin("prettier"), [
  "--check",
  "--log-level=warn",
  "**/*.json",
]);
fs.writeFileSync(
  path.join(TXT_DIR, "prettier-json.txt"),
  prettierJsonRun.stdout + prettierJsonRun.stderr,
);

// ── Lint (YAML) — Prettier --check ────────────────────────────────────────
// Same approach as the JSON glob: enforce parse + canonical formatting on
// every tracked .yml / .yaml file. .prettierignore exclusions apply.
const prettierYamlRun = run(bin("prettier"), [
  "--check",
  "--log-level=warn",
  "**/*.{yml,yaml}",
]);
fs.writeFileSync(
  path.join(TXT_DIR, "prettier-yaml.txt"),
  prettierYamlRun.stdout + prettierYamlRun.stderr,
);

// ── Lint (SVG) — strict XML + no-id policy ───────────────────────────────
// Run here as well as in `npm run lint`: CI runs `npm run check` and
// nothing else, so without this it would never see it.  See
// docs/engineering.md § "SVG Assets".
const lintSvgRun = run("node", [
  path.join(ROOT, "scripts", "lint-svg.js"),
  "--json",
]);
fs.writeFileSync(
  path.join(RAW_DIR, "lint-svg.json"),
  lintSvgRun.stdout + lintSvgRun.stderr,
);
/*- A crashed linter leaves an empty file; give the aggregator a shape
 *  it can render rather than a parse error. */
ensureOrWrite(
  path.join(RAW_DIR, "lint-svg.json"),
  '{"ok":false,"files":0,"errors":0,"problems":["linter did not run"]}',
);

// ── Dead code (knip) — unused FILES only ──────────────────────────────────
// Only the `files` issue type is a gate.  knip's unused-exports pass is
// noise here by design: `src/client/web/js/dashboard-*.js` is reached through HTML
// script tags it cannot trace, and both `src/lib/` and `util/` export their
// internals deliberately so tests and other tools can compose them — an
// export nothing imports yet is a seam, not a defect.  An unused FILE is
// different: nothing reaches it at all, so it is dead weight that still
// ships, and knip.json declares every real entry point, which is what
// makes the answer trustworthy.
const knipRun = run("npm", [
  "run",
  "--silent",
  "knip:files",
  "--",
  "--reporter",
  "json",
]);
fs.writeFileSync(
  path.join(RAW_DIR, "knip.json"),
  knipRun.stdout + knipRun.stderr,
);
/*- A crashed run leaves an empty file; hand the aggregator a shape it
 *  can render rather than a parse error. */
ensureOrWrite(path.join(RAW_DIR, "knip.json"), '{"files":[],"issues":[]}');

// ── Dead code (madge) — a module under src/ no part of the app loads ─────
/*-
 *  knip counts the tests as entry points, so a module only its own tests
 *  load passes it. This walk starts from the app's entry points alone.
 */
const unusedSrcModulesRun = run("node", [
  path.join(ROOT, "scripts", "check-unused-src-modules.js"),
  "--json",
]);
fs.writeFileSync(
  path.join(RAW_DIR, "unused-src-modules.json"),
  unusedSrcModulesRun.stdout + unusedSrcModulesRun.stderr,
);
/*-
 *  A crashed checker leaves an empty file; give the aggregator a shape
 *  it can render rather than a parse error.
 */
ensureOrWrite(
  path.join(RAW_DIR, "unused-src-modules.json"),
  '{"ok":false,"entryPoints":0,"modules":0,"unused":[],"error":"checker did not run"}',
);

// ── Docs (OpenAPI) — spec-vs-code sync ────────────────────────────────────
// Its own row rather than a line buried in the test rollup: "is the API
// reference still true?" is a question a reviewer should be able to
// answer at a glance.
const openapiSyncRun = run("node", [
  path.join(ROOT, "scripts", "check-openapi-sync.js"),
  "--json",
]);
fs.writeFileSync(
  path.join(RAW_DIR, "openapi-sync.json"),
  openapiSyncRun.stdout + openapiSyncRun.stderr,
);
/*- A crashed checker leaves an empty file; give the aggregator a shape
 *  it can render rather than a parse error. */
ensureOrWrite(
  path.join(RAW_DIR, "openapi-sync.json"),
  '{"ok":false,"problems":["checker did not run"],"routeCount":0,"configKeyCount":0,"uiSettingCount":0}',
);

// ── Lint (GitHub Actions) — actionlint ────────────────────────────────────
// Catches workflow-specific bugs Prettier never will: bad `uses:` versions,
// invalid runs-on, expression syntax errors, deprecated actions, shell
// quoting issues in `run:` blocks. Binary downloaded by github-actionlint
// the first time it runs. Clean output = silent; errors print to stdout.
const actionlintRun = run(bin("github-actionlint"), [...listWorkflowFiles()]);
fs.writeFileSync(
  path.join(TXT_DIR, "actionlint.txt"),
  actionlintRun.stdout + actionlintRun.stderr,
);

// ── Lint (GitHub Actions) — zizmor ────────────────────────────────────────
/*-
 *  zizmor checks the workflows for security problems, such as an action
 *  named by a tag its owner can move, or a permission given to a job
 *  that does not use it. Only a finding of high severity fails, as in
 *  `npm run lint`. crypto-price-fetchers' `run-zizmor` runs zizmor from
 *  its official release, checked against the SHA-256 it pins, and keeps
 *  it in node_modules/.cache/zizmor/ from the first run.
 */
const zizmorRun = run(bin("run-zizmor"), ["--min-severity", "high", "."]);
fs.writeFileSync(
  path.join(TXT_DIR, "zizmor.txt"),
  zizmorRun.stdout + zizmorRun.stderr,
);

// ── Security: npm audit ───────────────────────────────────────────────────
// Two runs, because what gates and what is worth reading differ.
//
// The gate gets --omit=dev: it asks whether the tree that SHIPS carries a
// high advisory, which is the tree that runs beside an unlocked wallet. A
// dev-only advisory in the lint tooling is a different risk — it is
// reached through glob patterns this repo writes, not through anything an
// attacker supplies — and it can be unfixable through no fault of ours.
// `braces` is exactly that today: the newest published version is the
// vulnerable one, and the newest `micromatch` pins it, so every tool that
// globs carries it. Gating on it would mean a permanently red gate with no
// action available, which trains people to ignore the gate.
// --audit-level=high keeps moderate advisories from failing either run,
// as it always has.
//
// The report keeps everything, dev included, so the advisories that are
// not gated are still read rather than forgotten. See
// docs/claude/CLAUDE-SECURITY.md § "Advisories with no fix available".
const npmAuditRun = run("npm", [
  "audit",
  "--audit-level=high",
  "--omit=dev",
  "--json",
]);
const npmAuditFullRun = run("npm", ["audit", "--json"]);
fs.writeFileSync(path.join(RAW_DIR, "npm-audit.json"), npmAuditFullRun.stdout);

// ── Security: zizmor's release ────────────────────────────────────────────
/*-
 *  `npm run audit:zizmor`, which `npm run audit:deps` runs after npm
 *  audit: every archive of the zizmor release run-zizmor pins is
 *  downloaded and checked, with the program in it, against the SHA-256
 *  it pins, and nothing is run.
 */
const zizmorCheckRun = run(bin("run-zizmor"), ["--check"]);
fs.writeFileSync(
  path.join(TXT_DIR, "zizmor-check.txt"),
  zizmorCheckRun.stdout + zizmorCheckRun.stderr,
);

// ── Security: eslint-security rules ───────────────────────────────────────
const securityLintRun = run(bin("eslint"), [
  "-c",
  "eslint-security.config.js",
  /*- Shared list, so the gate CI runs and `npm run audit:security`
   *  cover the same files. */
  ...SECURITY_TARGETS,
  "--max-warnings",
  "0",
  "--format",
  "json",
]);
fs.writeFileSync(
  path.join(RAW_DIR, "security-lint.json"),
  securityLintRun.stdout,
);

fs.writeFileSync(
  path.join(RAW_DIR, "security-lint-config.json"),
  run(bin("eslint"), [
    "-c",
    "eslint-security.config.js",
    "--print-config",
    "src/server.js",
  ]).stdout,
);

// ── Security: secretlint ──────────────────────────────────────────────────
const secretlintRun = run(bin("secretlint"), [
  /*- Shared list, for the same reason. */
  ...SECRET_TARGETS,
  "--format",
  "json",
  "--output",
  path.join(RAW_DIR, "secretlint.json"),
]);
ensureOrWrite(path.join(RAW_DIR, "secretlint.json"), "[]");

// ── Backup production files before tests ──────────────────────────────────
/*-
 *  From the backup to the restore, an interrupt must not end this
 *  process. With no listener, Node exits on SIGINT at once, so the
 *  `finally` below would never run and the operator's files would be
 *  left only in the backup directory. With one, this process survives
 *  the signal, the test run it is waiting on (which receives the same
 *  signal) ends, and the `finally` restores the files before this
 *  process exits.
 *
 *  The test runs are awaited (`runAsync`) rather than run with
 *  `spawnSync`, which blocks the event loop: the listener could not run
 *  until the whole script was done, so a Ctrl+C during the first run
 *  went unnoticed and the second started with the operator's files
 *  still moved out. Awaited, the listener runs at once, and the run
 *  stops after the stage it interrupted.
 */
let interrupted = null;
const onInterrupt = (signal) => {
  interrupted = signal;
};
const INTERRUPTS = ["SIGINT", "SIGTERM", "SIGHUP"];
for (const signal of INTERRUPTS) process.on(signal, onInterrupt);
/*-
 *  Each test process removes its temp folders as it exits, but one
 *  stopped outright (Ctrl+C, kill -9) cannot. Those folders go here,
 *  before the operator's files are moved out for the tests: a folder
 *  that cannot be removed then stops the run with those files still in
 *  place, rather than after they have been moved.
 */
const leftoverFolders = removeLeftoverTestTempFolders();
if (leftoverFolders > 0)
  log.info(
    "[check] Removed %d test folder(s) a stopped run left in %s",
    leftoverFolders,
    os.tmpdir(),
  );
const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "check-backup-"));
log.info("[check] Operator files backed up to %s for the tests", backupDir);
backupProdFiles(backupDir);
wipeRuntimeFiles();

// ── Tests + Coverage ──────────────────────────────────────────────────────
/**
 * Run the config-value tests, then the rest of the suite, and put the
 * operator's files back whatever happens, an interrupt included.
 * Forces --test-reporter=tap so the output is deterministic TAP v14
 * regardless of Node version or TTY state. What the install's folders
 * hold is read before the tests and after them, and every change named.
 * A test run never throws (`runAsync` resolves with its exit status);
 * when a read of the folders or a write of a test report does, the
 * folders are not compared (`folderChanges` null), the error saying why
 * (`folderError`). A stage's status is kept only once its report is
 * written, so a run whose report could not be saved reads as failed, and
 * one whose report was saved keeps its own status.
 * @returns {Promise<{configValuesExit: number|undefined,
 *   testsExit: number, folderChanges: (string[]|null),
 *   folderError: (string|null)}>}
 */
async function runTestStages() {
  let configValuesExit;
  let testsExit;
  let folderChanges = null;
  let folderError = null;
  try {
    const foldersBefore = _KEPT_FOLDERS.map((dir) => folderSnapshot(dir));
    /*-
     *  The shipped config files are checked before any other test. A
     *  value of the wrong type, or outside its range, breaks whatever
     *  reads it, and the rest of the suite would report each of those
     *  breakages as a failure of its own. Run first, these tests name the
     *  cause first, in a report row of their own. The rest of the suite
     *  runs either way, as every other check here does.
     */
    const configRun = await runAsync("node", [
      "--test",
      NO_NODE_WEB_STORAGE,
      TEST_TIMEOUT,
      "--test-reporter=tap",
      "--test-reporter-destination=stdout",
      ...configValueTests(),
    ]);
    fs.writeFileSync(
      path.join(REPORT_DIR, "config-values.tap"),
      configRun.stdout + configRun.stderr,
    );
    configValuesExit = configRun.status;
    if (interrupted !== null) throw new Error(`interrupted by ${interrupted}`);
    const testsRun = await runAsync("node", [
      "--test",
      NO_NODE_WEB_STORAGE,
      TEST_TIMEOUT,
      "--experimental-test-coverage",
      /*-
       *  Browser-side files (src/client/web/js/dashboard-*.js) are covered by their
       *  own test suites that jsdom-drive them.  They are excluded from
       *  the aggregate coverage figure to preserve the existing 80% floor
       *  for src/ (Node-side) code.  Adding them without a dashboard-
       *  focused coverage floor would dilute the src/ signal — a bad
       *  regression on src/ would go unnoticed if the aggregate stayed
       *  above 80% thanks to well-covered dashboard files.  When
       *  dashboard coverage is measured separately (see project
       *  nice-to-haves), we can drop this exclude.
       */
      "--test-coverage-exclude=src/client/web/**",
      /*-
       *  Two reporters for the one run. TAP goes to stdout, captured below
       *  as tests.tap. The lcov report names each branch no test took,
       *  which tests.tap does not, and that is what the files held to 95%
       *  branch coverage are measured with (docs/claude/CLAUDE-TESTING.md
       *  § 95% Coverage Regions). Writing it here keeps it under this
       *  script's backup of the operator's files.
       */
      "--test-reporter=tap",
      "--test-reporter-destination=stdout",
      "--test-reporter=lcov",
      `--test-reporter-destination=${path.join(RAW_DIR, "lcov.info")}`,
      // Every other test: the config values ran above.
      ...listTestFiles().filter((f) => !configValueTests().includes(f)),
    ]);
    fs.writeFileSync(
      path.join(REPORT_DIR, "tests.tap"),
      testsRun.stdout + testsRun.stderr,
    );
    testsExit = testsRun.status;
    folderChanges = _KEPT_FOLDERS.flatMap((dir, i) =>
      snapshotChanges(dir, foldersBefore[i], folderSnapshot(dir)),
    );
  } catch (err) {
    if (testsExit === undefined) testsExit = 1;
    folderError = err.message;
    log.error(
      "[check] Stopped before the install's folders were compared: %s",
      err.message,
    );
  } finally {
    restoreProdFiles(backupDir);
    fs.rmSync(backupDir, { recursive: true, force: true });
    for (const signal of INTERRUPTS) process.off(signal, onInterrupt);
  }
  return { configValuesExit, testsExit, folderChanges, folderError };
}

/**
 * Report the run: every stage's exit code to the aggregator, which
 * prints the summary and writes the PDF, and exit with its verdict. An
 * interrupted run reports nothing and exits 1.
 * @param {{configValuesExit: number|undefined, testsExit: number,
 *   folderChanges: (string[]|null), folderError: (string|null)}} tests
 */
function reportRun({
  configValuesExit,
  testsExit,
  folderChanges,
  folderError,
}) {
  if (interrupted !== null) {
    log.error(
      "[check] Stopped by %s; the operator's files are restored.",
      interrupted,
    );
    process.exit(1);
  }

  // ── Write exit codes + file counts for the aggregator ───────────────────
  const kept = keptFoldersOutcome(folderChanges, folderError);
  const exitCodes = {
    eslint: eslintRun.status,
    stylelint: stylelintRun.status,
    htmlValidate: htmlValidateRun.status,
    markdownlint: markdownlintRun.status,
    prettierJs: prettierJsRun.status,
    prettierJson: prettierJsonRun.status,
    prettierYaml: prettierYamlRun.status,
    actionlint: actionlintRun.status,
    zizmor: zizmorRun.status,
    lintSvg: lintSvgRun.status,
    knip: knipRun.status,
    unusedSrcModules: unusedSrcModulesRun.status,
    openapiSync: openapiSyncRun.status,
    auditDeps: npmAuditRun.status,
    zizmorCheck: zizmorCheckRun.status,
    securityLint: securityLintRun.status,
    secretlint: secretlintRun.status,
    configValues: configValuesExit,
    tests: testsExit,
    keptFolders: kept.exit,
    htmlFileCount,
  };
  fs.writeFileSync(
    path.join(RAW_DIR, "exit-codes.json"),
    JSON.stringify(exitCodes, null, 2) + "\n",
  );
  fs.writeFileSync(
    path.join(RAW_DIR, "kept-folders.json"),
    JSON.stringify(kept.report, null, 2) + "\n",
  );
  if (folderChanges === null)
    log.error(
      "[check] The install's folders were not compared: %s",
      folderError,
    );
  else if (folderChanges.length > 0)
    log.error(
      "[check] The tests changed the install's folders:\n  %s",
      folderChanges.join("\n  "),
    );

  // ── Aggregate + print summary + write PDF ───────────────────────────────
  const aggregator = run("node", ["scripts/check-report.js"], {
    stdio: "inherit",
  });
  process.exit(aggregator.status);
}

runTestStages().then(reportRun);

// ── Helpers ───────────────────────────────────────────────────────────────

/** List src/client/web/*.html paths for html-validate. */
function listPublicHtmlFiles() {
  const web = path.join("src", "client", "web");
  return fs
    .readdirSync(web)
    .filter((f) => f.endsWith(".html"))
    .map((f) => path.join(web, f));
}

/** List .github/workflows/*.yml paths for actionlint. */
function listWorkflowFiles() {
  const dir = path.join(".github", "workflows");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))
    .map((f) => path.join(dir, f));
}

/**
 * The tests that check the shipped config files themselves, `.env.example`
 * among them, which run before every other test.
 *
 * A function rather than a module-level `const` for the same reason as
 * `listTestFiles` below: the tests block calls it from far above here.
 * The paths are as `listTestFiles` spells them, so the main run can
 * leave them out by comparing strings.
 *
 * @returns {string[]}
 */
function configValueTests() {
  return [
    path.join("test", "setting-bounds.test.js"),
    path.join("test", "shipped-config-values.test.js"),
    path.join("test", "shipped-env-example-values.test.js"),
  ];
}

/**
 * List every *.test.js path for node --test, across all suite dirs.
 *
 * The directory list is local, not a module-level `const`: this
 * function is called from the top-level tests block far ABOVE this
 * declaration, so a `const` here would sit in the temporal dead zone
 * and throw `ReferenceError` at call time — which surfaced as a silent
 * "0/0 tests passed" because the caller catches and logs.
 *
 * Kept in lockstep with the `test` script in package.json: `npm run
 * check` must execute the same set, or a suite can pass one gate while
 * never running in the other.  `util/test/` is included so
 * util/ is covered — and counted toward the coverage floor — on the
 * same footing as src/lib/.
 */
function listTestFiles() {
  const dirs = [
    "test",
    "test/eslint-rules",
    "test/stylelint-rules",
    "util/test",
  ];
  const out = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith(".test.js")) out.push(path.join(dir, f));
    }
  }
  return out;
}

/** Copy every operator-state file in app-config/user-configurable/,
 *  app-data/, app-data/scan-cache/ and the ledgers' folder inside it
 *  (except each dir's tracked README.md) to `backup`.  Operator-state
 *  contents are protected on the same footing as `.env`: tests must not
 *  silently destroy them. */
function backupProdFiles(backup) {
  for (const dir of _OPERATOR_STATE_DIRS) {
    /*-
     *  A folder the install does not have yet gets no copy, so the
     *  restore makes none either: the ledgers' folder is made by the
     *  first scan, and a run of the tests must not make it first.
     */
    if (!fs.existsSync(dir)) continue;
    fs.mkdirSync(path.join(backup, dir), { recursive: true });
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (_IS_README(entry.name)) continue;
      fs.copyFileSync(
        path.join(dir, entry.name),
        path.join(backup, dir, entry.name),
      );
    }
  }
}

/** Delete operator-state files (app-config/user-configurable/,
 *  app-data/, app-data/scan-cache/ and the ledgers' folder inside it,
 *  except each dir's README.md) so tests see vanilla state. */
function wipeRuntimeFiles() {
  for (const dir of _OPERATOR_STATE_DIRS) {
    _wipeDir(dir, _IS_README);
  }
}

/*- Delete files in `dir` matching `keep` predicate (entries where
 *  `keep(name)` returns true are skipped).  No-op if dir missing. */
function _wipeDir(dir, keep) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (keep && keep(entry.name)) continue;
    fs.unlinkSync(path.join(dir, entry.name));
  }
}

/*- Copy every file from `srcDir` to `dstDir` (creating dstDir).  Skip
 *  non-files; skip entries failing `accept(name)` when supplied. */
function _restoreDir(srcDir, dstDir, accept) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (accept && !accept(entry.name)) continue;
    fs.copyFileSync(
      path.join(srcDir, entry.name),
      path.join(dstDir, entry.name),
    );
  }
}

/** Restore operator-state directories (app-config/user-configurable/,
 *  app-data/, app-data/scan-cache/ and the ledgers' folder inside it)
 *  from `backup`. */
function restoreProdFiles(backup) {
  // Wipe any test-created runtime files, then copy originals back.
  for (const dir of _OPERATOR_STATE_DIRS) {
    _wipeDir(dir, _IS_README);
    _restoreDir(path.join(backup, dir), dir);
  }
}
