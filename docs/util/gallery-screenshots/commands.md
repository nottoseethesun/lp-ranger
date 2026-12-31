# The Gallery Tool — Commands

Every command of the gallery tool, what it does, and what to type.

The gallery tool is this repo's command-line tool for the pictures of
the dashboard that the Screenshot Gallery and the README show. It takes
them from a copy of LP Ranger that runs on the developer's own settings
and can send nothing. Companion to [`user-manual.md`](user-manual.md),
which covers using it, and to [`engineering.md`](engineering.md), which
covers how it is built. This file covers how to drive it.

---

## Table of Contents

- [Running a Command](#running-a-command)
- [Getting Help on Any Command](#getting-help-on-any-command)
- [The Commands](#the-commands)
- [Arguments and Options](#arguments-and-options)
  - [`start`](#start)
  - [`shoot`](#shoot)
- [Exit Status](#exit-status)
- [Command Notes](#command-notes)
  - [What Goes to Which Stream](#what-goes-to-which-stream)
  - [What the Tool Writes](#what-the-tool-writes)
  - [Running Alongside LP Ranger](#running-alongside-lp-ranger)

---

## Running a Command

Run the tool from LP Ranger's folder. A command and its arguments go
after a `--` separator, which tells npm that the rest belongs to the
tool:

```sh
npm run create-gallery-screenshots -- start
npm run create-gallery-screenshots -- shoot --main 12345
```

`node util/dev/gallery-screenshots` runs the same program without npm,
and takes the command directly:
`node util/dev/gallery-screenshots start`.

## Getting Help on Any Command

The tool and each command answer `--help` and `-h`, print their help to
the output stream, and end with exit status 0:

```sh
npm run create-gallery-screenshots -- --help
npm run create-gallery-screenshots -- shoot --help
```

## The Commands

| Command | What it does | Example |
| ------- | ------------ | ------- |
| `start` | Makes the copy of LP Ranger, runs it in an lxd instance, says where its dashboard is, and stays running until Ctrl+C, when it removes the instance and the copy. | `npm run create-gallery-screenshots -- start` |
| `shoot` | Takes the pictures of the running copy with a headless Chrome of its own, and writes them to the tool's folder. | `npm run create-gallery-screenshots -- shoot --main 12345 --charts 23456,34567` |
| `stop` | Removes the instance and the copy that a run left behind, as after a closed terminal. The pictures are kept. | `npm run create-gallery-screenshots -- stop` |

`start` and `shoot` run in two terminals: `start` keeps the first one
until the pictures are taken.

## Arguments and Options

`stop` takes none.

### `start`

| Option | Default | Values | Meaning |
| ------ | ------- | ------ | ------- |
| `--port <n>` | `5565` | A whole number from 1024 to 65535 | The port the copy's dashboard is on, at this machine's own address, `127.0.0.1`. |
| `--image <name>` | `ubuntu:26.04` | An lxd image, by the name or the fingerprint `lxc image list` shows | The image the instance is made from. It needs no Node.js of its own: the copy runs under this machine's. |

### `shoot`

| Option | Default | Values | Meaning |
| ------ | ------- | ------ | ------- |
| `--port <n>` | `5565` | A whole number from 1024 to 65535 | The copy's port, as given to `start`. |
| `--main <nft>` | none | One NFT id | The position that every picture of the dashboard shows. |
| `--charts <nfts>` | none | One NFT id, or up to five parted by commas | The positions whose chart of the position in its entire pool is shown, in the order the shot list numbers them. |
| `--only <names>` | every picture | Pictures' names, parted by commas | Take only these pictures. A name is a file's name without `dashboard-screenshot-` and `.png`. |
| `--privacy-threshold <usd>` | the dashboard's own first-visit choice | A whole number from 0 to 99999 | Privacy Mode blurs dollar amounts above this. |
| `--chrome <program>` | `google-chrome` | A program's name or path | The Chrome the pictures are taken with. |
| `--wait-minutes <n>` | `60` | A whole number from 1 to 720 | How long to wait for the wallet's unlock and the start of the managed positions, and then for each position to show whole. |

Each NFT id must be of a position the copy manages. A picture whose
position is not given is left out, and `shoot` names the ones it left
out as it ends.

```sh
npm run create-gallery-screenshots -- shoot --main 12345 --charts 23456,34567,45678,56789,67890
npm run create-gallery-screenshots -- shoot --main 12345 --only general-1,general-2
npm run create-gallery-screenshots -- shoot --charts 23456 --only position-in-pool-1 --privacy-threshold 500
```

## Exit Status

| Status | When |
| ------ | ---- |
| `0` | `start` ran the copy and removed it; `shoot` took every picture asked for whose position was given; `stop` left nothing of the copy; help was printed. |
| `1` | The copy could not be made or started, or a stop signal came while it started; a picture could not be taken, or a stop signal came before all were; lxd could not be asked; or an argument was wrong. |

## Command Notes

### What Goes to Which Stream

A program has two streams to a terminal: its output, and its error
stream, which a pipe (`|`) does not carry on.

- `start` and `stop` print what they do, step by step, to the output
  stream, and a failure to the error stream. When a start fails, the
  last 25 lines of the copy's log follow the failure there.
- `shoot` prints the path of each picture it wrote to the output stream,
  one a line, so the list can be piped on. What it is doing goes to the
  error stream: each picture's name as it starts on it, what it is
  waiting for, and how many pictures it took.

### What the Tool Writes

Everything the tool writes is in its own folder,
`app-data/util/gallery-screenshots/`, which git ignores:

| In that folder | What it is | Kept after `start` ends |
| -------------- | ---------- | ----------------------- |
| `copy/` | The copy of LP Ranger, with the wallet's file. | No: removed with the instance. |
| `copy-server.log` | What the copy's server printed. | Yes, until the next `start` writes it anew. |
| `chrome-profile/` | The profile of the headless Chrome, emptied as each `shoot` starts. | Yes. |
| `shots/` | The pictures, each named `dashboard-screenshot-<name>.png`. A picture taken again replaces the one of its name. | Yes. |

### Running Alongside LP Ranger

The tool can run while LP Ranger runs: the copy has a port and a folder
of its own, and the tool only reads LP Ranger's files. The copy asks rpc
endpoints and price services as LP Ranger does, from the same machine,
so the two share those services' limits while the copy runs.

One copy runs at a time. `start` refuses while an lxd instance of the
tool's name is there, and changes nothing. When a copy answers in that
instance, `start` says that a copy is running already, and at which
address; otherwise it says that the instance is there and no copy
answers in it.
