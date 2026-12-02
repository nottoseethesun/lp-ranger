# The Api-Key Tool — Engineering Reference

How the api-key tool is built: its files, the key store it calls, the
forwarder's rules, and its tests.

The api-key tool is this repo's command-line tool for the api keys of
the price services LP Ranger asks (DexTools, CoinGecko, Moralis): it
keeps them encrypted in LP Ranger's key file, and forwards a developer's
requests to a service with a saved key added. Using it is covered in
[`user-manual.md`](user-manual.md), and every command in
[`commands.md`](commands.md).

## Contents

- [Where It Lives](#where-it-lives)
- [The Key Store It Calls](#the-key-store-it-calls)
  - [What the Tool Takes From It](#what-the-tool-takes-from-it)
  - [What the Tool Leaves Out](#what-the-tool-leaves-out)
  - [One Key File, Two Readers](#one-key-file-two-readers)
- [The Password Is Typed](#the-password-is-typed)
- [The Forwarder](#the-forwarder)
  - [A Request, Step by Step](#a-request-step-by-step)
  - [The Session File](#the-session-file)
  - [How It Ends](#how-it-ends)
- [Tests](#tests)

## Where It Lives

The tool is one of the `util/` tools, in a folder of its own,
`util/dev/api-keys/`, run as `npm run api-keys` or
`node util/dev/api-keys`:

| File | What it holds |
| ---- | ------------- |
| `index.js` | The entry point: the commands, declared with `commander` (the package LP Ranger's command lines parse their arguments with), the `serve` command, and what every command works with: the key file, where lines go, how a question is asked. |
| `key-services.js` | The three services whose keys the tool keeps, and the four targets a request can be forwarded to. |
| `keep-keys.js` | The list, the saving of a key, `check-password`, and the opening of the saved keys for the forwarder. |
| `forwarder.js` | The forwarder: a small http server that sends a request on with a key added. |
| `session-file.js` | The file that says how to reach a running forwarder. |
| `ask-through.js` | The `ask` command: one request through the forwarder. |

Its tests are in `util/test/`, with every other `util/` test.

## The Key Store It Calls

The tool does not encrypt, prompt for, or check a key itself. It calls
the key store of crypto-price-fetchers, another of the owner's
repositories, which holds code the owner's projects share. LP Ranger installs it
from GitHub (`package.json`: `github:nottoseethesun/crypto-price-fetchers#main`;
the lockfile holds the commit), and the tool loads its
`crypto-price-fetchers/api-key-store` module. That module is LP Ranger's
own key format made into a module: an entry it writes is one LP Ranger's
reader opens, and the reverse.

### What the Tool Takes From It

| From the key store | What it does for the tool |
| ------------------ | ------------------------- |
| `SERVICES` | Each service: its name in the key file (`dextools`, `coingecko`, `moralis`), its name in messages, and the check that asks it whether it takes a key. A service whose keys come in types, as CoinGecko's do, has a check for each type. |
| `enterApiKey` | Asks for one key at a prompt, has the service check it, and saves it, encrypted, only once the service takes it, with its type for CoinGecko (`coingeckoKeyType`). |
| `savingPassword` | Asks once per run for the password keys are saved with: one that opens the keys already saved, with three tries, or, for a file with no key, a new one typed twice. |
| `checkPasswordOpensKeys` | Says whether a password opens every key in the file. |
| `hasEncryptedKey`, `savedKeyType`, `savedServices`, `loadEncryptedKey` | Read the key file. |
| `COINGECKO_KEY_TYPES` | The address and header of each of CoinGecko's two apis, for the forwarder's targets. |

The DexTools and Moralis targets take their address and header from the
same repository's clients (`crypto-price-fetchers/dex-prices/dextools`,
`.../moralis`). So the tool holds no address of its own.

The package is an ES module, and LP Ranger's files are CommonJS; Node
loads the one from the other with `require`.

### What the Tool Leaves Out

The key store also has a manager of its own, an order of priority kept
in the key file, a project `config.json` that lists the services, and a
shell script that keeps the password in a terminal's environment. The
tool uses none of them: LP Ranger names its services in
`key-services.js`, and the password is typed (below).

### One Key File, Two Readers

The key file, `app-config/user-configurable/api-keys.json`, is read by
the key store, for the tool, and by LP Ranger's own reader
(`src/lib/api-key-store.js`), for the app. The tool asks the app's
reader for the file's path (`apiKeysPath`), so both read one file.

The key store checks the whole file against its schema each time it
reads it, and refuses a file with an entry it does not know. It knows
`<service>Encrypted` for any service name, `coingeckoKeyType`, and
`priority`. So nothing else may be written into the key file, and a
CoinGecko key is always saved with its type: a file with
`coingeckoEncrypted` and no `coingeckoKeyType` stops the tool, with the
problem named.

## The Password Is Typed

The key store takes the password from the environment variable
`API_KEYS_PASSWORD` when it is set, and asks for it otherwise. The tool
hands the store an empty environment (`env: {}` in the store's spec,
`_runOf` in `index.js`), so the store always asks. In LP Ranger the
keys' password is the wallet's, and a variable in a terminal's
environment can be read by every program started from that terminal.

Every question is asked through LP Ranger's own prompt
(`askPassword`, `src/lib/ask-password.js`), which shows nothing of what
is typed. When there is no terminal to type into, that prompt says so
and answers `null`; the tool ends the run there, with exit status 1.

## The Forwarder

`serve` opens the saved keys (`openSavedKeys`, `keep-keys.js`) and
starts the forwarder (`startForwarder`, `forwarder.js`): an http server
on `127.0.0.1`, the address of the machine itself, on a port the system
picks. It holds the opened keys in a `Map` in its own memory.

### A Request, Step by Step

A request names a target, then a path: `/dextools/standard/v2/blockchain`.
For each request the forwarder:

1. refuses anything but `GET`, with http status 405;
2. refuses a request whose `x-api-keys-access` header does not hold the
   access word, with 403. The two are compared with
   `crypto.timingSafeEqual`, in a time that does not depend on where
   they differ;
3. refuses a target that is not in `TARGETS` (`key-services.js`), with
   404;
4. refuses a target whose service has no key opened, with 409;
5. puts the path after the target's address and refuses a result that is
   not below that address, as a path with `..` can give, with 400;
6. asks the service, with the key in the target's header and
   `redirect: "manual"`, so a redirect to another address is passed back
   to the caller and not followed with the key;
7. answers with the service's status and body, and its `content-type`
   and `retry-after` headers, and prints one line: the target, the path
   and the status.

A request that cannot be sent on, as when the service cannot be reached,
is answered with 502 and the reason.

### The Session File

The forwarder makes its access word as it starts (24 random bytes, as
hex). `serve` writes it, with the port, to
`app-data/util/dev/api-keys/session.json` (`session-file.js`), through a
temp file beside it, readable by its owner alone (mode 0600). `ask`
reads the two there. Under `node --test` the file goes to a temp folder
of the test process's own.

### How It Ends

A timer is started again at each request. When it runs out, after
`--idle-minutes` with no request (30 as declared in `index.js`), the
forwarder closes itself. At Ctrl+C or a `SIGTERM`, the signal a system
sends a program to stop it, `serve` closes it the same way. Either way
`serve` then removes the session file and ends; the keys go with the
process.

## Tests

The tests run under `npm run check` with the rest of `util/test/`. None
reaches a service: a stand-in answers in each service's place, and the
key file and the session file are the test process's own.

| File | What it holds the tool to |
| ---- | ------------------------- |
| `util/test/dev-api-keys-keep.test.js` | The list; a key saved only once its service takes it, with its type, and opened by LP Ranger's own reader; a refused key and a refused password saving nothing; the password typed even with `API_KEYS_PASSWORD` set; `check-password`; no key or password in any line printed. |
| `util/test/dev-api-keys-forwarder.test.js` | A request sent on below the target's address with the key in its header; each refusal; the idle end; `serve` and `ask` end to end; no key or password in anything printed or in the session file. |
