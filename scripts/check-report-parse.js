/**
 * @file scripts/check-report-parse.js
 * @description
 * Pure parsers for raw tool outputs written by scripts/check.js into
 * test/report-artifacts/raw-data/. Every parser is a small function that
 * takes the already-loaded JSON or text and returns a plain object of the
 * shape used by the aggregator in check-report.js. Kept separate from the
 * orchestrator so the parsers stay trivial to test in isolation.
 */

"use strict";

/**
 * Parse ESLint `--format json-with-metadata` output.
 * Works with the v10 shape `{ results, metadata: { rulesMeta } }` and a
 * plain array of results.
 * @param {object|Array|null} json
 * @returns {{ files:number, errors:number, warnings:number, rules:number, fixable:number }}
 */
function parseEslint(json) {
  if (!json) return { files: 0, errors: 0, warnings: 0, rules: 0, fixable: 0 };
  const results = Array.isArray(json) ? json : json.results || [];
  const meta = (!Array.isArray(json) && json.metadata) || {};
  const rules = meta.rulesMeta ? Object.keys(meta.rulesMeta).length : 0;
  let errors = 0;
  let warnings = 0;
  let fixable = 0;
  for (const r of results) {
    errors += r.errorCount || 0;
    warnings += r.warningCount || 0;
    fixable += (r.fixableErrorCount || 0) + (r.fixableWarningCount || 0);
  }
  return { files: results.length, errors, warnings, rules, fixable };
}

/**
 * Parse the ESLint `TIMING=1` slowest-rules table emitted on stderr.
 * Returns up to the top 5 slowest rules (already pre-sorted by ESLint).
 * @param {string} txt  Raw TIMING capture.
 * @returns {Array<{rule:string, ms:number, pct:number}>}
 */
function parseEslintTiming(txt) {
  if (!txt) return [];
  const out = [];
  for (const line of txt.split("\n")) {
    const m = line.match(/^([\w/@.-]+)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)%/);
    if (m) {
      out.push({
        rule: m[1],
        ms: parseFloat(m[2]),
        pct: parseFloat(m[3]),
      });
    }
  }
  return out.slice(0, 5);
}

/**
 * Parse stylelint `--formatter json` output (array of file results).
 * @param {Array|null} json
 * @returns {{ files:number, errors:number, warnings:number }}
 */
function parseStylelint(json) {
  if (!Array.isArray(json)) return { files: 0, errors: 0, warnings: 0 };
  let errors = 0;
  let warnings = 0;
  for (const r of json) {
    for (const w of r.warnings || []) {
      if (w.severity === "error") errors++;
      else warnings++;
    }
  }
  return { files: json.length, errors, warnings };
}

/**
 * Parse html-validate `-f json` output.
 * @param {object|Array|null} json
 * @returns {{ files:number, errors:number, warnings:number }}
 */
function parseHtmlValidate(json) {
  if (!json) return { files: 0, errors: 0, warnings: 0 };
  const results = Array.isArray(json) ? json : json.results || [];
  let errors = 0;
  let warnings = 0;
  for (const r of results) {
    errors += r.errorCount || 0;
    warnings += r.warningCount || 0;
  }
  return { files: results.length, errors, warnings };
}

/**
 * Parse markdownlint-cli2 text output. It has no native JSON reporter, so
 * we count lines matching the standard violation format.
 * @param {string} txt
 * @returns {{ errors:number, firstLines:string[] }}
 */
function parseMarkdownlintText(txt) {
  if (!txt) return { errors: 0, firstLines: [] };
  const lines = txt.split("\n").filter(Boolean);
  const violations = lines.filter((l) => /MD\d{3}\//.test(l));
  return {
    errors: violations.length,
    firstLines: violations.slice(0, 5),
  };
}

/*-
 * Parse Prettier --check stdout/stderr. Prettier prints one
 * `[warn] <path>` line per file that needs formatting plus a summary
 * "[warn] Code style issues found in N files" line. Counts the per-file
 * lines (excluding the summary) so a clean run reports 0 dirty files.
 *
 * Used for both the JSON and YAML Prettier passes — output format is
 * identical regardless of which file extension was scanned.
 *
 * @param {string} txt  Captured stdout+stderr (may be empty when clean).
 * @returns {{ dirty: number, firstLines: string[] }}
 */
function parsePrettierJsonText(txt) {
  if (!txt) return { dirty: 0, firstLines: [] };
  const lines = txt.split("\n").filter(Boolean);
  const fileWarnings = lines.filter(
    (l) => l.startsWith("[warn] ") && !/^\[warn\] Code style issues/.test(l),
  );
  return {
    dirty: fileWarnings.length,
    firstLines: fileWarnings.slice(0, 5),
  };
}

/*-
 * Parse actionlint stdout/stderr. actionlint emits one diagnostic per
 * issue in a "<file>:<line>:<col>: <message> [<rule>]" format, plus
 * sometimes context lines starting with "  |" or arrows. A clean run
 * produces no output at all. Counts only the diagnostic header lines
 * (those matching the file:line:col: pattern) so context lines don't
 * inflate the violation count.
 *
 * @param {string} txt  Captured stdout+stderr (may be empty when clean).
 * @returns {{ errors: number, firstLines: string[] }}
 */
function parseActionlintText(txt) {
  if (!txt) return { errors: 0, firstLines: [] };
  const lines = txt.split("\n").filter(Boolean);
  // Diagnostic header lines look like:
  //   .github/workflows/ci.yml:42:9: <message> [<rule>]
  const diagnostics = lines.filter((l) => /^[^:]+:\d+:\d+:\s/.test(l));
  return {
    errors: diagnostics.length,
    firstLines: diagnostics.slice(0, 5),
  };
}

/**
 * Parse zizmor's output, as crypto-price-fetchers' `run-zizmor` prints it.
 * zizmor, a checker of GitHub Actions workflows for security problems,
 * prints each finding it reports on a header line naming the finding's
 * level and audit, `error[unpinned-uses]: unpinned action reference`,
 * then lines that show where it is, and ends with a line of totals whose
 * count takes in the findings it ignored and suppressed too. So the
 * findings are counted by their header lines. The last line is kept for
 * a run that stopped before zizmor reported anything, as when the
 * download of zizmor failed: it says why.
 *
 * @param {string} txt  Captured stdout+stderr.
 * @returns {{ findings: number, firstLines: string[], lastLine: string }}
 *   `lastLine` is "" when there was no output.
 */
function parseZizmorText(txt) {
  if (!txt) return { findings: 0, firstLines: [], lastLine: "" };
  const lines = txt.split("\n").filter((l) => l.trim() !== "");
  const headers = lines.filter((l) => /^[a-z]+\[[a-z0-9-]+\]: /.test(l));
  return {
    findings: headers.length,
    firstLines: headers.slice(0, 5),
    lastLine: lines.length === 0 ? "" : lines[lines.length - 1].trim(),
  };
}

/**
 * Parse the output of `run-zizmor --check`, which downloads every archive
 * of the zizmor release crypto-price-fetchers pins and checks it, and the
 * program in it, against the SHA-256 it pins. It prints one line: that
 * they match, or what failed.
 *
 * @param {string} txt  Captured stdout+stderr.
 * @returns {{ line: string }}  Its last line, or "no output".
 */
function parseZizmorCheckText(txt) {
  if (!txt) return { line: "no output" };
  const lines = txt.split("\n").filter((l) => l.trim() !== "");
  return {
    line: lines.length === 0 ? "no output" : lines[lines.length - 1].trim(),
  };
}

/**
 * Count the active rules in a resolved-config dump from either
 * `eslint --print-config` or `stylelint --print-config`. Both tools emit
 * a JSON object whose `rules` key is a map of rule-name → settings; a
 * simple Object.keys() over that map is the accurate rule count after
 * all plugins and extends have been merged.
 *
 * `eslint.json` and `stylelint.json` (the regular lint output) cannot be
 * used for this — their `metadata.rulesMeta` only includes rules that
 * actually fired during the run, so a clean lint pass shows 0 rules.
 * @param {object|null} json  Parsed `*-config.json` dump.
 * @returns {number|null}  Rule count, or null if unavailable.
 */
function parseConfigRuleCount(json) {
  if (!json || typeof json !== "object" || !json.rules) return null;
  return Object.keys(json.rules).length;
}

/**
 * Why npm audit produced no severity counts.
 *
 * npm reports a failed run as an `error` object — `{ code, summary,
 * detail }` — or occasionally as a bare string. Both are turned into one
 * short line for the report, because the alternative the caller has is
 * to say nothing, and saying nothing is how "could not check" comes to
 * read as "nothing to report".
 *
 * @param {object} json  Parsed npm audit output.
 * @returns {string} A reason, never empty.
 */
function _npmAuditFailureReason(json) {
  const e = json.error;
  if (typeof e === "string" && e !== "") return e;
  if (e !== undefined && e !== null && typeof e === "object") {
    const code = typeof e.code === "string" ? e.code : "";
    const text =
      (typeof e.summary === "string" && e.summary !== "" && e.summary) ||
      (typeof e.detail === "string" && e.detail !== "" && e.detail) ||
      "";
    if (code !== "" && text !== "") return `${code}: ${text}`;
    if (code !== "") return code;
    if (text !== "") return text;
  }
  return "no severity data in npm's output";
}

/**
 * Parse npm audit `--json` output.
 *
 * Distinguishes "audited, found nothing" from "did not audit". A run that
 * completed ALWAYS carries `metadata.vulnerabilities`, so its absence
 * means npm never reached the advisory service — a registry outage, a
 * network failure, a malformed tree. Totalled alike, both would read
 * zero, and a caller rendering that total would say "0 advisories" over
 * a failed run: the reassuring reading of the one situation where
 * nothing is known.
 *
 * `ok` distinguishes them. The exit status still decides pass/fail, so
 * an unreachable service fails the check either way — this only governs
 * what the failure is allowed to claim.
 *
 * @param {object|null} json
 * @returns {{ ok:boolean, reason:string|null, total:number,
 *   bySeverity:object }}
 */
function parseNpmAudit(json) {
  if (!json)
    return {
      ok: false,
      reason: "npm audit produced no output",
      total: 0,
      bySeverity: {},
    };
  const meta = json.metadata && json.metadata.vulnerabilities;
  if (meta === undefined || meta === null)
    return {
      ok: false,
      reason: _npmAuditFailureReason(json),
      total: 0,
      bySeverity: {},
    };
  const total = ["info", "low", "moderate", "high", "critical"].reduce(
    (a, k) => a + (meta[k] || 0),
    0,
  );
  return { ok: true, reason: null, total, bySeverity: meta };
}

/**
 * Parse secretlint `--format json` output (array of file results each with
 * a messages[] array of findings).
 * @param {Array|null} json
 * @returns {{ files:number, findings:number }}
 */
function parseSecretlint(json) {
  if (!Array.isArray(json)) return { files: 0, findings: 0 };
  let findings = 0;
  for (const r of json) findings += (r.messages || []).length;
  return { files: json.length, findings };
}

/**
 * Parse node:test TAP v14 output.
 * Extracts top-level totals, per-test durations, failure messages, and the
 * coverage block printed as `# ----` comments at the end of the file.
 *
 * Each `ok N - name` line is followed by a YAML block that includes both
 * `duration_ms:` and `type: 'test'` or `type: 'suite'`. We include only
 * `type: 'test'` entries in the slowest list so the list is actual leaf
 * tests, not parent suites whose duration is the sum of their children.
 * @param {string} txt
 * @returns {object}
 */
function parseTapTests(txt) {
  if (!txt) return _emptyTap();
  const lines = txt.split("\n");
  const totals = {};
  const tests = [];
  const failures = [];
  let current = null;
  for (const line of lines) {
    const tot = line.match(
      /^# (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) ([\d.]+)/,
    );
    if (tot) {
      totals[tot[1]] = parseFloat(tot[2]);
      continue;
    }
    // eslint-disable-next-line security/detect-unsafe-regex -- Safe: input is deterministic TAP v14 from node --test
    const tm = line.match(/^(\s*)(ok|not ok) \d+ - (.+?)(?:\s*#.*)?$/);
    if (tm) {
      current = {
        name: tm[3],
        pass: tm[2] === "ok",
        duration: 0,
        type: null,
        indent: tm[1].length,
      };
      tests.push(current);
      if (!current.pass) failures.push(current);
      continue;
    }
    if (current) {
      const dm = line.match(/^\s*duration_ms:\s*([\d.]+)/);
      if (dm && current.duration === 0) {
        current.duration = parseFloat(dm[1]);
      }
      const typeMatch = line.match(/^\s*type:\s*'?(\w+)'?/);
      if (typeMatch && !current.type) current.type = typeMatch[1];
    }
  }
  const leafTests = tests.filter((t) => t.type === "test");
  const slowest = [...leafTests]
    .sort((a, b) => b.duration - a.duration)
    .slice(0, 5);
  const leafFailures = failures.filter(
    (f) => f.type === "test" || f.type === null,
  );
  return {
    tests: totals.tests || 0,
    pass: totals.pass || 0,
    fail: totals.fail || 0,
    suites: totals.suites || 0,
    duration: totals.duration_ms || 0,
    coverage: _parseCoverageLine(lines),
    slowest,
    failures: leafFailures.slice(0, 10),
  };
}

function _emptyTap() {
  return {
    tests: 0,
    pass: 0,
    fail: 0,
    suites: 0,
    duration: 0,
    coverage: null,
    slowest: [],
    failures: [],
  };
}

function _parseCoverageLine(lines) {
  // Look for the actual coverage summary row, not an arbitrary line that
  // happens to mention "all files" (e.g. a test name in Subtest output).
  // The row looks like: `# all files         |  85.42 |    70.10 |   90.00 |`
  for (const line of lines) {
    const m = line.match(/^#\s*all files\s*\|\s*([\d.]+)/);
    if (m) return parseFloat(m[1]);
  }
  return null;
}

module.exports = {
  parseEslint,
  parseEslintTiming,
  parseStylelint,
  parseHtmlValidate,
  parseMarkdownlintText,
  parsePrettierJsonText,
  parseActionlintText,
  parseZizmorText,
  parseZizmorCheckText,
  parseNpmAudit,
  parseSecretlint,
  parseTapTests,
  parseConfigRuleCount,
};
