# Code Style and Formatting Rules

Companion to [CLAUDE.md](../../CLAUDE.md). Collects the formatting and lint
rules that are most commonly violated, so they are impossible to miss.

---

## Prettier

- **Prettier is enforced** by `npm run lint`, which the husky pre-commit
  hook runs. A commit with unformatted JS FAILS rather than being silently
  rewritten — run `npm run format` to fix it (`npm run lint:fix` formats
  the json and yaml files, not the JavaScript). The
  file list lives in `scripts/lint-targets.js`, shared by every gate.
- **NEVER add `// prettier-ignore`** directives. They create technical debt
  that must be cleaned up later.
- When Prettier expands code past the 500-line limit, the correct fix is to
  **split the file** into smaller modules — not to suppress Prettier.

## File Size

- Every `src/*.js`, `src/lib/`, `src/bot/`, `src/server/` and `src/client/web/js/dashboard-*.js` file ≤ **500 non-comment lines**; lint holds tests, scripts and `util/` to it too
  (`max-lines` with `skipBlankLines skipComments`).
- When a file grows past 500 lines, **split it** following the existing
  pattern (e.g. `dashboard-data.js` → `dashboard-data-kpi.js`,
  `dashboard-data-status.js`, etc.).
- Split one file at a time. Verify `npm run check` after each split.

## Complexity

- No function with cyclomatic complexity > **17**.
- When a function exceeds 17, extract helpers — do not restructure the
  entire module.

## ESLint / stylelint

- `--max-warnings 0` — warnings are treated as errors.
- **No `eslint-disable` directives** for main lint rules.
- Security lint rules (`9mm/no-number-from-bigint`, `9mm/no-secret-logging`,
  `security/detect-unsafe-regex`, `security/detect-non-literal-regexp`,
  `security/detect-possible-timing-attacks`) may use per-line
  `eslint-disable-next-line` with a documented `-- Safe: <reason>`
  comment. docs/security.md lists each exception in use.
- No `stylelint-disable` directives.
- Never exclude entire files from any lint pass.

## CSS

- All custom CSS classes prefixed with `9mm-pos-mgr-`.
- No inline `style="..."` in HTML (except dynamic JS-set `width` values).
- All styles in external `.css` files — zero inline `<style>` blocks.

## Naming

- EVM addresses use EIP-55 checksummed capitalisation.
- All dollar amounts denominated in USD.
- Log hashes with a space after `=` — write `hash= %s` so the hash is a
  separate word that can be double-click-copied.
- A line that logs an http error logs the reply with it, which says why:
  `its reply: %s` filled by `replyForLog` (src/lib/http-error-reply.js),
  given any key the request carried so it is taken out, or
  `errorWithReply` for an error ethers raised. A message the operator may
  be shown, such as an error a dialog displays, names the status alone.
