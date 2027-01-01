# LP Ranger — Security

This is the canonical reference for **how LP Ranger protects your funds**:
what is at stake, the controls in effect, and the lint and test gates that
keep each one from silently regressing.

LP Ranger holds the private key to a wallet and signs transactions with it.
Blockchain transactions cannot be reversed, so the controls below are
arranged as defense in depth — each layer assumes the one before it might
fail.

Three companion references sit alongside this one:
[`docs/architecture.md`](architecture.md) for how the bot and dashboard fit
together, [`docs/configuration.md`](configuration.md) for how the app is
configured, and [`docs/engineering.md`](engineering.md) for runtime state,
development tools and the check-report pipeline.

For the review guide that governs how security changes are made, see
[`docs/claude/CLAUDE-SECURITY.md`](claude/CLAUDE-SECURITY.md).

---

## Table of Contents

- [What's at Stake](#whats-at-stake)
- [Summary of Primary Controls](#summary-of-primary-controls)
- [Network](#network)
  - [Host Binding (Domain)](#host-binding-domain)
  - [Reverse Proxy Configuration Warning](#reverse-proxy-configuration-warning)
  - [Protocol Choice](#protocol-choice)
  - [Rate Limiting](#rate-limiting)
- [Message Security](#message-security)
  - [CORS Origin Guard](#cors-origin-guard)
  - [CSRF Tokens](#csrf-tokens)
  - [HTTP Method Allowlist](#http-method-allowlist)
  - [Path Traversal in Static Serving](#path-traversal-in-static-serving)
- [Authentication & Key Management](#authentication--key-management)
  - [Encryption at Rest](#encryption-at-rest)
  - [In-Memory Handling](#in-memory-handling)
  - [The Api-Key Tool](#the-api-key-tool)
  - [The Gallery Tool](#the-gallery-tool)
  - [The Settings and Caches Transfer Tool](#the-settings-and-caches-transfer-tool)
  - [Secret Scanning](#secret-scanning)
  - [Gitignore Enforcement](#gitignore-enforcement)
- [Cryptographic Primitives](#cryptographic-primitives)
  - [No Custom Crypto](#no-custom-crypto)
  - [Authenticated Encryption](#authenticated-encryption)
  - [Secure Randomness](#secure-randomness)
- [Input Validation & Data Modeling](#input-validation--data-modeling)
  - [Composite Key Parsing](#composite-key-parsing)
  - [Config Key Allowlist](#config-key-allowlist)
  - [Checksummed Addresses](#checksummed-addresses)
  - [BIP-39 Seed Validation](#bip-39-seed-validation)
- [Injection Prevention](#injection-prevention)
  - [`eval` / `child_process` / Dynamic `require`](#eval--child_process--dynamic-require)
  - [Prototype Pollution](#prototype-pollution)
  - [XSS (Cross-Site Scripting) / DOM Safety](#xss-cross-site-scripting--dom-safety)
- [Filesystem Safety](#filesystem-safety)
- [On-Chain / Transaction Security](#on-chain--transaction-security)
  - [Nonce Serialization](#nonce-serialization)
  - [TX Recovery Pipeline](#tx-recovery-pipeline)
  - [RPC Failover](#rpc-failover)
  - [Slippage Guards](#slippage-guards)
  - [Swap Gates (Dust + Gas)](#swap-gates-dust--gas)
  - [Atomic Multicall](#atomic-multicall)
  - [BigInt Precision](#bigint-precision)
- [Supply Chain & Dependencies](#supply-chain--dependencies)
  - [Reputable-Package Philosophy](#reputable-package-philosophy)
  - [Pinned Production Releases](#pinned-production-releases)
  - [`npm audit`](#npm-audit)
  - [CI Enforcement](#ci-enforcement)
- [Runtime Hardening](#runtime-hardening)
  - [Strict Mode Everywhere](#strict-mode-everywhere)
  - [Error Guard](#error-guard)
  - [Graceful Shutdown](#graceful-shutdown)
- [Code Review Controls](#code-review-controls)
  - [Build and Infrastructure Scripts](#build-and-infrastructure-scripts)
  - [GitHub Actions Workflows](#github-actions-workflows)
- [Test-Time State Protection](#test-time-state-protection)

---

## What's at Stake

LP Ranger manages your cryptocurrency. It holds the private key to
your wallet and uses it to sign transactions on the blockchain —
removing liquidity, swapping tokens, minting new positions. If an
attacker gains access to that key, or tricks LP Ranger into signing
a bad transaction, your funds can be stolen permanently. Blockchain
transactions cannot be reversed: there is no bank to call, no
chargeback to file, no undo button.

The entire purpose of this security architecture is to make that
outcome as difficult as possible, from **multiple independent
angles**, so that no single failure — a leaked password, a forged
web request, a compromised npm package — can reach your funds.

**Example — how defense in depth works in practice:** Suppose a
malicious website tries to send a command to your LP Ranger server to
rebalance your position with extreme slippage settings. To succeed,
the attacker would have to bypass **all** of these layers:

1. **Network binding** — the server only accepts connections from
   your own machine (`127.0.0.1`). The attacker can't reach it from
   the internet.
2. **CORS (Cross-Origin Resource Sharing) guard** — even from the
   local machine, the server rejects requests that didn't originate
   from the LP Ranger dashboard itself.
3. **CSRF (Cross-Site Request Forgery) token** — even if the origin
   check passed, the request must carry a cryptographic token the
   server issued to the dashboard, valid for an hour. Without it, the
   server returns 403 Forbidden.
4. **Config key `allowlist` and range checks** — even if the attacker
   had a valid token, the server only accepts recognized setting names
   (like `slippagePctToken0`), silently drops every other field, and
   refuses a value outside the setting's range: a slippage above 20% is
   never saved.

Each layer assumes the previous one might fail. That's what
**defense in depth** means — and it's the organizing principle for
everything in this section.

LP Ranger's encryption uses Node's built-in `crypto` module and its CSRF
tokens the vetted `csrf` package; its transaction signing, address
checksums and wallet and seed-phrase handling use the `ethers` library.
Nothing is rolled in-house.

## Summary of Primary Controls

- **Your private key is encrypted on disk** — it's never saved in
  readable form, and only your password can unlock it. Once
  unlocked, the key is held in the server's memory, as the key itself
  and in the signer every managed position shares, until the server
  stops, a wallet import replaces the wallet, or Clear Wallet removes
  it; protecting the machine it runs on protects the key. (Encryption: AES-256-GCM
  (Advanced Encryption Standard, 256-bit key, Galois/Counter Mode)
  with PBKDF2 (Password-Based Key Derivation Function 2) SHA-512
  key derivation.)
- **The server only talks to localhost** — LP Ranger binds to
  `127.0.0.1` by default. No one on the internet or your local
  network can connect unless you explicitly override this.
- **Every command requires a token** — CSRF tokens prevent a
  malicious website from tricking your browser into sending
  commands to LP Ranger on the attacker's behalf.
- **Swap transactions travel over encrypted connections** — to the
  Watergun Aggregator API (primary path) or directly to the RPC
  endpoint (fallback). Your swap intent is never exposed to the
  public network before the transaction is submitted to the
  blockchain.
- **Only one transaction at a time** — an async-mutex rebalance
  lock serializes all transaction signing across all managed
  positions. This prevents nonce collisions (which could cause
  stuck or lost transactions when multiple positions try to send
  at the same moment).
- **Sensitive files are excluded from version control** — wallet
  state, configuration, and API keys are all gitignored so they
  can't accidentally be committed to a public repository.
- **Every code change is scanned before it can ship** — static
  analysis, secret detection, and dependency vulnerability auditing
  run in `npm run check` locally and in CI on every push and pull
  request to `main`; the pre-commit hook runs `npm run lint`.

Code cannot be included in the `main` branch unless it passes the
rigorous security checks detailed below. And in turn, Releases cannot
be made except from code in the `main` branch.

## Network

The first line of defense is the simplest: LP Ranger's server only
listens on your own machine's internal network address. An attacker on
the internet — or even on your local Wi-Fi — simply cannot connect.
The operating system refuses the connection before LP Ranger's code is
even involved.

### Host Binding (Domain)

`HOST` defaults to `127.0.0.1` so the kernel itself refuses connections
from outside the loopback interface. Overriding to `0.0.0.0` is
documented as a conscious LAN-exposure choice rather than the default.
The headless `src/bot.js` opens no inbound port at all. The Scalar API-docs
server in `scripts/api-doc.js` is likewise locked to `127.0.0.1`. Because
no application traffic crosses the public Internet in the default
deployment, eavesdropping, MITM (man-in-the-middle), and on-path
replay attacks on the dashboard's HTTP surface are structurally
impossible — TLS (Transport Layer Security) termination
becomes a concern only if a reverse proxy is introduced by the operator.

### Reverse Proxy Configuration Warning

By default all of LP Ranger's traffic stays on the loopback interface,
so TLS is not needed. If you configure a reverse proxy to make LP
Ranger accessible over a network — for example to access the dashboard
remotely — you assume
full responsibility for ensuring that TLS is properly configured for
the entire request path, including the leg between the reverse proxy
and the LP Ranger server. Failure to do so will expose sensitive
application traffic including wallet commands and session tokens to
interception. The Creator provides no support for reverse proxy
configurations and strongly recommends against exposing LP Ranger to
any network outside the local machine.

### Protocol Choice

All outbound calls to third-party services — rpc endpoints, the swap
aggregator, DexTools, DexScreener, GeckoTerminal, CoinGecko, DefiLlama,
Moralis — use the `https://` urls the app ships, and the shipped rpc
endpoints enforce TLS. DexTools is asked only with a DexTools key stored
and switched on. CoinGecko's own api is asked only with a CoinGecko key
stored and switched on; with none, its requests go to GeckoTerminal.
A price service is sent a token's or a pool's address, and for a past
price the moment or the block; none is sent a wallet address. A
service's api key goes to that service alone, in a header and never in
a url. A request that carries a key follows no redirect: one to another
host would carry the key's header there, so the request fails instead,
as when the service cannot be reached. An rpc endpoint you add yourself may be plain `http://`, which suits a node on
your own machine only: anything else would carry your transactions in
the clear. The dashboard page itself makes outbound calls of its own,
all https as shipped. When a wallet is imported, it asks the primary rpc
endpoint how many transactions the address has sent. Opening Check for
Updates & About asks GitHub's api for the latest release. On each page
load, once the Disclosure is accepted, it reads each of the chain's
token lists (`chains.json` → `tokenList.urls`), and then loads each
token logo from the address the first list that has one gives, skipping
any that is not https, and from the next list's when that logo does not
load. The host of each list sees the browser's ip address. The host of
each logo, which a list chooses, sees it too, and which logos the
browser asks for. Neither is sent a referrer. A logo's host is then
told nothing of the dashboard's address. A list's host still learns the
dashboard's origin (`http://127.0.0.1:5555` as shipped, never a path):
a browser puts it in the `Origin` header of every read of another
site's file whose answer the page may see. Inbound dashboard traffic uses
plain HTTP because it never leaves the loopback interface; adding TLS
to a localhost-only listener buys nothing and complicates setup.

### Rate Limiting

The GeckoTerminal API caps free-tier callers at 30 calls/min.
[`src/bot/gecko-rate-limit.js`](../src/bot/gecko-rate-limit.js) enforces a
shared sliding-window limiter across every caller (price fetches, HODL
baseline, epoch reconstruction, pool-orientation bootstraps) so a single
misbehaving code path cannot burn the budget and trigger a 429 cascade.
Requests made with a CoinGecko key have a window of their own there,
held to the pace of the key's type (`coinGecko.demo.callsPerMinute` and
`coinGecko.paid.callsPerMinute` in `price-services.json`). Every request
to DexTools waits its turn at the pace of the key's plan: so many a
second and so many at one time (`dexTools.plans`,
[`src/lib/dextools-key.js`](../src/lib/dextools-key.js)). A key its
service refuses (http 401, 403 or 429, and from CoinGecko a 400 with
one of its codes for a key) is left unused for ten seconds,
and for twice as long after each further refusal in a row, two minutes
at most ([`src/bot/price-key-rest.js`](../src/bot/price-key-rest.js)),
so a refused key is not sent again with every lookup. Each of these
figures is a setting in `price-services.json`: GeckoTerminal's budget is
`geckoTerminal.callsPerMinute`, and the rest's times are `backoff`.
There is no inbound rate limit on the dashboard's own HTTP endpoints —
the localhost-only binding makes one unnecessary.

## Message Security

Even if an attacker could somehow reach the server — for example,
through a browser on the same machine running a malicious page — every
command sent to LP Ranger must pass through multiple checks before
it's acted on. These checks protect against the most common class of
web-application attacks: tricks that abuse the browser's trust
relationship with the server.

### CORS Origin Guard

[`src/server/server-cors.js`](../src/server/server-cors.js) sets
`Access-Control-Allow-Origin: http://localhost:<PORT>` on every
response and rejects with a 403 any mutating (`POST`, `DELETE`) request
whose `Origin` header names another host or port. The allowed origin
follows the configured `PORT`, and `_isLocalhostOrigin` accepts
`localhost`, `127.0.0.1` and `[::1]` at that port and nothing else.
Programmatic callers (e.g. `curl`) send no `Origin` header and pass
through. Preflight `OPTIONS` requests are answered with `204` and the
same allowed-methods/headers list. `test/server-cors.test.js` covers the
accept-localhost and reject-foreign-origin paths.

### CSRF Tokens

[`src/server/server-csrf.js`](../src/server/server-csrf.js) uses the `csrf` package
(pillarjs) to issue cryptographically random tokens bound to a
server-generated secret. Every mutating request must carry a valid,
non-expired token in an `x-csrf-token` header. Once the in-memory issued
set holds 500 tokens or more, each new token prunes from it the ones past
`tokenTtlMs`; a live token is never pruned.

**Lifetime and refresh cadence are tunables.**
[`app-config/app-defaults-for-user-configurable/csrf.json`](../app-config/app-defaults-for-user-configurable/csrf.json)
defines two values:

| Field | Default | Meaning |
| ----- | ------- | ------- |
| `tokenTtlMs` | `3600000` (60 min) | Server-side token lifetime. After this, `verifyToken()` returns `Expired CSRF token` and the server responds `403`. |
| `refreshIntervalMs` | `300000` (5 min) | Delivered to the dashboard in every `GET /api/csrf-token` response. Must be strictly less than `tokenTtlMs`, with a wide margin for a throttled hidden tab, a slow fetch and clock skew. |

**Dashboard refresh mechanism.** The dashboard fetches a token at
startup (`src/client/web/js/dashboard-init.js`), then again every
`refreshIntervalMs`, and whenever its tab becomes visible or its window
gains focus. The repeating timer is set once, after the first fetch: at
the server's `refreshIntervalMs` when that fetch succeeded, else at the
figure built into the page from the shipped `csrf.json`. The timer is
independent of the `/api/status` poll loop, which is the point: during a
long scan the status poll can skip ticks for long stretches, and a refresh
tied to it would let the token expire, so the background POSTs the dashboard
sends on its own (a pool-history rescan after a rebalance, an unmanaged
position's lifetime fetch) would be refused 403 with no user action
involved.

To change either value, put it in an override copy at
`app-config/user-configurable/csrf.json` and restart the server. A
dashboard tab loaded after the restart refreshes at the new
`refreshIntervalMs`; a tab already open keeps the interval it started
with until it is reloaded.

**Silent retry on a refused token.** `fetchWithCsrf` in
`src/client/web/js/dashboard-helpers.js` answers a `403` that refuses its token by
fetching a fresh token and sending the request once more, at once. It
does so for every refusal the server gives, listed in
`src/server/csrf-refusals.js`, which `verifyToken` and the dashboard both read:

| Server reason | Meaning |
| --- | --- |
| `Missing x-csrf-token header` | The page held no token yet. |
| `Invalid CSRF token` | Not signed by this server process's secret. A restart makes a new secret, so every token a page held before it reads this way. |
| `Unknown CSRF token` | Signed by this process but no longer in `_issued`: past `tokenTtlMs` and already pruned by `_pruneExpired`, which runs only when `_issued.size >= 500` and deletes only tokens past TTL. |
| `Expired CSRF token` | Still in `_issued`, but past `tokenTtlMs`. Chrome can slow a hidden tab's timers enough to hold off the page's refresh past it. |

Each means the page holds no token this process accepts, and a fresh
token cures each, so each is retried. A refused retry is returned to
the caller as it came. A `403` for any other reason is not retried.

**Retry observability.** Server-side, `handleCsrf` keeps a small ring
buffer of the most recent 403 per `(method, url)` (windowed at 30 s).
When the next successful verify lands on a `(method, url)` in that
buffer, it logs `[csrf] retry succeeded for <METHOD> <url>` —
mirroring the existing
`[csrf] 403 <METHOD> <url> — <reason>` warning so the operator can
confirm from the log that the silent recovery worked. The buffer entry
is cleared on match; a second valid verify is silent.

**Lint enforcement:** every mutating request the dashboard sends goes
through `fetchWithCsrf`, which attaches the token. The custom ESLint rule
[`9mm/no-fetch-without-csrf`](../eslint-rules/no-fetch-without-csrf.js)
catches a bare `fetch()` that bypasses it: a call whose options are
written in place, with a literal mutating `method` (POST, DELETE, PUT,
PATCH) and no `csrfHeaders()` in its `headers`. A method held in a
variable, or options built elsewhere, escape it. The rule's message asks
for `...csrfHeaders()`, which no dashboard module defines; the fix is to
send the request with `fetchWithCsrf`. `eslint-plugin-security`'s
`detect-no-csrf-before-method-override` additionally warns if Express-style
method overriding is ever introduced.

### HTTP Method Allowlist

`src/server.js` routes only `GET`, `POST`, `DELETE`, and `OPTIONS`.
Its origin and CSRF checks run first, for every verb but `GET` and
`OPTIONS`, so a request with any other verb (`PUT`, `PATCH`, `TRACE`,
etc.) is refused `403` by them unless it carries a valid token and no
foreign `Origin`; one that passes them finds no route and gets `405
Method Not Allowed`.

### Path Traversal in Static Serving

`serveStatic()` in `src/server.js` resolves every request path against
`src/client/web/dist/`, the folder the build writes the web client into,
and returns `403 Forbidden` when the result does not start with that
folder's path, blocking the classic `../../etc/passwd` escape. Nothing
outside that folder is sent as a file. All three loopback origins
(`localhost`, `127.0.0.1`, `[::1]`) go through the same guard.

## Authentication & Key Management

### Encryption at Rest

**What the user sees:** After a server restart, the operator
provides their wallet password through one of three methods
(in order of security recommendation):

1. **Dashboard unlock dialog** (default) — open LP Ranger in a
   browser, type the password, click "Unlock."
2. **`--unlock-at-terminal` terminal prompt** — run
   `node src/server.js --unlock-at-terminal` and type the password at
   the terminal. Same security as the dashboard (password in memory
   only), no browser needed to unlock; the dashboard is still served.
3. **`WALLET_PASSWORD` in `.env`** — fully unattended, for systemd /
   Docker / CI. The password lives on disk as plaintext — least
   recommended (see *Operator responsibilities when using
   `WALLET_PASSWORD`* below).

Whichever method is used, the same thing happens: the server
decrypts the operator's **private signing key** (stored encrypted
in `app-config/user-configurable/wallet.json` on the server — not in the browser)
and decrypts every **third-party API key** previously saved
(CoinGecko, DexTools, Moralis, Telegram, in `app-config/user-configurable/api-keys.json`). One
password, entered once, brings every secret online for the session.
The password is held only in server memory and discarded when the
process exits.

**How it works:** The encryption is handled by
[`src/lib/wallet-manager.js`](../src/lib/wallet-manager.js) (wallet) and
[`src/lib/api-key-store.js`](../src/lib/api-key-store.js) (third-party API
keys), both backed by the cryptographic primitives in
[`src/lib/key-store.js`](../src/lib/key-store.js). All use the same scheme:

1. **Your password is not stored inside the encrypted files.** The
   encrypted `wallet.json` and `api-keys.json` files contain
   ciphertext, salts, and IVs — but not the password itself.
   Instead, your password is run through a slow, deliberate process
   called **key derivation** — specifically, PBKDF2 (Password-Based
   Key Derivation Function 2) with SHA-512, repeated **600 000
   times** — to produce the encryption key. The slowness is
   intentional: it makes brute-force password guessing impractical
   (this follows OWASP (Open Web Application Security Project) 2023
   guidance).
2. **The derived key encrypts your data** using **AES-256-GCM**
   (Advanced Encryption Standard, 256-bit key, Galois/Counter Mode).
   AES-256 is the same encryption standard used by governments and
   banks. The "GCM" part adds tamper detection automatically — if
   anyone modifies the encrypted file (even a single byte), the
   decrypt fails with a hard error rather than producing corrupted
   output.
3. **Each encryption is unique.** A fresh random salt (16 bytes) and
   IV (initialization vector — a one-time starting point for the
   encryption, 12 bytes per NIST (National Institute of Standards
   and Technology) recommendation) are generated every time something
   is encrypted. This means encrypting the same password or key
   twice produces completely different ciphertext — an attacker who
   sees the encrypted file learns nothing about the plaintext by
   comparing it to other encrypted files.

**One password, every secret:** Third-party API keys (CoinGecko,
DexTools, Moralis, Telegram) are encrypted with the **same wallet password** —
there is no separate "API-keys password" to manage or lose. After
the unlock, the server keeps the password in `_sessionPassword` in
[`src/server/server-routes.js`](../src/server/server-routes.js), so saving an API key
or the Telegram settings later in the same session needs no password.
It is discarded when the process exits, and a wallet import or a Clear
forgets it. Revealing the wallet's key always asks for the password
again.

**The price services' keys:** one function opens the saved CoinGecko,
DexTools and Moralis keys, `openPriceServiceKeys` in
[`src/lib/price-service-keys.js`](../src/lib/price-service-keys.js).
The server calls it at the unlock. The headless bot (`npm run bot`)
calls it when it opens the wallet with a password, from
`WALLET_PASSWORD` or typed at its prompt, so it prices with the same
keys as the server. Started with `PRIVATE_KEY`, the headless bot has no
password, opens no key, and prices with the services that need none.
A CoinGecko key's type, `demo` or `paid`, is kept beside the encrypted
key in plain text (`coingeckoKeyType`). It says only which of
CoinGecko's two addresses takes the key. A DexTools key's plan, which
says which of DexTools's addresses takes the key, is kept in memory
only: LP Ranger finds it by asking each plan's address about the key.
`POST /api/api-keys` saves a CoinGecko or a DexTools key only once its
service takes it, and refuses a key for any service but these three.
The details are in
[The Price Services' Api Keys](engineering.md#the-price-services-api-keys).

**Two ways to import the wallet — same password either way:** The
encrypted `wallet.json` file can be created through either of two
workflows, depending on how you run LP Ranger:

- **Through the dashboard** (browser UI) — paste a seed phrase or
  private key into the import dialog. The server encrypts and
  saves it.
- **From the command line** (headless, no browser) — run
  `node scripts/import-wallet.js`, which prompts for a private key
  and a password, then creates the same encrypted `wallet.json`.

Both workflows produce the same file and use the same password.
There is no separate "CLI password" or "dashboard password."

The server picks its signing key in fixed priority
([`src/server/server-routes.js`](../src/server/server-routes.js)'s
`_tryResolveKey`): `PRIVATE_KEY` (plaintext hex in `.env` — *not
recommended*) → the encrypted wallet, unlocked by the `WALLET_PASSWORD`
env var, else by the terminal prompt under `--unlock-at-terminal`, else by the
dashboard's Unlock Wallet dialog
([`src/server/server-unlock.js`](../src/server/server-unlock.js)).
The launch takes no key once the bot holds one, as when the dialog was
answered while the launch waited on the prompt or the decrypt, and none
while a wallet
import is under way, which takes its own wallet's key; nor does an
unlock during an import. With a wallet imported, the server refuses a
`PRIVATE_KEY` for another wallet (`_refuseLaunch`): it would sign with
one wallet and start the other's positions. It logs both wallets and
what to do, every open dashboard tab shows the same in a dialog, and
the server exits. The headless bot (`npm run bot`) has no dashboard. It
picks its key the same way, with the terminal prompt in place of the
dialog ([`src/bot/bot-private-key.js`](../src/bot/bot-private-key.js)'s
`resolvePrivateKey()`), compares no `PRIVATE_KEY` with the imported
wallet, and starts the positions of the wallet its key belongs to.

The three unlock methods differ only in how the password reaches the
server; the encrypted files, the decryption and the in-memory handling
are the same. In `--unlock-at-terminal` mode, if the wallet can't be unlocked (no password
provided, no `WALLET_PASSWORD` in env, no wallet imported), the
server **exits with an error** rather than falling through to
dashboard-only mode. The dashboard is served while the prompt waits,
and an unlock there takes the key; the launch then takes nothing from
the prompt, whatever is typed there. Without such an unlock, a prompt
answered with no password stops the server. With no
terminal to type into, as when a service manager starts it, the prompt
closes at once and says so (`src/lib/ask-password.js`), and the server
exits with that error. The headless bot (`npm run bot`) exits the same
way, but not in a dry run (`DRY_RUN=true`): with no key it goes on
reading the chain and sends nothing. Ctrl+C at the prompt ends the
program as Ctrl+C does anywhere, and a password piped in with no final
newline is read as typed.

**Operator responsibilities when using `WALLET_PASSWORD`:**

- Treat `.env` as sensitive. It is already covered by `.gitignore`
  (see `test/gitignore.test.js`), but backup hygiene, file
  permissions, and disk encryption remain operator-side concerns.
- Avoid uncontrolled `.env` copies. Backup utilities, IDE workspace
  archives, and syncthing-style directory replicators can propagate
  stale plaintext passwords long after the live file has been
  rotated.
- When rotating a password, run `npm run reset-wallet` rather than
  editing `.env` by hand — the script removes any line setting
  `WALLET_PASSWORD` and deletes `app-config/user-configurable/wallet.json`, and the
  copy a save writes first, in one step, so the next restart forces a
  fresh import. Have the wallet's
  seed phrase or private key at hand before you run it: the import
  needs one of them. The third-party API keys stay encrypted under the
  old password, which the new one cannot open, so enter them again in
  Settings after the import.

**How `reset-wallet` works:** `scripts/reset-wallet.js` (invoked via
`npm run reset-wallet`) performs two idempotent actions:

1. Delete `app-config/user-configurable/wallet.json`, and
   `wallet.json.tmp` beside it, the copy a save writes first, from which
   the app would otherwise recover the wallet at its next start.
2. Remove every line of `.env` that sets `WALLET_PASSWORD`, read as
   dotenv reads one: an `export` before it, spaces around the `=`, a
   `NAME: value` colon, and a quoted value running over several lines.
   Such a value runs on to the first later line holding its closing
   quote, when only spaces or a `#` comment follow that quote; otherwise
   dotenv reads its first line alone, opening quote included, and so
   does the removal. Clear Wallet removes
   `PRIVATE_KEY` and `WALLET_PASSWORD` the same way
   (`removeEnvFileSettings`, `src/lib/env-settings.js`). A link to
   `.env` is followed and left a link. The file is written as a copy
   beside it, made as a new file with the file's own mode, never a
   wider one, and renamed over it; a copy whose write or rename fails
   is removed, so no partial copy of its secrets is left behind.

Both steps tolerate missing targets (no error if `.env` is absent or
the line never existed), so the script is safe to run on any system
state. `npm run clean` and `npm run dev-clean` run it too, once they have
force-stopped a running server (`npm run stop`) and seen it exit, and
before they delete anything else; so they also scrub the password line.

Each service gets its own entry (`{service}Encrypted`) in
`app-config/user-configurable/api-keys.json` with an independently generated salt and
IV, so identical passwords still derive distinct per-entry keys and a
leaked ciphertext for one service reveals nothing about another.

`app-config/user-configurable/wallet.json` and `app-config/user-configurable/api-keys.json` are the only
on-disk homes LP Ranger reads these secrets from; both are gitignored and
protected by the `app-config/*` glob in `.gitignore`. A file the settings
and caches transfer tool writes holds a copy of both, encrypted as they
are ([The Settings and Caches Transfer Tool](#the-settings-and-caches-transfer-tool)).
`test/key-store.test.js`,
`test/key-migration.test.js`, and `test/wallet-manager.test.js` cover
round-trip encrypt/decrypt, wrong-password rejection, and on-disk
format stability.

### In-Memory Handling

Once the wallet is unlocked, its plaintext key lives in two places in the
server's memory: the key the bot holds (`privateKeyRef`, in
[`src/bot/bot-interface.js`](../src/bot/bot-interface.js)), and the shared
signer built from it (an ethers `Wallet`, built in
[`src/bot/position-manager.js`](../src/bot/position-manager.js)). Both stay
for as long as the server runs, until a wallet import replaces the wallet
or a Clear removes it: either halts every position and drops both
(`forgetWallet`). The wallet password is in `_sessionPassword` for the
session, and an import or a Clear drops it too. A Clear also sets
`PRIVATE_KEY` and `WALLET_PASSWORD` to unset in memory and removes
their lines from `.env`. Neither the key nor the password is ever written to disk
unencrypted, returned by
`GET /api/status`, or included in any log line. The key leaves the
server only through `POST /api/wallet/reveal`, which decrypts it again
from the password sent with that request.

The dashboard tab plays no part in signing. Once the server confirms it
holds a wallet being created or imported, the tab clears the key, the
seed phrase and the password from the setup dialog. The unlock dialog
empties its password box whenever the dashboard closes it: on an
unlock, when a status answer says the server holds the key, when
another wallet's import overtook the unlock, and when the server
refuses to start. View-Only only hides the dialog, and what was typed
stays in the box. Reveal Key empties its box once the server reveals
the key or another wallet's import overtook it; after a wrong password,
what was typed stays for another try.

**Lint enforcement:** The custom ESLint rule
[`9mm/no-secret-logging`](../eslint-rules/no-secret-logging.js) flags
any `console.log/warn/error/info` call that references an identifier,
member expression, or template-literal expression whose name matches
`/private.?key|mnemonic|seed.?phrase|password|secret|signing.?key/i`.
String literals ("Loading private key...") are allowed because they
cannot leak a real value. The rule ships via `eslint-security.config.js`
and runs under `npm run audit:security`.

### The Api-Key Tool

`npm run api-keys` (`util/dev/api-keys/`) is this repo's command-line
tool for the api keys of the price services: it saves a key from a
terminal, and its `serve` command lets a developer, or a program working
for one, try a service's api with a saved key. Both handle secrets, so
each is bounded:

- **Typed, never passed or read from the environment.** A key and the
  password are typed at a prompt that shows nothing of what is typed.
  Neither is a command-line argument, which shell history would keep.
  The key store the tool calls can take the password from the
  environment variable `API_KEYS_PASSWORD`; the tool hands it an empty
  environment, since the keys' password is the wallet's and a variable
  in a terminal's environment can be read by every program started from
  that terminal.
- **The wallet is never opened.** The one file of secrets the tool
  reads and writes is `api-keys.json`. A password is checked against
  the keys already saved there, not against the wallet. `serve` writes
  one more file, its session file in `app-data/util/dev/api-keys/`: a
  port and an access word, and no key.
- **A key is saved only once its service takes it**, encrypted as the
  dashboard saves one.
- **`serve` holds the keys, and hands none out.** It opens the saved
  keys into its own memory and forwards a request to a service with the
  key added in a header. The program that asks receives the service's
  answer, never the key. The forwarder listens on `127.0.0.1` alone;
  sends on only a read (`GET`); sends only to the four addresses it
  knows, and only below each; follows no redirect; and requires an
  access word, made as it starts and written to a session file only its
  owner may read, so a web page open in a browser on the same machine
  cannot use it. It ends after 30 minutes with no request, or the time
  `--idle-minutes` gives, and the keys go with the process.
- **No key or password is printed or logged.** The tool's tests hold it
  to that (`util/test/dev-api-keys-*.test.js`).

How it is built is in
[the tool's engineering reference](util/api-keys/engineering.md).

### The Gallery Tool

`npm run create-gallery-screenshots` (`util/dev/gallery-screenshots/`)
is this repo's command-line tool for the pictures of the dashboard that
the Screenshot Gallery and the README show. It runs a copy of LP Ranger
on the developer's own settings, the wallet included, so the copy is
bounded:

- **The copy can send no transaction.** Before the copy's server loads,
  the tool puts a block in its process: a request that would hand a
  transaction to the chain (`eth_send…`) is refused before it leaves,
  and the setting is locked so nothing loaded later can lift it. The
  tool says where the copy's dashboard is, where its wallet is unlocked,
  only once the copy's log shows the block in place. The copy also runs
  in dry-run mode and with auto-compound off, so its bot does not try.
- **The copy sends no Telegram alert:** its key file is written without
  the Telegram keys.
- **The password is never the tool's.** `.env` is not copied, so the
  copy cannot unlock its wallet by itself. The developer types the
  password into the copy's own dashboard, on `127.0.0.1`. The tool never
  asks for it and holds no code that reads it.
- **The copy runs apart.** It runs in an lxd instance that is given the
  copy's folder, the installed packages and Node.js to read only, and
  one port on `127.0.0.1`. The developer's own settings, records and
  caches are read once, as the copy is made, and never written.
- **The wallet's file is in the copy only while it runs.** The copy
  holds the encrypted wallet file, in the tool's own folder under
  `app-data/`, which git ignores. Ctrl+C removes the instance and the
  copy; `stop` removes both after a closed terminal.
- **The pictures show the developer's positions.** Privacy Mode is on in
  every picture, and a picture still shows the pools' coins, NFT ids and
  small dollar amounts. The tool writes pictures to its own folder and
  never into `docs/images/`: publishing one is the developer's step.

The tool's tests hold the block to that on the real ethers
(`util/test/dev-gallery-screenshots-send-block.test.js`). How it is
built is in
[the tool's engineering reference](util/gallery-screenshots/engineering.md).

### The Settings and Caches Transfer Tool

`npm run export-settings-and-caches` and
`npm run import-settings-and-caches`
(`util/end-user/settings-and-caches-transfer/`) carry everything an
installation keeps for its operator to another installation, by one file.
That file is made to leave the computer with the wallet in it, so the
tool is bounded:

- **The wallet and the api keys stay encrypted**, with the wallet
  password, as [Encryption at Rest](#encryption-at-rest) says. The tool
  never asks for the password, and opens neither. The rest of the file is
  not encrypted: the wallet's address, its positions, the settings and the
  records.
- **No secret of `.env` goes into the file**, or onto the screen.
  `PRIVATE_KEY`, `WALLET_PASSWORD` and `MORALIS_API_KEY` stand in `.env`
  as plain text. So an export leaves out every variable marked as a
  secret (`ENV_SETTINGS`, `src/lib/env-settings.js`) and every comment,
  and names the secrets it left out.
- **Only its owner can read the file** on Linux and a Mac, where it is
  written with mode 0600. Nothing but the operator removes it:
  `npm run clean`, `npm run reset-wallet` and the dashboard's ✕ Clear
  leave it in `app-data/util/settings-and-caches-transfer/`. An import
  saves one there too, of what it is about to replace. Each keeps opening
  with the wallet password it was written under, so a changed password
  protects none of them.
- **An import writes only the files LP Ranger keeps.** It refuses a
  transfer file that holds any other path, so none can replace LP Ranger's
  code or be written outside the installation. The rebalance log alone may
  go elsewhere, where the settings in the file keep it, and never over a
  file that is not the installation's own.
- **Import only a file you exported yourself.** The checksums in it find a
  file damaged on its way, not one changed on purpose: whoever can change
  the file can change them too. Its settings choose the rpc endpoints
  LP Ranger asks and the contracts it sends transactions to.
- **The program `xz` is started without a shell**, by its name and with
  arguments that never change, so nothing from a file or the command line
  reaches a command. It is ended once it has unpacked more than 512 MiB.
- **Its optional test runs LP Ranger on the developer's own wallet**,
  `npm run test:settings-and-caches-on-lxd`, in an lxd instance. That
  LP Ranger is bounded as [the gallery tool's copy](#the-gallery-tool) is:
  it can send no transaction and no Telegram alert, and the password is
  typed into its own dashboard alone. The instance, and the wallet's file
  in it, go as the test ends.

How it is built is in
[the tool's engineering reference](util/settings-and-caches-transfer/engineering.md).

### Secret Scanning

- **`secretlint`** (`npm run audit:secrets`) scans the files
  `SECRET_TARGETS` in `scripts/lint-targets.js` names: the app's Node code
  (`src/*.js`, `src/lib/`, `src/server/`, `src/bot/`), `scripts/`,
  `util/`, the `.env*` files and the json files at the repo's top level,
  but not the web client's `src/client/web/js/`. It uses the
  `@secretlint/secretlint-rule-preset-recommend` preset, which covers
  AWS, GCP, GitHub, Slack and other service tokens, and private keys in
  PEM form; it has no rule for a wallet's hex key or a seed phrase.
- **`eslint-plugin-no-secrets`** (wired into
  `eslint-security.config.js`) adds entropy-based detection
  (`tolerance: 4.5`, `additionalDelimiters: ['0x']`) so novel-format
  API keys that the preset misses still surface as warnings.

### Gitignore Enforcement

`test/gitignore.test.js` asserts that `.gitignore` covers `.env`,
`.env.*`, `*.keyfile.json`, the `app-config/*` glob, and the
`app-data/*` glob, while explicitly un-ignoring `.env.example`,
`app-defaults-for-user-configurable/`, `user-configurable/` (plus its
tracked `README.md`), and `app-data/README.md`. If a contributor
deletes one of those ignore lines, the test fails before the unsafe
change can merge.

## Cryptographic Primitives

Getting encryption wrong is one of the easiest ways to create a
vulnerability that looks secure but isn't. A home-grown cipher, a
reused random value, or a non-authenticated encryption mode can each
silently undermine everything the rest of the security architecture
provides. LP Ranger avoids these pitfalls by using only established
primitives and never inventing its own.

### No Custom Crypto

The app's own encryption calls Node's built-in `crypto` module —
`pbkdf2`, `createCipheriv('aes-256-gcm')`, `randomBytes`. The app
never implements its own hash, cipher, or MAC (message authentication
code). Two dependencies do the rest: the external `csrf` package
(pillarjs, widely deployed behind Express) composes the CSRF tokens,
and `ethers` signs transactions, checksums addresses, and generates a
wallet or derives its key from a seed phrase in the browser.

### Authenticated Encryption

AES-**GCM** (not CBC (Cipher Block Chaining)) is used everywhere so
ciphertext integrity is verified as part of decryption. Swapping to
an unauthenticated mode (CBC, CTR (Counter mode) without HMAC
(Hash-based MAC)) would make padding-oracle or bit-flip attacks
feasible, even against a local adversary with read access to
`app-config/`.

### Secure Randomness

All random material (PBKDF2 salt, AES-GCM IV, CSRF secret) comes from
`crypto.randomBytes()`. `Math.random()` is statistically biased and
predictable; using it for a salt or IV would reduce encryption strength
to the PRNG's (pseudorandom number generator) state-recovery
complexity.

**Lint enforcement:** `eslint.config.js` registers a
`no-restricted-syntax` pattern that bans
`Math.random()` calls everywhere but the tests, which use it for
fuzzing, with the message *"Use
crypto.randomBytes() instead of Math.random() — not cryptographically
secure."* The security lint's `security/detect-pseudoRandomBytes` rule
is also enabled as a second line of defense, catching calls to the
deprecated `pseudoRandomBytes` API.

## Input Validation & Data Modeling

Every piece of data that arrives from the outside — a config change
from the dashboard, a wallet address from a URL, a position identifier
from a deep link — must be validated before it touches internal state.
Accepting malformed or unexpected input is how bugs become
vulnerabilities: a garbled position key could route a rebalance to the
wrong pool, and an unvalidated config field could overwrite internal
bookkeeping.

### Composite Key Parsing

LP Ranger manages multiple positions simultaneously, so every
position-specific API call must identify **which position** it's
acting on. The identifier is a composite key — a dash-separated
string like
`pulsechain-0x1111111111111111111111111111111111111111-0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2-157149`
that encodes the blockchain name, the wallet address, the address of
the position manager contract that holds the NFT, and the NFT's token
ID. A malformed or missing key could route a config change, a
rebalance, or a stop command to the wrong position — or to no position
at all.

`parseCompositeKey()` in
[`src/lib/composite-key.js`](../src/lib/composite-key.js) validates the
format. Right to left, its dash-separated parts are the token ID, a
`0x`-prefixed contract and wallet, and the chain's name, which must be
present, without a `0x` part, and may hold a dash. Four routes parse the
key and answer `400` at once when it is missing or does not match:
`POST /api/config` (when its body holds a position's setting; a key
naming another chain is refused too), `POST /api/position/reload`,
`POST /api/position/rescan-prices` and `GET /api/is-position-managed`.
The routes that act on a running position look the key up as given
instead. `POST /api/rebalance` and `POST /api/compound` answer `400` for
a missing key and `409` for one that names no running position.
`DELETE /api/position/manage` answers `400` for a missing key; any other
key changes only the position that has it, and none when no position
does.

### Config Key Allowlist

When the dashboard saves a setting — say the user changes their
slippage tolerance from 0.5% to 0.75% — the browser sends a JSON
body like:

```json
{
  "slippagePctToken0": 0.75,
  "positionKey": "pulsechain-0x1111111111111111111111111111111111111111-0xCC05bf158202b4F461Ede8843d76dcd7Bbad07f2-157149"
}
```

to `POST /api/config`. A naive handler that merged every field from
that body into the config object would let an attacker inject
unexpected keys (for example, overwriting `status` to mark a
position as stopped).

LP Ranger prevents this with a strict `allowlist`. The route
(`_handleApiConfig`, `src/server/server-routes.js`) asks the bot to save
the body, and the bot's settings save (`src/bot/settings-save.js`) walks
two hardcoded arrays —
`GLOBAL_KEYS` (RPC URLs, gas fee limit, etc.) and
`SETTING_POSITION_KEYS` (slippage, threshold, timeout, auto-compound
settings, etc.) defined in `src/lib/bot-config-keys.js` — and copies only
those recognized names from the request body. Every other field is
silently dropped, the bot's own records among them: the HODL baseline
and the compound history are written by the bot alone, to
`app-data/position-records.json`. Each setting is then held to its
range by `src/lib/config-bounds.js` before anything is saved. A test fails
any key the route accepts without a check.
The outer layers (the localhost binding, the origin check and the
CSRF token) still stand in front of all of it. Because
the `allowlist` is a constant in the app's own code (never derived from
user input), the bracket access `diskConfig[k]` that merges each
field is safe — which is why `eslint-plugin-security`'s
`detect-object-injection` rule is disabled with a documented reason
in `eslint-security.config.js`.

### Checksummed Addresses

Every wallet and contract address in a composite key goes through
ethers' `getAddress()` (EIP-55 (Ethereum Improvement Proposal 55)
checksumming), and every address in a cache key or cache file name is
lower-cased (for example `cacheKey` and `liquidityPairScopeKey` in
`src/lib/cache-store.js`). Either way two spellings of one address name
one entry, so case-variant addresses cannot produce duplicate state
entries or cache poisoning.

### BIP-39 Seed Validation

Wallet import via seed phrase validates against the BIP-39 (Bitcoin
Improvement Proposal 39) word list
before key derivation runs, rejecting typos and near-matches with a
clear error rather than silently deriving a wrong key.

## Injection Prevention

Injection attacks trick a program into treating data as code. For
example, if a server builds a database query by pasting user input
directly into the query string, an attacker can type SQL commands
instead of a name and take over the database. LP Ranger doesn't use
a database, but the same class of attack applies to JavaScript's
`eval()` (which executes arbitrary code), `child_process` (which
runs shell commands), and `require()` (which loads modules). The
security lint flags any use of these that could accept untrusted
input.

### `eval` / `child_process` / Dynamic `require`

`eslint-plugin-security` runs in `npm run audit:security` and warns on
`detect-eval-with-expression`, `detect-child-process`, and
`detect-new-buffer`. `detect-child-process` exists because spawning
subprocesses with attacker-controlled arguments is a classic
command-injection vector. The rule flags only two forms: a
`require("child_process")` whose result is not kept in a variable, and an
`exec()` call whose first argument is not a literal. It does not flag
`execSync`, `spawn` or `spawnSync`, which are what the app's scripts and
server use, so each of those is held by review. The stop path's
`child_process` use is `scripts/_find-process.js`: `ps` (and `lsof`, where
`/proc` gives no working directory) to confirm that the PID from a PID
file is this install's server or, for `npm run delete-all-caches-and-logs`
and `npm run build-and-start -- --delete-all-caches-and-logs`, its
headless bot, or that each listener on the port is this install's server, and
`lsof` to find the listeners on the port when there is no PID file or it
is stale. Its commands are shell strings holding a port and a PID: the
port comes from the `PORT` setting, and the PIDs from a PID file, read
as a positive integer, and from `lsof`'s own answer; nothing a request
carries reaches them. The settings and caches transfer tool starts `xz`
with `spawn` and no shell
([The Settings and Caches Transfer Tool](#the-settings-and-caches-transfer-tool)).

Two `eslint-plugin-security` rules are disabled in
`eslint-security.config.js`:

| Rule | Why disabled |
| ---- | ------------ |
| `detect-object-injection` | Bracket access on config objects is intentional; keys come from server-owned `GLOBAL_KEYS` / `SETTING_POSITION_KEYS` arrays, never from the request body. Any key not in these allowlists is silently dropped before the bracket write. |
| `detect-non-literal-fs-filename` | See detailed explanation below. |

All other `eslint-plugin-security` rules — including
`detect-non-literal-require`, `detect-eval-with-expression`,
`detect-child-process`, `detect-possible-timing-attacks`,
`detect-pseudoRandomBytes`, and `detect-new-buffer` — are enabled
at `warn` severity.

**Why `detect-non-literal-fs-filename` is off:** This rule flags
every `fs` call where the path argument is a variable rather than a
string literal. In a web application that passes user input to
`fs.readFileSync()`, that's a real vulnerability — an attacker
could read `/etc/passwd` or overwrite system files. But LP Ranger
is a local-only Node server where **no user input ever reaches any
filesystem path**. Every `fs` call uses computed paths built from
`__dirname`, `path.join(cwd, CONSTANT)`, `os.tmpdir()`, or
server-owned config-scoped filenames.

The rule cannot distinguish `path.join(__dirname, "app-config",
"chains.json")` from `path.join(cwd, userInput)` — it flags both
identically. With the rule enabled, the codebase produces **~90
warnings** across `src/` and `scripts/`. Suppressing
each one with a per-line `eslint-disable-next-line` directive would
add 90 noise lines without improving security, because the
underlying condition — user-controlled paths reaching `fs` — does
not exist in this architecture. The actual defense against
filesystem-escape attacks is the `serveStatic()` path-traversal
guard (see [Path Traversal in Static Serving](#path-traversal-in-static-serving)
above), which operates at the HTTP route level, not at individual
`fs` call sites.

### Prototype Pollution

Modifying a built-in's prototype — e.g. `String.prototype.fooBar =
function myAttack() {...}` — lets an attacker change the behavior of
every string (or array, or object) in the running process from a
single assignment. ESLint's built-in `no-extend-native` rule blocks
this pattern at lint time, so any such assignment fails CI before it
can be merged. The rule is enabled in `eslint.config.js`'s shared
rules and applies to every file the linter sees.

### XSS (Cross-Site Scripting) / DOM Safety

The dashboard's rendered HTML is built from trusted sources only: the
Uniswap v3 SDK's numeric output, server JSON, on-chain event data, and
user-entered amounts that are either numeric or already-validated
addresses. There is no external script tag in
`src/client/web/index.html` — fonts are self-hosted via `@fontsource`, and the
only JavaScript is two bundles, the dashboard's and the User Manual's,
produced by esbuild from the audited `src/client/web/js/dashboard-*.js`
sources into `src/client/web/dist/js/`. Copy-to-clipboard
operations use `textContent`, never `innerHTML`, so pasted wallet
addresses cannot be reflected as executable markup. The custom rule
[`9mm/no-interpolated-innerhtml`](../eslint-rules/no-interpolated-innerhtml.js)
blocks any new `innerHTML` / `outerHTML` / `insertAdjacentHTML`
assignment whose right-hand side is an interpolated template literal
or a `+`-concatenated string — the specific sink patterns that turn
untrusted data into executable markup. Static string literals and
trusted-constant references (e.g. the disclosure HTML) remain
allowed, since those carry no attacker-controlled input.
`html-validate` (run as part of `npm run lint`) enforces structural
HTML correctness on every commit.

## Filesystem Safety

LP Ranger reads and writes files — config, caches, encrypted keys —
so it's important that an attacker can't trick it into reading or
writing files outside its own directory (for example, reading
`/etc/passwd` or overwriting a system file).

The paths `src/lib/` hands to `fs` are each a constant joined to the
working directory or to the app's own folder (`__dirname`), a path the
operator sets (the path variables in `.env`, such as `WALLET_FILE_PATH`,
and `logging.json`'s paths), or, under `node --test`, a test's temporary
folder. Nothing an http request carries reaches one of them. The two
transfer tools (`util/end-user/`) write files where a transfer file says,
and refuse every path but those of the files LP Ranger keeps. Atomic writes
(`.tmp` + `rename`) prevent partial-file corruption from an interrupted
shutdown. A save of `wallet.json` keeps an operator's `chmod 600`; how
it is saved, and put back from its save's copy after a crash, is in
docs/engineering.md, under `wallet.json` in "The app-config
Directory". The static-file serving guard (described in **Path Traversal
in Static Serving** above) provides the equivalent protection on the
inbound side.

## On-Chain / Transaction Security

LP Ranger's core job is sending blockchain transactions — removing
liquidity, swapping tokens, minting positions. Each of these
transactions costs real money (gas fees), moves real funds, and is
irreversible once confirmed. A stuck transaction, a duplicated
transaction, or a swap executed at a bad price can all cause financial
loss. The controls in this section protect the transaction pipeline
itself.

### Nonce Serialization

A single async-mutex rebalance lock in
[`src/bot/rebalance-lock.js`](../src/bot/rebalance-lock.js) serializes every
transaction across every managed position. Only one position signs at a
time (same wallet = same nonce). The lock has no timeout because
blockchains can hold a TX pending for days — a timeout would free the
lock while the nonce is still occupied and cause every subsequent TX to
fail with "could not replace existing tx." The holder runs the TX
recovery pipeline to completion before releasing.

### TX Recovery Pipeline

`_waitOrSpeedUp()` in `src/bot/tx-speedup.js` wraps the `tx.wait()` of every
send that goes through `sendTx.sendTransaction` — approve, the
removeLiquidity multicall, the V3-router swap, mint, and the compound's
collect and increaseLiquidity. It recovers a stuck transaction in four
phases: **wait → speed-up (the chain's `speedUpGasBump`, 1.5× on
PulseChain) → wait → auto-cancel (zero-value self-transfer)**. So a
cancel goes out within `TX_CANCEL_SEC` (60 minutes by default) instead of
the wallet staying blocked. That holds even when the speed-up cannot be
sent: the original is then waited on alone, under the same clock, and the
cancel still follows.

Once the cancel is out, the move's own transaction, its speed-up and the
cancel compete for one nonce, and the pipeline reports whichever took it:

- **The cancel** — the move did not happen.
- **The move's own transaction** — mined while the cancel was pending, or
  already mined when the cancel was refused as "nonce too low". The move
  happened, and is reported as confirmed rather than cancelled.
- **A transaction sent from the wallet outside the bot** — the move fails,
  naming it.

A cancel that cannot be sent is logged as leaving the nonce possibly still
stuck, and the move fails; what the wallet is left holding is reported,
not assumed. The aggregator sends its swap outside this entry point, with
its own timeout, cancel and re-quote loop. Every phase logs its state, so
a stuck transaction can be traced afterwards from the log.

The aggregator's loop exists to prevent a second swap. A swap and the
cancel sent to displace it share one nonce, so at most one of them can
ever mine. Until a receipt names the winner, the swap may still land, and
both alternatives — re-quoting at the next nonce, or letting the failure
reach the V3 router fallback — would swap the same balance a second time.
So the loop asks the chain for a receipt on each hash before it does
anything:

- **The swap's receipt** decides by its `status`, since a reverted
  transaction has a receipt too. `1` means it landed, and it is returned
  as the swap: a re-quote would be the second swap. `0` means it consumed
  the nonce without moving funds, so a re-quote is right.
- **The cancel's receipt** closes the nonce to the swap, and a re-quote
  follows at the next one.
- **No receipt for either** means the swap can still mine. The rebalance
  fails, naming the nonce, and nothing further is sent.

Every way the cancel itself can fail reaches that same question rather
than being raised as an error, because an error leaving the aggregator
carries no flag, and the router fallback reads an unflagged error as "no
swap happened".

**What the operator is left with when neither has mined.** This is not
a rebalance that simply did not happen.
The swap runs after liquidity has been removed, so the position is drained
and un-minted, and the swap at that nonce **can still mine at any time** —
the tokens may therefore be swapped minutes later by a transaction nothing
is waiting on. The next poll recomputes from the wallet's actual balances,
so it works from truth rather than from an assumption, but its own swap
goes out at the following nonce and cannot mine ahead of the stuck one.
The position can therefore stay drained across several cycles until that
nonce resolves. That is a delay, visible in the log with the nonce and the
hash named; a second swap of the same balance is money.

### RPC Failover

A wallet read or a broadcast that reaches a dead endpoint is an
availability problem, not a custody one, so the mechanism is documented
where the rest of the runtime is: see
[RPC Failover](engineering.md#rpc-failover) in the engineering
reference. What matters here is the property it preserves — no
transaction is sent twice because an endpoint changed underneath it.
Broadcast failover rebinds the `FailoverNonceManager`, whose fresh
nonce comes from chain state rather than from a delta carried over from
the endpoint that failed. A receipt is first asked of the endpoint that
broadcast; if that endpoint stops answering, the wait asks the others.
An endpoint that has not seen the transaction answers with no receipt,
which the wait reads as still pending, never as a reason to send at a
new nonce.

### Slippage Guards

A swap's minimum output is set from a quote, not the spot price: on the
V3 router, a `staticCall` quote less the slippage (`amountOutMinimum`);
on the aggregator, the guaranteed price it quotes for the slippage sent
with the request. If the quoted price impact exceeds the slippage setting
(`_checkSwapImpact()` in `src/bot/rebalancer-swap-impact.js`), the swap is
aborted, and the bot makes no further automatic rebalance of that
position until the operator changes a Slippage setting or clicks
Rebalance Now. An aggregator quote that names no price impact is
refused outright. This prevents low-liquidity pools or aggressive
aggregator routes from silently draining the position on a single TX.

### Swap Gates (Dust + Gas)

Every swap call site (initial rebalance swap, post-swap corrective loop,
and the ratio-correcting compound swap) routes through a single
helper, `shouldSkipSwap()` in [`src/bot/swap-gates.js`](../src/bot/swap-gates.js).
Two gates run in a fixed order:

1. **Dust gate (first).** Skip when the swap value (in USD) is below the
   gold-pegged dust threshold. Each caller reads the gas price
   (`estimateSwapGasUsd`) before it asks the gates, so a swap skipped as
   dust has still made that read; running first means a swap below the
   threshold is reported as dust, whatever its gas would cost.
2. **Gas gate.** Skip when the swap's estimated gas would cost more than
   `gasFeePct` of its value: the global setting in Settings → Gas Fee
   Threshold, 1% as shipped. Every swap passes it as a ratio, from
   `gasFeePctToRatio`. Comparison is strict `>`, so a ratio of exactly
   the setting still passes.

When either gate trips, the caller proceeds without swapping. For
rebalance, that means minting with the unswapped balances and letting
the corrective loop or the post-rebalance residual sweep handle any
leftover. For compound, that means offering just the collected fees:
the position takes what fits its ratio, and the rest stays in the wallet
as a residual to be folded back in on the next rebalance.

The gas estimate uses `provider.getFeeData()` × a configurable swap-gas
units estimate (`config.CHAIN.aggregator.estimatedSwapGasUnits`,
500000 on PulseChain). When `getFeeData()` throws or returns nothing usable,
`estimateSwapGasUsd()` returns 0 — the gas gate degrades to a no-op
rather than blocking swaps on a flaky RPC.

### Atomic Multicall

The 9mm Pro `NonfungiblePositionManager` requires
`decreaseLiquidity` and `collect` to execute atomically — between them,
any other transaction could reprice or front-run the liquidity that was
just accounted for.

**Lint enforcement:** The custom ESLint rule
[`9mm/no-separate-contract-calls`](../eslint-rules/no-separate-contract-calls.js)
(configured with the pair `[["decreaseLiquidity", "collect"]]`) walks
each function scope and errors if both calls appear as separate
`await`ed transactions. Wrapping them inside `encodeFunctionData(...)`
for `multicall` is recognized as the safe pattern and exempted. Any new
atomic pair can be added to the rule's `pairs` option in one line.

### BigInt Precision

EVM (Ethereum Virtual Machine) token amounts in 18-decimal tokens
routinely exceed JavaScript's
2⁵³ integer precision. Silent truncation there would under-report
balances and, worse, under-request minimum-out in swap calldata.

**Lint enforcement:** The custom ESLint rule
[`9mm/no-number-from-bigint`](../eslint-rules/no-number-from-bigint.js)
blocks unsafe casts *from* a BigInt *to* a JavaScript `Number`. The
BigInt is the value being cast — it holds the full-precision integer
returned from an on-chain read (wei amounts, pool liquidity, reserve
balances). The rule flags the four JavaScript constructs that perform
this cast: `Number(x)`, `parseFloat(x)`, `parseInt(x)`, and unary `+x`.

To tell which variables hold such a BigInt without requiring a
full type inference, the rule matches variable *names* against the
regex `/^(liquidity|rawBalance|reserve[s]?|weiAmount)$/i`. These are
the four names this codebase uses by convention for wei-scale BigInts
straight from the chain. Casting any of them silently rounds the
value to the nearest IEEE-754 double — under-reporting balances and,
worse, under-requesting minimum-out in swap calldata — so the rule
errors at lint time.

The correct pattern is to keep the BigInt through all arithmetic and
only convert at the very end, after scaling down with
`ethers.formatUnits(bigint, decimals)` (which returns a decimal
string) and then calling `parseFloat` on that string. Per-line
`eslint-disable-next-line` directives are allowed only with a
`-- Safe: <reason>` comment documenting why the cast is acceptable at
that call site; the current ones, two sites doing approximate sqrtPrice
math and one zero check, are listed in
[Code Review Controls](#code-review-controls).

## Supply Chain & Dependencies

LP Ranger depends on third-party npm packages for cryptography, EVM
(Ethereum Virtual Machine) math, and other core functions. A
compromised package — one where an attacker publishes a malicious
update — could steal your private key at runtime without changing a
single line of LP Ranger's own code. This section describes how the
dependency surface is kept small, audited, and pinned so that known-
good versions can't be silently replaced.

### Reputable-Package Philosophy

LP Ranger deliberately prefers well-vetted npm packages over in-house
implementations for every security-sensitive concern: `csrf` for
tokens, `ethers` for EVM math and checksumming, `async-mutex` for the
rebalance lock, `@uniswap/v3-sdk` + `jsbi` for exact sqrtPrice
arithmetic, and `navigo` for client-side routing. The reasoning is
that rolled-in-house crypto or lock implementations are almost always
worse than the widely-deployed alternative, and a CVE (Common
Vulnerabilities and Exposures advisory) in a popular package is
discovered and patched far faster than one in a one-off module. The
`"dependencies"` block in `package.json` is intentionally
small so the review surface stays tractable.

`crypto-price-fetchers`, the owner's own package of the code his
projects share, comes from npm, by a range of its versions from 2.2.0,
as every other dependency does. LP Ranger takes its key store from it,
the module that
asks for, checks, encrypts and reads api keys in LP Ranger's own key
format, which the api-key tool calls (see
[The Api-Key Tool](#the-api-key-tool)). The app itself takes three
things from it: the types of a CoinGecko key with the header each goes
in, the header a DexTools key goes in, and the function that holds a
request to a time limit. Every address the app asks and every figure it
runs by, each time limit included, is LP Ranger's own setting, the
check of a CoinGecko key at its save among them. The lockfile records
the version installed, so `npm ci` installs that version and no newer
one.

When a transitive dependency has a known issue, the first response is
to **delete `package-lock.json` and regenerate it** (`npm install`).
Stale lockfiles pin old transitive versions even when the parent's
caret range already accepts the fix — most advisories resolve this
way without any code change. `"overrides"` in `package.json` are a
last resort, used only when the parent's declared range genuinely
excludes the patched version (e.g. an exact pin like `"1.0.0"`).

### Pinned Production Releases

End-user installs are a **supply-chain security boundary**. When a
release is published, the workflow in `.github/workflows/release.yml`
checks out the release's tag, installs from its committed lockfile
(`npm ci`), builds the bundles (`npm run build`), and uploads one
tarball of the tree, with a SHA-256 checksum file beside it. The
tarball carries `package-lock.json`, which names the exact version and
integrity hash of every package in the tree that `main` was tested
against, so the end user's `npm ci` installs that tree and no newer
one; `package.json` itself keeps its caret ranges. It also carries the
prebuilt bundles in `src/client/web/dist/`, so the end user's machine
never runs esbuild on potentially-compromised source. It leaves out
`.git`, `node_modules`, `tmp`, `.github`, `logs`, the json files in
`app-config/user-configurable/` and `app-data/`, and
`app-data/scan-cache/`. Each outside action the workflow uses is pinned
to a full commit SHA, its checkout keeps no credentials
(`persist-credentials: false`), and it restores no cache, so nothing
another workflow's run saved can reach the tarball. The tarball users
download from GitHub Releases is therefore byte-identical across
installs on the same tag.

The install instructions in [`README.md`](../README.md) mandate
`npm ci` (not `npm install`) — `npm ci` verifies the lockfile's
integrity hashes, refuses to mutate the lockfile, and deletes any
stray `node_modules` before installing. Combined, these steps close
off three concrete supply-chain attack classes: compromised newer
versions (like the `event-stream` / `ua-parser-js` / `colors.js`
pattern), transitive typosquatting/version confusion, and
reproducibility drift between the graph the maintainer tested and
the graph the user receives. See
[Dependency Management](engineering.md#dependency-management) for the full release
workflow, lockfile controls, lifecycle-script handling
(`--ignore-scripts` usage), and inventory of runtime vs devDependency
packages.

### `npm audit`

`npm run audit:deps` runs `npm audit --audit-level=high --omit=dev`: it
fails on a high or critical advisory in the tree that ships, the
dependencies without the development tools (why:
[CLAUDE-SECURITY.md § Advisories with no fix available](claude/CLAUDE-SECURITY.md#advisories-with-no-fix-available)).
It then runs `npm run audit:zizmor`, which checks the release of zizmor,
an outside project's checker of GitHub Actions workflows for security
problems, which the lint runs
([GitHub Actions Workflows](#github-actions-workflows)).
`npm run check` runs the same gate, and writes a full `npm audit --json`
report, development tools included, to
`test/report-artifacts/raw-data/npm-audit.json`; `npm run audit:deps:all`
audits that full tree by itself. The threshold is `high` so moderate
advisories don't fail CI, but the full tree's severity breakdown
(critical / high / moderate / low) is displayed in the check-report
summary and PDF on every run, so nothing moderate sits unnoticed for
long.

One known ecosystem-wide advisory is accepted rather than patched: the
`elliptic` package (reachable transitively through `@uniswap/v3-sdk`)
carries a long-standing timing-side-channel finding in its ECDSA
(Elliptic Curve Digital Signature Algorithm) signing path. The advisory has no fix available from the upstream
maintainer, and the vulnerable function is not on any code path we
exercise — LP Ranger uses `ethers` for wallet signing, not
`@uniswap/v3-sdk`'s internal ECDSA helpers. The residual risk is
accepted here rather than patched in-house because override-forking
`elliptic` would fork every Uniswap SDK consumer that depends on it.
The advisory is re-checked on every release; if a fix lands upstream,
a lockfile regeneration or (if needed) an override is the path to
pin the update.

### CI Enforcement

The security audits run as three independent jobs in
`.github/workflows/security-audit.yml` (`audit:deps`, `audit:security`,
`audit:secrets`) so each one can be individually required in branch
protection. All three also run locally under `npm run check`.

## Runtime Hardening

Even with good architecture, a running process can fail in ways that
either crash silently (hiding bugs) or stay alive in a broken state
(hiding worse bugs). These measures ensure the process fails loudly
on real errors, shuts down cleanly when asked, and doesn't leave
transactions hanging.

### Strict Mode Everywhere

`"use strict"` is required at the top of every source and test file,
enforced by ESLint's `strict: ["error", "global"]` rule. This eliminates
silent global-variable creation, accidental octal literals, and other
non-strict footguns.

### Error Guard

[`src/server/server-error-guard.js`](../src/server/server-error-guard.js) installs
`uncaughtException` and `unhandledRejection` handlers that downgrade
transient RPC errors (`TIMEOUT`, `NETWORK_ERROR`, `SERVER_ERROR`) to a
non-fatal warning but still crash the process on any other uncaught
error, so real bugs are never silently swallowed.

### Graceful Shutdown

`POST /api/stop-when-all-clear` (CSRF-protected like every other
mutating route) marks the app stopping for good, so no position starts
and no rebalance, compound or Reload begins after it
(`src/bot/app-phase.js`). It then calls `positionMgr.stopAll()`, waits for
every scan still running, and exits cleanly so nonces are not left
hanging. Each position's stop waits for a rebalance or compound under
way, a position still starting included, so none is cut off
(`src/lib/stop-when-all-clear.js`). A repeat of the request changes
nothing. The recommended way is `npm run gentle-stop`, which sends it
and prints what the server is still finishing.
`npm stop` sends SIGTERM to the PID in `tmp/lp-ranger.pid`, running
Ctrl+C's `shutdown` handler: a force-stop, exiting within three seconds
whatever is under way. The headless bot, which serves no http, takes
the same held stop from the signal SIGUSR2, sent to the PID in
`tmp/lp-ranger-bot.pid`; Ctrl+C and SIGTERM are its force-stop. Only
the account it runs as, or root, can signal it, so its stop opens
nothing to the network. A file LP Ranger cannot read or write stops it
the same held way, with two differences: the server stops answering at
once, refusing every request while it keeps its port, and no scan is
waited for (`src/lib/stop-on-file-problem.js`). See
[Stopping a Running Install](npm-project-commands.md#stopping-a-running-install).

## Code Review Controls

Security bugs hide most easily in large, complex files that no single
reviewer can hold in their head. The rules in this section keep files
small and functions simple, so every change is reviewable — and
enforce that security-sensitive deviations are documented rather than
silently introduced.

The `max-lines: 500` (skipBlankLines, skipComments) and
`complexity: 17` ESLint rules keep every file and function small
enough that a human reviewer can hold the whole control flow in their
head. Files that exceed the limits must be split; a disable directive
cannot silence them in the server code. The main pass ignores unused
directives, but the security pass reports every directive that
suppresses nothing there, runs none of the quality rules, and fails on
a single warning. So a directive silencing `max-lines` or `complexity`
in `src/`, `scripts/` or `util/` fails
`npm run audit:security`. The dashboard's `src/client/web/js/dashboard-*.js` files
are outside the security pass, so there the rule is held by review.

The only directives allowed are per-line `eslint-disable-next-line`
comments for a security rule, each with a `-- Safe: <reason>` comment
documenting why the deviation is intentional. Current exceptions:

| File | Line | Rule | Reason |
| ---- | ---- | ---- | ------ |
| `src/bot/hodl-baseline.js` | 49 | `9mm/no-number-from-bigint` | Approximate float math for sqrtPrice display |
| `src/bot/range-math.js` | 309 | `9mm/no-number-from-bigint` | Approximate float math for sqrtPrice display |
| `src/bot/position-detector.js` | 190 | `9mm/no-number-from-bigint` | Zero-check only |
| `scripts/check-report-parse.js` | 283 | `security/detect-unsafe-regex` | Input is deterministic TAP v14 from `node --test` |
| `scripts/import-wallet.js` | 96 | `security/detect-possible-timing-attacks` | Comparing two user-entered password strings for confirmation, not verifying a secret |

Whole files are never excluded from linting. Every exception is a
single `eslint-disable-next-line` comment. It sits on the exact line
that needs it. It must carry a `-- Safe: <reason>` note explaining
why.

A few paths do bypass ESLint. Generated and third-party output is
skipped: `node_modules/`, `coverage/`, `src/client/web/dist/`, and
`*.min.js`. The four hand-authored pages in `src/client/web/` —
`index.html` (the dashboard), `help-and-user-manual.html` (the user
manual), `disclosure.html` (the Disclosure) and `screenshot-gallery.html` —
are also outside ESLint's scope, but that's because they're markup, not
JavaScript. They aren't left unchecked: `npm run lint` and `npm run check`
run `html-validate` on every `src/client/web/*.html`.

**Two ESLint passes.** ESLint runs twice over the same sources, each
time with its own config. (stylelint, html-validate, markdownlint-cli2
and secretlint are separate programs.)

- The **main pass** (`npm run lint`, `eslint.config.js`) enforces code
  quality. Among its rules: `complexity <= 17`, `max-lines <= 500`,
  `no-unused-vars`, `no-var`, `prefer-const`,
  `eqeqeq`, `strict`, `no-extend-native`, a `no-restricted-syntax` ban
  on `window.*` assignment and `Math.random`, and the custom rules
  `9mm/no-separate-contract-calls`, `9mm/no-fetch-without-csrf` and
  `9mm/no-interpolated-innerhtml`.
- The **security pass** (`npm run audit:security`,
  `eslint-security.config.js`) enforces the security rules, from
  `eslint-plugin-security`, `eslint-plugin-no-secrets` and the custom
  `9mm/no-secret-logging` and `9mm/no-number-from-bigint`. Its rules are
  `warn`, apart from the two turned off on purpose (see
  [Injection Prevention](#injection-prevention)), and the
  command passes `--max-warnings 0`, so any finding fails the build. This
  pass decides whether a per-line exception stands.

The main config loads `eslint-plugin-security` without enabling its
rules. Loading a plugin registers its rule names; a rule's severity
decides whether it fires. The main pass reads the same files as the
security pass and so meets the security directives too, and without the
names registered it would stop with "Definition for rule not found".
Two of the plugin's rules, `security/detect-unsafe-regex` and
`security/detect-possible-timing-attacks`, are also pinned `off` there;
the rest are left unconfigured, which is also off.

A per-line exception is for a rule that flags code that looks dangerous
but is safe in context: `detect-unsafe-regex` on a regex that only ever
runs against a known local file, say, or `detect-possible-timing-attacks`
on a comparison that confirms two copies of a user-entered password
rather than checking a secret. The directive skips that one line, its
`-- Safe:` comment says why, and the rule stays on everywhere else.

### Build and Infrastructure Scripts

Every Node module in `scripts/` — the build, the check and report
pipeline, font management, state management, server lifecycle and the
auxiliary tools — is subject to the **same checks** as application
source code:

- **ESLint (main)** — `scripts/` is in the main config's file list and
  its Node-source section, so every script meets the same rules as
  `src/`.
- **Security lint** — `npm run audit:security` runs the security pass
  over `SECURITY_TARGETS` from `scripts/lint-targets.js`, which includes
  `scripts/`. The scripts' per-line exceptions are in the table above.
- **Secret scanner** (`secretlint`) — `npm run audit:secrets` runs
  `scripts/audit.js --secrets` over `SECRET_TARGETS` from the same
  file.
- **Prettier** — `format` and `format:check` both run
  `scripts/format.js`, which reads the one target list in
  `scripts/lint-targets.js`; `npm run lint` calls `format:check`, and
  the pre-commit hook runs `npm run lint`.

This means a compromised or careless infrastructure script cannot
silently bypass the same quality and security gates that protect
the application code — there is no "scripts are just tooling"
carve-out.

### GitHub Actions Workflows

The `.github/workflows/*.yml` files that drive CI are themselves
held to three gates of `npm run lint` and `npm run check`: Prettier
`--check` for shape and formatting, `actionlint` for workflow
correctness, and zizmor for security problems. The
`actionlint` binary is installed as a devDependency
(`github-actionlint`, an npm wrapper that downloads the official
`rhysd/actionlint` Go binary the first time it runs, into
`~/.github-actionlint/` or the folder `ACTIONLINT_CACHE_DIR` names, with
no install script) so that every check
run on every developer machine and in CI uses the same pinned
version. There are no rule-selection knobs — actionlint runs its
full default rule set on every workflow file, and any new finding
fails `npm run check`.

`run-zizmor`, a command of crypto-price-fetchers, runs zizmor from its
official release. The first run downloads the release's archive for
the computer's system, checks its SHA-256, and the program's in it,
against those crypto-price-fetchers pins, and keeps the program in
`node_modules/.cache/zizmor/`. Each later run checks the kept program's
SHA-256 again, and downloads it again when it has changed. zizmor runs
offline
(`--offline`), so it asks GitHub nothing. `npm run lint` and
`npm run check` run it with `--min-severity high`: a finding of high
severity fails them, and one of lower severity is not reported.
`npm run audit:zizmor` downloads every archive of the release and checks
each, running nothing.

Every workflow names each action it uses by the full commit SHA of one
of the action's releases, with its version in a comment
(`actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803 # v6.1.0`).
A tag such as `v6` is a name the action's owner can move to other code;
a commit cannot be moved. zizmor reports an action named by a tag as a
finding of high severity (`unpinned-uses`). The Pages workflow gives
`pages: write` and `id-token: write`, the permissions a deploy to Pages
uses, to its deploy job alone; its build job, which runs `npm ci` and
the site builder, has none. zizmor reports a permission broader than its
jobs use (`excessive-permissions`): a write permission given to a whole
workflow of more than one job, where it reaches every job, at high
severity; a workflow with no `permissions` block, whose jobs take the
repository's default permissions, at medium severity, which fails no
gate.

The security-relevant checks actionlint performs are:

- **Script-injection detection** — flags `${{ ... }}` expressions
  containing untrusted inputs (e.g. `github.event.issue.title`,
  `github.head_ref`, PR body, branch names) interpolated directly
  into a `run:` block. This is the standard GitHub Actions
  command-injection vector: an attacker who controls a PR title
  could inject shell metacharacters that execute on the runner with
  whatever permissions the workflow has. actionlint forces the
  workflow to route untrusted input through an environment variable
  instead, where shell quoting is the runner's job, not the YAML
  templater's.
- **Hardcoded credentials** — flags plaintext secrets in
  `services:` and `container:` configurations (database passwords,
  registry credentials), pushing them through `${{ secrets.* }}`
  instead.
- **Permissions** — checks that each `GITHUB_TOKEN` permission a
  workflow names is a real scope, given an access level it takes.
  Whether a permission is broader than its jobs use is zizmor's
  check, above.

Beyond security, actionlint also catches the everyday workflow
bugs that would otherwise only surface as a red CI run: unknown
context fields, invalid `runs-on:` labels, broken `needs:`
references, malformed cron expressions, deprecated action versions,
and YAML syntax that GitHub will silently accept but never execute
correctly. Catching these in `npm run check` instead of in CI keeps
the feedback loop local and prevents a broken-workflow commit from
reaching `main`.

## Test-Time State Protection

`scripts/check.js` copies the operator's files — those in
`app-config/user-configurable/`, `app-data/`, `app-data/scan-cache/` and
the LP Position Accounting Ledgers' folder inside it,
except each directory's `README.md` — to a fresh temporary directory, wipes
the live copies, runs the test suite against vanilla state, and restores
the originals in a `finally` block. Until then SIGINT, SIGTERM and SIGHUP
are caught, so an interrupt still restores the files before the process
exits. A test that creates a stub config or keyfile therefore never
clobbers live user state: one that believed it had written to
`app-config/user-configurable/wallet.json` was writing where the live file
had been wiped, and the original comes back afterwards. Outside the gate,
under `node --test`, most of the operator's files a test could write are
the test process's own, and no `.env` is read; docs/claude/CLAUDE-TESTING.md
§ "Temp folders" lists them, those that are not redirected, and how a
test names paths of its own. The gate fails a run whose tests changed
`app-config/user-configurable/`, `app-data/` or the shipped settings.
