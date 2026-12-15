#!/usr/bin/env node
/**
 * @file scripts/check-report.js
 * @description
 * Aggregator invoked at the end of scripts/check.js. Reads all raw tool
 * outputs from test/report-artifacts/raw-data/ plus the text captures in
 * test/report-artifacts/text-reports/, parses them via
 * check-report-parse.js, prints a colored terminal summary (cli-table3),
 * writes summary.txt + tests-summary.txt + summary.md into text-reports/,
 * and renders the unified PDF via check-report-pdf.js.
 *
 * `summary.md` is GitHub-flavored markdown for `$GITHUB_STEP_SUMMARY` —
 * CI appends it so the rollup renders inline on every workflow run page.
 *
 * Exit code is 0 only when every check is green — scripts/check.js
 * propagates this for GitHub CI. Safe to rerun without re-running any
 * tools: reads only the previously-captured files.
 *
 * See "Check Report Artifacts" in docs/engineering.md for the full
 * layout and regeneration workflow.
 */

"use strict";

const { log } = require("../src/lib/log");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const Table = require("cli-table3");
const P = require("./check-report-parse");
const { renderPdf } = require("./check-report-pdf");
const { renderMarkdown } = require("./check-report-md");

const REPORT_DIR = path.join("test", "report-artifacts");
const RAW_DIR = path.join(REPORT_DIR, "raw-data");
const TXT_DIR = path.join(REPORT_DIR, "text-reports");

const _GREEN = "\x1b[1;32m";
const _RED = "\x1b[1;31m";
const _DIM = "\x1b[2m";
const _CYAN = "\x1b[36m";
const _RESET = "\x1b[0m";

/**
 * Safely read a JSON file from raw-data/. Returns null on any failure so
 * parsers can handle missing inputs gracefully.
 * @param {string} name  File name inside raw-data/
 */
function _readJson(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(RAW_DIR, name), "utf8"));
  } catch {
    return null;
  }
}

function _readText(relPath) {
  try {
    return fs.readFileSync(path.join(REPORT_DIR, relPath), "utf8");
  } catch {
    return "";
  }
}

function _readTextReport(name) {
  try {
    return fs.readFileSync(path.join(TXT_DIR, name), "utf8");
  } catch {
    return "";
  }
}

function _gitInfo() {
  const safe = (cmd) => {
    try {
      return execSync(cmd, { encoding: "utf8" }).trim();
    } catch {
      return "unknown";
    }
  };
  return {
    branch: safe("git rev-parse --abbrev-ref HEAD"),
    sha: safe("git rev-parse --short HEAD"),
  };
}

/**
 * Summarise the dead-file result for the overview table.
 *
 * Its own function rather than a ternary inside `loadResults`, which
 * sits near the complexity ceiling: one more branch there costs a lint
 * error, and the rule is to extract rather than compress.
 *
 * @param {{files?: string[]}} knip  knip's `--include files` JSON.
 * @returns {string}  One line, naming up to three offenders.
 */
function _knipDetail(knip) {
  const files = knip.files || [];
  if (files.length === 0) return "0 unused files, every entry point declared";
  const shown = files.slice(0, 3).join(", ");
  const more = files.length > 3 ? ` (+${files.length - 3} more)` : "";
  return `${files.length} unused file(s): ${shown}${more}`;
}

/**
 * The Folders kept row: whether the tests left the install's folders as
 * they found them, and the first change when they did not, from the
 * report scripts/check.js wrote (scripts/_kept-folders.js). Green only for
 * folders compared and unchanged. Folders it could not compare, as when a
 * read of them or a write of a test report failed, read as not compared,
 * with the error that stopped it, never as untouched. Its own function,
 * as `_unusedSrcModulesResult` is, to keep `loadResults` under the
 * complexity ceiling.
 * @param {{changes: (string[]|null), error: (string|null)}|null} report
 *   kept-folders.json, null when it could not be read.
 * @returns {{ok: boolean, detail: string}}
 */
function _keptFoldersCheck(report) {
  if (report === null) return { ok: false, detail: "report missing" };
  if (report.changes === null) {
    const why =
      report.error === null || report.error === undefined
        ? "no reason recorded"
        : report.error;
    return { ok: false, detail: `not compared: ${why}` };
  }
  if (report.changes.length === 0)
    return {
      ok: true,
      detail: "shipped settings, user-configurable/ and app-data/ untouched",
    };
  return {
    ok: false,
    detail: `${report.changes.length} change(s), first: ${report.changes[0]}`,
  };
}

/**
 * The unused-module check's result (scripts/check-unused-src-modules.js),
 * or a result saying it did not run when its file is missing or not
 * JSON. Its own function, as `_knipDetail` is, to keep `loadResults`
 * under the complexity ceiling.
 * @returns {{ok: boolean, entryPoints: number, modules: number,
 *   unused: string[], error?: string}}
 */
function _unusedSrcModulesResult() {
  const result = _readJson("unused-src-modules.json");
  if (result !== null) return result;
  return {
    ok: false,
    entryPoints: 0,
    modules: 0,
    unused: [],
    error: "report missing",
  };
}

/**
 * Summarise the unused-module result for the overview table.
 * @param {{entryPoints: number, modules: number, unused: string[],
 *   error?: string}} result
 * @returns {string}  One line, naming up to three modules.
 */
function _unusedSrcModulesDetail(result) {
  if (result.error !== undefined) return `did not run: ${result.error}`;
  const unused = result.unused;
  if (unused.length === 0)
    return `0 unused, ${result.modules} modules reached from ${result.entryPoints} entry points`;
  const shown = unused.slice(0, 3).join(", ");
  const more = unused.length > 3 ? ` (+${unused.length - 3} more)` : "";
  return `${unused.length} unused module(s): ${shown}${more}`;
}

/**
 * Summarise zizmor's run on the workflows for the overview table: the
 * findings of high severity it reported, or, for a run that failed with
 * none reported, its last line, which says why, as a download of zizmor
 * that failed. Its own function, as `_knipDetail` is, to keep
 * `loadResults` under the complexity ceiling.
 * @param {{findings: number, lastLine: string}} zizmor  parseZizmorText's
 *   result.
 * @param {number|undefined} exit  run-zizmor's exit code, undefined when
 *   exit-codes.json holds none.
 * @returns {string}
 */
function _zizmorDetail(zizmor, exit) {
  if (zizmor.findings > 0)
    return `${zizmor.findings} finding(s) of high severity`;
  if (exit === 0) return "0 findings of high severity, workflows clean";
  return `failed: ${zizmor.lastLine === "" ? "no output" : zizmor.lastLine}`;
}

/**
 * Load and parse all captured raw outputs into a single results object.
 * @returns {object}
 */
function loadResults() {
  const exitCodes = _readJson("exit-codes.json") || {};
  const keptFoldersReport = _readJson("kept-folders.json");
  const eslint = P.parseEslint(_readJson("eslint.json"));
  const eslintTiming = P.parseEslintTiming(
    _readTextReport("eslint-timing.txt"),
  );
  const stylelint = P.parseStylelint(_readJson("stylelint.json"));
  const htmlValidate = P.parseHtmlValidate(_readJson("html-validate.json"));
  /*-
   *  html-validate's json reporter omits clean files, so use the count
   *  captured by check.js from the glob instead of the parsed
   *  results[].length.
   */
  if (exitCodes.htmlFileCount !== undefined) {
    htmlValidate.files = exitCodes.htmlFileCount;
  }
  const markdownlint = P.parseMarkdownlintText(
    _readTextReport("markdownlint.txt"),
  );
  const prettierJs = P.parsePrettierJsonText(
    _readTextReport("prettier-js.txt"),
  );
  const prettierJson = P.parsePrettierJsonText(
    _readTextReport("prettier-json.txt"),
  );
  const prettierYaml = P.parsePrettierJsonText(
    _readTextReport("prettier-yaml.txt"),
  );
  const actionlint = P.parseActionlintText(_readTextReport("actionlint.txt"));
  const zizmor = P.parseZizmorText(_readTextReport("zizmor.txt"));
  /*- Two output shapes, one line each: "N file(s) OK" on success and
   *  "N error(s) across M file(s)" on failure. */
  const lintSvg = _readJson("lint-svg.json") || {
    ok: false,
    files: 0,
    errors: 0,
  };
  /*- knip's own JSON reporter, restricted to the `files` issue type:
   *  `{ files: [...], issues: [...] }`.  A missing or crashed run reads
   *  as no findings, and the exit code is what decides pass/fail. */
  const knip = _readJson("knip.json") || { files: [] };
  const unusedSrcModules = _unusedSrcModulesResult();
  /*- The checker emits its own JSON, so there is nothing to parse —
   *  just a shape to fall back to when the file is missing. */
  const openapiSync = _readJson("openapi-sync.json") || {
    ok: false,
    problems: ["report missing"],
    routeCount: 0,
    configKeyCount: 0,
    uiSettingCount: 0,
  };
  const npmAudit = P.parseNpmAudit(_readJson("npm-audit.json"));
  const zizmorCheck = P.parseZizmorCheckText(
    _readTextReport("zizmor-check.txt"),
  );
  const securityLintRaw = _readJson("security-lint.json");
  const securityLint = P.parseEslint(securityLintRaw);
  const secretlint = P.parseSecretlint(_readJson("secretlint.json"));
  // The shipped config values, tested before the rest of the suite.
  const configTests = P.parseTapTests(_readText("config-values.tap"));
  const tests = P.parseTapTests(_readText("tests.tap"));

  /*-
   *  Rule counts from --print-config dumps. eslint.json, stylelint.json,
   *  and security-lint.json only know about rules that fired; for the
   *  true "rules loaded" count we read the resolved-config dumps that
   *  check.js captures alongside the regular lint output. html-validate
   *  and markdownlint don't have an equivalent, so their rule counts stay
   *  null → rendered as "—".
   */
  const eslintRules = P.parseConfigRuleCount(_readJson("eslint-config.json"));
  const stylelintRules = P.parseConfigRuleCount(
    _readJson("stylelint-config.json"),
  );
  const securityLintRules = P.parseConfigRuleCount(
    _readJson("security-lint-config.json"),
  );
  if (eslintRules !== null) eslint.rules = eslintRules;
  stylelint.rules = stylelintRules;
  if (securityLintRules !== null) securityLint.rules = securityLintRules;
  htmlValidate.rules = null;
  markdownlint.rules = null;

  const minCoverage = 80;
  const coverageOk = tests.coverage !== null && tests.coverage >= minCoverage;

  // Format a rule count as "N rules" or "— rules" so every detail string
  // reads identically whether the count is known or not.
  const _rulesFrag = (n) =>
    n === null || n === undefined ? "— rules" : `${n} rules`;

  const checks = {
    eslint: {
      ok: exitCodes.eslint === 0,
      detail: `${eslint.errors} err, ${eslint.warnings} warn, ${eslint.files} files, ${_rulesFrag(eslint.rules)}`,
    },
    stylelint: {
      ok: exitCodes.stylelint === 0,
      detail: `${stylelint.errors} err, ${stylelint.warnings} warn, ${stylelint.files} files, ${_rulesFrag(stylelint.rules)}`,
    },
    htmlValidate: {
      ok: exitCodes.htmlValidate === 0,
      detail: `${htmlValidate.errors} err, ${htmlValidate.warnings} warn, ${htmlValidate.files} files, ${_rulesFrag(htmlValidate.rules)}`,
    },
    markdownlint: {
      ok: exitCodes.markdownlint === 0,
      detail: `${markdownlint.errors} violations, ${_rulesFrag(markdownlint.rules)}`,
    },
    prettierJs: {
      ok: exitCodes.prettierJs === 0,
      detail:
        prettierJs.dirty === 0
          ? `0 violations, formatting clean`
          : `${prettierJs.dirty} files need formatting` +
            " — run `npm run format`",
    },
    prettierJson: {
      ok: exitCodes.prettierJson === 0,
      detail:
        prettierJson.dirty === 0
          ? `0 violations, formatting clean`
          : `${prettierJson.dirty} files need formatting — run \`npm run lint:fix\``,
    },
    prettierYaml: {
      ok: exitCodes.prettierYaml === 0,
      detail:
        prettierYaml.dirty === 0
          ? `0 violations, formatting clean`
          : `${prettierYaml.dirty} files need formatting — run \`npm run lint:fix\``,
    },
    lintSvg: {
      ok: exitCodes.lintSvg === 0,
      detail:
        lintSvg.errors === 0
          ? `0 err, ${lintSvg.files} files, icon policy clean`
          : `${lintSvg.errors} err across ${lintSvg.files} files`,
    },
    knip: { ok: exitCodes.knip === 0, detail: _knipDetail(knip) },
    unusedSrcModules: {
      ok: exitCodes.unusedSrcModules === 0,
      detail: _unusedSrcModulesDetail(unusedSrcModules),
    },
    openapiSync: {
      ok: exitCodes.openapiSync === 0,
      detail: openapiSync.ok
        ? `in sync, ${openapiSync.routeCount} routes, ${openapiSync.configKeyCount} config keys, ${openapiSync.uiSettingCount} dashboard settings`
        : `${openapiSync.problems.length} mismatch(es) vs docs/openapi.json`,
    },
    actionlint: {
      ok: exitCodes.actionlint === 0,
      detail:
        actionlint.errors === 0
          ? `0 violations, workflows clean`
          : `${actionlint.errors} workflow issues`,
    },
    zizmor: {
      ok: exitCodes.zizmor === 0,
      detail: _zizmorDetail(zizmor, exitCodes.zizmor),
    },
    configValues: {
      ok: exitCodes.configValues === 0,
      detail: `${configTests.pass}/${configTests.tests} passed, run first`,
    },
    tests: {
      ok: exitCodes.tests === 0,
      detail:
        `${tests.pass}/${tests.tests} passed, ${tests.suites} suites, ` +
        `${(tests.duration / 1000).toFixed(1)}s`,
    },
    keptFolders: _keptFoldersCheck(keptFoldersReport),
    coverage: {
      ok: coverageOk,
      detail:
        tests.coverage !== null
          ? `${tests.coverage.toFixed(1)}% lines (min ${minCoverage}%)`
          : "unavailable",
    },
    npmAudit: {
      ok: exitCodes.auditDeps === 0,
      /*- A run that never reached the advisory service reports its
       *  reason, not a count. Zero advisories and zero knowledge print
       *  identically otherwise, and the check is red in both cases —
       *  leaving the count as the only thing distinguishing them. */
      detail: npmAudit.ok
        ? `${npmAudit.total} advisories`
        : `DID NOT RUN — ${npmAudit.reason}`,
    },
    zizmorCheck: { ok: exitCodes.zizmorCheck === 0, detail: zizmorCheck.line },
    securityLint: {
      ok: exitCodes.securityLint === 0,
      detail: `${securityLint.errors} err, ${_rulesFrag(securityLint.rules)}, ${securityLint.files} files`,
    },
    secretlint: {
      ok: exitCodes.secretlint === 0,
      detail: `${secretlint.findings} findings, ${secretlint.files} files`,
    },
  };

  const ok = Object.values(checks).every((c) => c.ok);
  const overviewRows = [
    { name: "ESLint (JS)", ...checks.eslint },
    { name: "stylelint (CSS)", ...checks.stylelint },
    { name: "html-validate", ...checks.htmlValidate },
    { name: "markdownlint", ...checks.markdownlint },
    { name: "Prettier (JS)", ...checks.prettierJs },
    { name: "Prettier (JSON)", ...checks.prettierJson },
    { name: "Prettier (YAML)", ...checks.prettierYaml },
    { name: "actionlint", ...checks.actionlint },
    { name: "zizmor", ...checks.zizmor },
    { name: "lint-svg", ...checks.lintSvg },
    { name: "knip (files)", ...checks.knip },
    { name: "unused-src-modules", ...checks.unusedSrcModules },
    { name: "openapi-sync", ...checks.openapiSync },
    { name: "Config values", ...checks.configValues },
    { name: "Tests", ...checks.tests },
    { name: "Folders kept", ...checks.keptFolders },
    { name: "Coverage", ...checks.coverage },
    { name: "npm audit", ...checks.npmAudit },
    { name: "zizmor --check", ...checks.zizmorCheck },
    { name: "security-lint", ...checks.securityLint },
    { name: "secretlint", ...checks.secretlint },
  ];

  const git = _gitInfo();
  return {
    ok,
    generatedAt:
      new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC",
    gitBranch: git.branch,
    gitSha: git.sha,
    nodeVersion: process.version,
    platform: `${process.platform} ${process.arch}`,
    eslint,
    eslintTiming,
    stylelint,
    htmlValidate,
    markdownlint,
    prettierJs,
    prettierJson,
    prettierYaml,
    actionlint,
    zizmor,
    lintSvg,
    knip,
    unusedSrcModules,
    openapiSync,
    npmAudit,
    zizmorCheck,
    securityLint,
    secretlint,
    configTests,
    tests,
    /*-
     *  Every failed test, a config value's first: the failures after it
     *  may be what that wrong value broke. Each report lists this.
     */
    failures: [...configTests.failures, ...tests.failures],
    overviewRows,
  };
}

function renderTerminal(data) {
  const status = data.ok
    ? `${_GREEN}✔ PASS${_RESET}`
    : `${_RED}✘ FAIL${_RESET}`;
  const rule = "━".repeat(60);
  log.info();
  log.info(rule);
  log.info(`  ${status}`);
  log.info(rule);
  log.info();

  const table = new Table({
    head: ["Check", "Result", "Detail"],
    style: { head: ["cyan"], border: ["grey"] },
    colWidths: [20, 10, 60],
    wordWrap: true,
  });
  for (const row of data.overviewRows) {
    const sym = row.ok ? `${_GREEN}✔ pass${_RESET}` : `${_RED}✘ fail${_RESET}`;
    table.push([row.name, sym, `${_DIM}${row.detail}${_RESET}`]);
  }
  log.info(table.toString());

  if (data.eslintTiming.length) {
    log.info();
    log.info(`${_CYAN}Slowest ESLint rules:${_RESET}`);
    for (const t of data.eslintTiming) {
      log.info(
        `  ${t.rule.padEnd(40)} ${t.ms.toFixed(1).padStart(7)} ms   ${t.pct.toFixed(1)}%`,
      );
    }
  }

  if (data.tests.slowest.length) {
    log.info();
    log.info(`${_CYAN}Slowest tests:${_RESET}`);
    for (const t of data.tests.slowest) {
      const name = t.name.length > 50 ? t.name.slice(0, 47) + "..." : t.name;
      log.info(`  ${name.padEnd(50)} ${t.duration.toFixed(1).padStart(8)} ms`);
    }
  }

  if (data.failures.length > 0) {
    log.info();
    log.info(`${_RED}Failures:${_RESET}`);
    for (const f of data.failures) {
      log.info(`  ${_RED}✘${_RESET} ${f.name}`);
    }
  }

  log.info();
  log.info(`${_DIM}Reports: ${REPORT_DIR}/${_RESET}`);
  log.info(`${_DIM}  text-reports/  raw-data/  report.pdf  tests.tap${_RESET}`);
  log.info(`${_DIM}  View PDF:  npm run view-report${_RESET}`);
  log.info();
}

function writeSummaryTxt(data) {
  // Plain-text version (no ANSI colors) suitable for piping into grep/less.
  // cli-table3 colors its borders and headers by default — pass empty style
  // arrays to strip every color code out of the output.
  const table = new Table({
    head: ["Check", "Result", "Detail"],
    colWidths: [20, 8, 60],
    wordWrap: true,
    style: { head: [], border: [] },
  });
  for (const row of data.overviewRows) {
    table.push([row.name, row.ok ? "pass" : "fail", row.detail]);
  }
  const lines = [
    "npm run check — summary",
    `Generated: ${data.generatedAt}`,
    `Branch:    ${data.gitBranch}  ${data.gitSha}`,
    `Node:      ${data.nodeVersion}  ${data.platform}`,
    `Overall:   ${data.ok ? "PASS" : "FAIL"}`,
    "",
    table.toString(),
    "",
  ];
  if (data.eslintTiming.length) {
    lines.push("Slowest ESLint rules:");
    for (const t of data.eslintTiming) {
      lines.push(
        `  ${t.rule.padEnd(40)} ${t.ms.toFixed(1).padStart(7)} ms  ${t.pct.toFixed(1)}%`,
      );
    }
    lines.push("");
  }
  fs.mkdirSync(TXT_DIR, { recursive: true });
  fs.writeFileSync(path.join(TXT_DIR, "summary.txt"), lines.join("\n"));
}

function writeTestsSummaryTxt(data) {
  const t = data.tests;
  const lines = [
    "Tests summary",
    "",
    `Tests:    ${t.pass}/${t.tests} passed (${t.fail} failed)`,
    `Suites:   ${t.suites}`,
    `Duration: ${(t.duration / 1000).toFixed(2)}s`,
    `Coverage: ${t.coverage !== null ? t.coverage.toFixed(2) + "%" : "unavailable"}`,
    "",
  ];
  if (t.slowest.length) {
    lines.push("Slowest tests:");
    for (const s of t.slowest) {
      lines.push(`  ${s.duration.toFixed(1).padStart(8)} ms  ${s.name}`);
    }
    lines.push("");
  }
  if (data.failures.length > 0) {
    lines.push("Failures:");
    for (const f of data.failures) lines.push(`  ✘ ${f.name}`);
    lines.push("");
  }
  fs.mkdirSync(TXT_DIR, { recursive: true });
  fs.writeFileSync(path.join(TXT_DIR, "tests-summary.txt"), lines.join("\n"));
}

/**
 * Write GitHub-flavored markdown rollup to text-reports/summary.md.
 * CI appends this file to $GITHUB_STEP_SUMMARY so the check rollup is
 * rendered inline on every workflow run page.
 */
function writeSummaryMd(data) {
  fs.mkdirSync(TXT_DIR, { recursive: true });
  fs.writeFileSync(path.join(TXT_DIR, "summary.md"), renderMarkdown(data));
}

async function main() {
  if (!fs.existsSync(RAW_DIR)) {
    log.error(
      `[check-report] ${RAW_DIR} not found — run \`npm run check\` first.`,
    );
    process.exit(1);
  }
  const data = loadResults();
  renderTerminal(data);
  writeSummaryTxt(data);
  writeTestsSummaryTxt(data);
  writeSummaryMd(data);
  try {
    await renderPdf(data, path.join(REPORT_DIR, "report.pdf"));
  } catch (err) {
    log.error(`[check-report] PDF render failed: ${err.message}`);
    // Don't fail the whole run just because the PDF couldn't be written —
    // the txt summaries and terminal output are already on disk.
  }
  process.exit(data.ok ? 0 : 1);
}

if (require.main === module) {
  main();
}

module.exports = {
  loadResults,
  renderTerminal,
  writeSummaryTxt,
  writeTestsSummaryTxt,
  writeSummaryMd,
  _keptFoldersCheck, // exported for tests
  _zizmorDetail, // exported for tests
};
