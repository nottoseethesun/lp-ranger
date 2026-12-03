# Memory Index

Durable knowledge **not derivable from the code**: the rules for HOW to work (`feedback_*`), loaded every session. Open only what you need.

**State and open items: [PROJECT-STATE.md](PROJECT-STATE.md)**, not auto-loaded. Open it before a status report, audit, release or burn-in write-up, or a change to an area it covers. New `project_*`/`reference_*` pointers go there; `feedback_*` here.

**Resume point:** the hand-off at the top of [PROJECT-STATE.md](PROJECT-STATE.md) ("Resume here", 2026-12-03). Open it first when picking up.

`CLAUDE.md` is the project summary and lists the architecture decisions; their detail is in `docs/claude/CLAUDE-ARCHITECTURE-*.md`, read before work in an area. `private/` is machine-local, `archive/` resolved history. New here? Read [renamed lp ranger](project_renamed_lp_ranger.md) first.

## Workflow, git, CI & testing
- [always build](feedback_always_build.md) — Edited src/client/web/? Run `npm run build`
- [branching](feedback_branching.md) — Never push to main: branch + PR, ONE branch at a time
- [check before push](feedback_check_before_push.md) — Full local check before every push; not again for code that just passed; again when the pass is from an earlier day
- [check both Node versions](feedback_check_both_node_versions.md) — Run the gate under Node 26 too; CI runs 24 and 26
- [ci protocol](feedback_ci_protocol.md) — "Full c.i." = all eight steps, the local merge check and the PR merge included
- [full repo grep](feedback_full_repo_grep.md) — Renames and pattern audits grep the WHOLE repo
- [git workflow](feedback_git_workflow.md) — No push/merge/rebase/delete-branch/release without OK
- [never revert cache-bust stamps](feedback_never_revert_cache_bust_stamps.md) — The `?v=` stamp IS the invalidation; ship it
- [never stash to compare](feedback_never_stash_to_compare.md) — Never `git stash`; read another ref with `git show` or `git diff`
- [no separate checkout](feedback_no_separate_checkout.md) — Never change the workflow on my own; no worktree or second copy unless asked; the c.i. runs only from the main copy, also while a clone exists
- [never pattern-kill](feedback_never_pattern_kill.md) — pkill -f kills the caller; kill by port
- [no flaky push](feedback_no_flaky_push.md) — Fix flaky tests before CI sees them
- [tests use a free port](feedback_tests_use_a_free_port.md) — A listening test takes `freePort()`, never a fixed port; don't ask
- [no test runs a destructive command](feedback_no_test_runs_a_destructive_command.md) — Seams and source checks; check what a test runs before a proof breaks a guard
- [no npx](feedback_no_npx.md) — Never npx; check package.json first
- [Edit tool, not python](feedback_edit_tool_not_python.md) — Patch with Edit/Write, never python3 or sed
- [npm script 100-char threshold](feedback_npm_script_100_char_threshold.md) — Inline npm commands over 100 chars move to scripts/
- [one lint target list](feedback_one_lint_target_list.md) — File lists live only in scripts/lint-targets.js
- [Prettier only JS, JSON, YAML](feedback_prettier_only_js_json_yaml.md) — Never `prettier --write` Markdown or HTML
- [regenerate lockfile](feedback_regenerate_lockfile.md) — Advisories: stop server, delete lockfile + node_modules, `npm i`
- [reset --keep, not --hard](feedback_reset_keep_not_hard.md) — Step 4 on a dirty tree: `--keep`, never `--hard`
- [test commands](feedback_test_commands.md) — Never raw `node --test`; wrap src/lib/ loads in wipe/restore-settings
- [test suite checks only what ships](feedback_test_suite_checks_only_what_ships.md) — Never an operator's `.env` or overrides; local and CI agree
- [use linter to locate issues](feedback_use_linter_to_locate_issues.md) — Run the linter to find where a rule fires; don't guess
- [tag format, no v](project_tag_format_no_v.md) — Strict semver tags, no `v`

## How to work with the user
- [bug only if current stack breaks](feedback_bug_only_if_current_stack_breaks.md) — Not a bug if only a hypothetical stack fails; a guard against a very unlikely scenario is a feature, never led with as a bug
- [burn-in probe](feedback_burn_in_probe.md) — Ask "anything felt off, even small?"
- [chat, don't AskUserQuestion](feedback_chat_dont_askuserquestion.md) — Open-ended discussion wants plain chat
- [don't modify tested code before commit](feedback_dont_modify_tested_code_before_commit.md) — User tested it → commit exactly that
- [scope: only what was asked](feedback_fix_only_what_was_asked.md) — "Fix X" changes only X; hardening = no refactor; one thing at a time; yes/no means yes/no
- [flag operational side effects](feedback_flag_operational_side_effects.md) — Flag restarts; never say hard-reload; a second copy shares the port and the browser's stored data
- [nice-to-haves are not bugs](feedback_nice_to_haves_not_bugs.md) — Such lists need a "not bugs" note
- [filing a nice-to-have](feedback_filing_a_nice_to_have.md) — File it: page, README row, pointer; operator terms, no investigating
- [no finding without a failure](feedback_no_finding_without_a_failure.md) — Can't say what breaks? Not a finding
- [dead code removed](feedback_dead_code_removed.md) — Can never fire → delete it now; prove it first; a replaced mechanism takes its own parts with it
- [lead with open bugs](feedback_lead_with_open_bugs.md) — Open bugs are the FIRST line; record each at once
- [PLS/wPLS interchangeable](feedback_pls_wpls_interchangeable.md) — Don't ask which
- [operator controls the wallet](feedback_operator_controls_the_wallet.md) — What the owner sends from the bot's wallet is not a bot bug
- [bad operator, not a bug](feedback_bad_operator_not_a_bug.md) — A scenario needing LP Ranger run wrongly (second OS account, sudo) is a feature, not a bug
- [audit the same as the previous one](feedback_audit_same_as_previous.md) — After a fix round passes: three read-only auditors, verify, record, open bugs first, wait
- [token cost first](feedback_token_cost_first.md) — Before a big multi-agent spend, say the rough cost and offer a cheaper scope
- [report that resolved](feedback_report_that_resolved.md) — "It finally went" closes it: acknowledge, don't investigate
- [server is a layer on the bot](feedback_server_is_a_layer_on_the_bot.md) — Separation of concerns: the bot behind a small interface; src/lib/ only what two or more parts use
- [branch data never meets main](feedback_branch_data_never_meets_main.md) — Server down through all of CI; never test main on branch data
- [don't chase downstream symptoms](feedback_dont_chase_downstream_symptoms.md) — A symptom mid-fix is information, not a work order
- [don't invent a requirement](feedback_dont_invent_a_requirement.md) — A guard protecting a guard means step one was wrong
- [don't force a placement](feedback_dont_force_a_placement.md) — A suggested place needing new machinery is likely wrong; check its premise first
- [explaining to the user](feedback_general_to_specific.md) — Operator terms first; define terms, no coined names, scenarios step by step and true to the app (one password); no internal constants; badge/dialog terms; a worked example with real times for how a service answers
- [prose style](feedback_prose_style.md) — Short sentences, no slop words, lowercase tech initials
- [audit English by the hand-off](feedback_audit_english_by_the_handoff.md) — Docs, help and JSDoc audits follow docs/claude/CLAUDE-ENGLISH-AUDIT.md
- [word budget keeps every step](feedback_word_budget_keeps_every_step.md) — Cut points, never steps
- [distinct terms for distinct things](feedback_distinct_terms_for_distinct_things.md) — One word per entity; the user's names; no coined metaphors
- [release notes style](feedback_release_notes_style.md) — Old West gunslinger + a one-line summary saying the point for the end user; Overview under 100 words, Technical under 200; consequences, not changes
- [revert means code](feedback_revert_means_code.md) — "Revert" = repo edits only, never the plan
- [take up minor cleanups](feedback_take_up_minor_cleanups.md) — Take up small cleanups seen in review, not during audits
- [try before commit](feedback_try_before_commit.md) — Browser-observable changes wait for sign-off
- [user launches app](feedback_user_launches_app.md) — The user launches it during manual testing
- [never test against Production](feedback_never_test_against_production.md) — Live tests on the testnet only; nothing that can transact on mainnet
- [wait for sign-off](feedback_wait_for_signoff.md) — Offered options mean WAIT; explanations before the work
- [instrument before inferring](feedback_instrument_before_inferring.md) — Two wrong models = add logging, stop guessing
- [grep before writing](feedback_grep_before_writing.md) — Grep existing usage before coding to a shape or API
- [tests](feedback_always_test_a_regression.md) — User-visible contract first; prove each fails without its fix; write with the code; the exact entry point; no cheaper proxy
- [checking work](feedback_verify_before_claiming.md) — Falsifying check first; trace to the screen and every writer; audit before the gate, list what was checked; grep comment symbols; prove reverts applied; check what's running; review a real case before a fix's plan goes up
- [check state before explaining design](feedback_check_state_before_explaining_design.md) — "Why X?" → check PROJECT-STATE before calling X deliberate; before calling something a bug, or planning work the user asks for, search the roadmap and the docs for it
- [check history before changing a design](feedback_check_history_before_changing_a_design.md) — Read the commit a test pins; a user's design waits for their word
- [browser pages go to web Claude](feedback_browser_pages_go_to_web_claude.md) — A page needing a browser: paste a task into Claude in the web browser, read its report from Drive; never look for `voltaire` from a terminal

## Engineering, code, UI & docs rules
- **[NEVER PUT CACHE DATA IN A CONFIGURATION FILE](feedback_never_cache_in_config.md) — ABSOLUTE: `app-config/` holds only operator choices; caches and records go in `app-data/`.**
- [ask what withholding costs](feedback_ask_what_withholding_costs.md) — A withheld key in a wholesale-replaced container is a deletion; before a shared lookup returns nothing, read every caller's branch for nothing
- [audit program state](feedback_audit_program_state.md) — Audit for needless state; derive from what exists
- [basic fix first](feedback_basic_fix_first.md) — Look for a one-line or reordering fix first
- [handle failures in the shared layer](feedback_handle_failures_in_the_shared_layer.md) — A shared reader/writer handles its own failures, for every caller; plain words
- [defense in depth must be slower](feedback_defense_in_depth_must_be_slower.md) — A backup must be strictly slower than the primary
- [dotenv/api-keys not layered](feedback_dotenv_apikeys_not_for_layered_pattern.md) — `.env` stays outside the layered-defaults pattern
- [EIP-55 checksum URL segments](feedback_eip55_checksum_url_segments.md) — Addresses checksummed, URL segments included
- [engineering invariants](feedback_engineering_invariants.md) — Never break single-source-of-truth or singletons for expedience
- [event origin vs viewed tab](feedback_event_origin_vs_viewed_tab.md) — Label from the event's origin, not the viewed tab
- [explicit null/undefined checks](feedback_explicit_null_undefined_checks.md) — Write the checks; never lean on coercion
- [finish logic](feedback_finish_logic.md) — Trace every path to completion before calling it done
- [keep browser logs](feedback_keep_browser_logs.md) — Dashboard console.log is permanent
- [KISS](feedback_kiss.md) — One clean heuristic beats layered complexity
- [numbers stay numbers](feedback_numbers_stay_numbers.md) — Hold numbers as numbers; convert only where they leave the process
- [logging](feedback_logging.md) — Token symbols, NFT id + emoji, full context on every move
- [caches](feedback_minimize_caching.md) — No new caching layers, reuse resolvers; key generically (e.g. by pool) so all positions share; every key leads with the chain (`cacheKey`)
- [never hard-code a chain](feedback_never_hard_code_a_chain.md) — Chain facts live in chains.json, no fallbacks
- [module self-announcement](feedback_module_self_announcement.md) — A module announces itself from its own start, never its load
- [price service order](feedback_price_service_order.md) — Every price lookup follows the operator's two rankings; no lookup has an order of its own
- [price at the minute first](feedback_price_at_the_minute_first.md) — A past price is the price at the minute; candles and estimates only when no service has it
- [re-use crypto-price-fetchers](feedback_reuse_crypto_price_fetchers.md) — Key handling and price clients: look in the user's shared repository first
- [multiline comment style](feedback_multiline_comment_style.md) — `/*-` alone, text, `*/` alone; never stacked `//`
- [JSDoc style](feedback_jsdoc_style.md) — One flowing argument: what, how, how it integrates
- [never compact code](feedback_never_compact_code.md) — Extract a file; don't compress to fit max-lines
- [no delay patches](feedback_no_delay_patches.md) — Never setTimeout where flow control belongs
- [no duplication](feedback_no_duplication.md) — Fetch once, pass it down; share the pure part
- [no computation in params](feedback_no_computation_in_params.md) — Hoist any await/lookup out of an argument
- [no extra state](feedback_no_extra_state.md) — No new tracker/Map/flag when existing state can serve
- [no genesis chain scans](feedback_no_genesis_chain_scans.md) — Every getLogs scan needs a tight lower bound
- [no global monkey-patch](feedback_no_global_monkey_patch.md) — Never modify JS globals
- [no heuristic thresholds](feedback_no_heuristic_thresholds.md) — No heuristic dollar amounts guarding logic
- [no junk repair code](feedback_no_junk_repair_code.md) — "Backfill" is banned; no repair/migration heaped on
- [never clear to force a recompute](feedback_never_clear_to_force_a_recompute.md) — Ask for the rebuild with a flag; overwrite, never delete first
- [don't persist a correction](feedback_dont_persist_a_correction.md) — Ask whether the wrong value should be written at all
- [no lazy loading](feedback_no_lazy_loading.md) — No `require()` inside functions
- [only the entry point runs at load](feedback_only_the_entry_point_runs_at_load.md) — A module's top level only declares
- [exports](feedback_no_reexports.md) — Import from the owning module; an unimported export is composability, never a finding
- [one literal per shipped default](feedback_one_literal_per_shipped_default.md) — One literal per config value, in its defaults file; a figure imported from a package and a list of names count too; check before a stage is done
- [price API, no pool](feedback_price_api_no_pool.md) — Let the price service pick the pool
- [slippage lowest floor](feedback_slippage_lowest_floor.md) — `_bestAttemptError` taking the LOWEST impact is intentional
- [think ahead](feedback_think_ahead.md) — Consider fetch → cache → invalidate → incremental first
- [trace patterns first](feedback_trace_patterns_first.md) — UI bugs: check existing guard/flag systems first
- [trace semantic coherence](feedback_trace_semantic_coherence.md) — Trace a display convention end-to-end
- [util/ tools](feedback_util_subdir_per_utility.md) — Two or more files: a directory with index.js; writes only `app-data/util/<tool>/`; core settings only; docs in `docs/util/<folder>/`
- [canonical info icon](feedback_canonical_info_icon.md) — Circle-i is `.9mm-pos-mgr-il-info-btn` + a literal "i"
- [CSS rules](feedback_css_rules.md) — No inline styles, zoom or !important; layout values ship in the build
- [help cursor on title](feedback_help_cursor_on_title.md) — An inert element with a title shows the help cursor
- [inline-edit dialog button set](feedback_inline_edit_dialog_button_set.md) — Save / Return to Automatic X / Cancel, distinct styling
- [no classList for state](feedback_no_classlist_for_state.md) — Never read the DOM to determine program state
- [no data in presentation](feedback_no_data_in_presentation.md) — No defaults, config or business data in HTML/CSS
- [validate in the core, not the UI](feedback_validate_in_the_core_not_the_ui.md) — Bounds go on the server; one core, many frontends
- [JSON Schema for settings](feedback_json_schema_for_settings.md) — Ajv; every object refuses unnamed keys
- [where data lives](feedback_where_data_lives.md) — bot-config.json: settings only; records and scan caches in `app-data/`
- [docs](feedback_docs_always_updated.md) — A doc a change makes stale is updated in the same change; a setting's meaning and range once; user-facing rules live in the manual
- [terminal secrets never shown](feedback_terminal_secrets_never_shown.md) — Secrets typed at a terminal never echo
- [built-in before package](feedback_builtin_before_package.md) — Node's own way first; else only a widely used npm package
- [one active position per pool](feedback_one_active_position_per_pool.md) — Period; enforced in the core on every start
- [no close action](feedback_no_close_action.md) — LP Ranger never closes a position, by design; a closed one leaves the Managed list at start-up
- [reliability before responsiveness](feedback_reliability_before_responsiveness.md) — In finance: finish every prerequisite before dependent work starts
- [Ctrl+C never special](feedback_ctrl_c_never_special.md) — It ends the program as anywhere; graceful exit lives in the handlers
- [address bar names the wallet](feedback_address_bar_names_the_wallet.md) — However the browser came to it; only a browser-reloaded tab follows the server
- [no HTML in Markdown](feedback_no_html_in_markdown.md) — Pure Markdown, no inline HTML (MD033)
- [links go direct](feedback_links_go_direct.md) — Replace a redirecting link with its final address
- [Disclosure names no single price service](feedback_disclosure_no_single_price_service.md) — Never as though only Moralis, or only one service, is used
- [no new HTML in JS](feedback_no_new_html_in_js.md) — No interpolated innerHTML in dashboard JS
- [sound gate scope](feedback_sound_gate_scope.md) — Jingles gated on the browser idle timer is correct
- [help page](project_help_page.md) — The User Manual, never "Help"
