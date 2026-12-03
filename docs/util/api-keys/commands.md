# The Api-Key Tool — Commands

Every command of the api-key tool, what it does, and what to type.

The api-key tool is this repo's command-line tool for the api keys of
the price services LP Ranger asks: it keeps them encrypted in LP
Ranger's key file, and forwards a developer's requests to a service with
a saved key added. Companion to [`user-manual.md`](user-manual.md),
which covers using it, and to [`engineering.md`](engineering.md), which
covers how it is built. This file covers how to drive it.

---

## Table of Contents

- [Running a Command](#running-a-command)
- [Getting Help on Any Command](#getting-help-on-any-command)
- [The Commands](#the-commands)
- [Arguments and Options](#arguments-and-options)
  - [`set`](#set)
  - [`serve`](#serve)
  - [`ask`](#ask)
- [Exit Status](#exit-status)
- [Command Notes](#command-notes)
  - [What Goes to Which Stream](#what-goes-to-which-stream)
  - [The Key File and the Session File](#the-key-file-and-the-session-file)
  - [Running Alongside LP Ranger](#running-alongside-lp-ranger)

---

## Running a Command

Run the tool from LP Ranger's folder. `npm run api-keys` runs it with
no command; a command and its arguments go after a `--` separator, which
tells npm that the rest belongs to the tool:

```sh
npm run api-keys
npm run api-keys -- set dextools
```

`node util/dev/api-keys` runs the same program without npm, and takes
the command directly: `node util/dev/api-keys set dextools`.

## Getting Help on Any Command

The tool and each command answer `--help` and `-h`, print their help to
the output stream, and end with exit status 0:

```sh
npm run api-keys -- --help
npm run api-keys -- serve --help
```

## The Commands

| Command | What it does | Example |
| ------- | ------------ | ------- |
| (none) | Lists DexTools's, CoinGecko's and Moralis's keys, each saved or not, and asks for each one not saved. | `npm run api-keys` |
| `set <service>` | Asks for one service's key, in place of the one saved. | `npm run api-keys -- set coingecko` |
| `check-password` | Asks for a password and says whether it opens every key saved in the key file. | `npm run api-keys -- check-password` |
| `serve` | Asks for the LP Ranger password, opens the saved keys, and forwards requests to the services with them until it ends. | `npm run api-keys -- serve` |
| `ask <target> <path>` | Sends one request through the running forwarder and prints the service's answer. | `npm run api-keys -- ask moralis /web3/version` |

## Arguments and Options

### `set`

| Argument | Values | Meaning |
| -------- | ------ | ------- |
| `<service>` | `dextools`, `coingecko`, `moralis` | The service whose key to ask for. Any other name is refused before anything is asked. |

### `serve`

| Option | Default | Values | Meaning |
| ------ | ------- | ------ | ------- |
| `--idle-minutes <n>` | `30` | A whole number from 1 to 720 | How many minutes the forwarder runs with no request before it ends. |

### `ask`

| Argument | Values | Meaning |
| -------- | ------ | ------- |
| `<target>` | `coingecko-paid`, `coingecko-demo`, `dextools`, `moralis` | Where the request goes, and with which key. Any other name is refused before anything is sent. |
| `<path>` | A path, with any query | What is added to the target's address. A leading `/` is optional. Put it in quotes when it holds a `?` or an `&`, which a shell would otherwise read as its own. |

```sh
npm run api-keys -- ask dextools "/standard/v2/blockchain?sort=name&order=asc"
npm run api-keys -- ask coingecko-paid /onchain/simple/networks/pulsechain/token_price/0xa1077a294dde1b09bb078844df40758a5d0f9a27
npm run api-keys -- ask coingecko-demo /ping
```

## Exit Status

| Status | When |
| ------ | ---- |
| `0` | Every key asked for was saved or skipped; the password opens the keys, or none is saved; the forwarder ended; `ask` printed a service's answer, whatever its http status; help was printed. |
| `1` | A key was not saved; the password does not open the keys; `serve` found no key to open; `ask` found no forwarder; a prompt had no terminal to type into; or an argument was wrong. |

`ask` ends with 0 for a refusal too: the request went through, and a
service's refusal is often what a developer came to see.

## Command Notes

### What Goes to Which Stream

A program has two streams to a terminal: its output, and its error
stream, which a pipe (`|`) does not carry on.

- The list of keys, `check-password`'s line when the password opens the
  keys, and `serve`'s lines as it starts and ends go to the output
  stream.
- Prompts, a key's saved or refused message, a refused password, and the
  line `serve` prints for each request it sends on
  (`GET dextools/standard/v2/... → 200`) go to the error stream.
- `ask` prints the answer's status to the error stream (`http 200`, or
  `http 429, retry-after 60` when the service says how many seconds to
  wait) and its body to the output stream, so the body can be piped on.

### The Key File and the Session File

The key file is LP Ranger's own, `app-config/user-configurable/api-keys.json`,
or the file the environment variable `API_KEYS_FILE_PATH` names, as for
the app. Git ignores it.

The session file, `app-data/util/dev/api-keys/session.json`, is written
by `serve` and read by `ask`. It holds the forwarder's port and its
access word, no key and no password. Only its owner may read it, git
ignores it, and `serve` removes it as it ends.

### Running Alongside LP Ranger

The tool can run while LP Ranger runs. A key it saves is written to the
key file at once; LP Ranger opens the file's keys when the wallet is
unlocked, so a running LP Ranger takes up a new key at its next unlock.
`serve` and `ask` read the key file and change nothing of LP Ranger's.
