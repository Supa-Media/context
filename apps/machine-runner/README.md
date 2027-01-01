# context-machine

The runner that lets Tex, a separate service that reaches Context through its
door, run jobs on a person's own computer, with the
`claude` and `codex` CLIs they are already signed in to, inside the folders
and limits they set. Since 0.3.0 the same runner lends a computer, or a server
a workspace rents, to the workspace's bots
([computers](../../docs/decisions/app-and-console/computers.md)). One Rust
binary for headless Linux and macOS; the Mac app ships the same binary inside
it.

It only dials out: one WebSocket to the workspace object, nothing listening on
the machine. The protocol is `packages/shared/src/machineProtocol.schema.json`,
and `src/protocol.rs` mirrors it field for field (a test round-trips every
example in `machineProtocol.examples.json`).

## Install

```sh
npx @supa-media/context machine          # downloads the binary for this machine
# or
curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/install.sh | sh
```

Then:

```sh
context-machine pair                 # prints a link and a code; approve it in Context
context-machine service install      # systemd --user or launchd, starts at login
context-machine status
```

Or all three steps in one line (`--service` installs, pairs and installs the
per-user service):

```sh
curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/install.sh | sh -s -- --service
```

### For bots: the system service

A computer set up as above does your own jobs and takes **no bots, no helpers
and no turns**. Those need this computer's identity kept in an account of its
own. On Linux or a Mac:

```sh
curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/install.sh | sudo sh -s -- --service=system
```

One command, and one administrator password. It pairs the computer (a person
still says yes to the short code) and starts a service that starts with the
computer, nobody logged in. Why it asks: the runner becomes three processes
(`src/guard.rs`, `src/keeper.rs`):

| Process | Account | Has |
| --- | --- | --- |
| `guard` | root | Starts the other two and puts updates in place. Reads nothing from them. |
| `keep` | `context-machine` (`_contextmachine` on a Mac) | The key, the grant and the connection, in a folder only it opens. |
| `work` | yours | The rules, the runs, Claude Code and Codex. Neither key nor grant. |

- The program is in a folder only root changes: `/opt/context-machine`, or
  `/Library/PrivilegedHelperTools/lc.context.machine`.
- `keep` signs the hello of its own connection and nothing it is asked to.
- `--for NAME` picks the account the work runs in (default: whoever ran
  `sudo`). It is never root, and never one that can become root without a
  password (`NOPASSWD` in sudoers, `nopass` in doas, the `docker` group, a
  Docker socket it can open), or where that can't be checked. One way isn't
  looked for: a root service that runs a program the person can change, as some
  Homebrew services do. Don't run bots beside one. An account that becomes
  one later stops taking bots.
- An earlier pairing on the computer is given up, not moved. If Context doesn't
  confirm that, the install says so, and the old computer has to be removed in
  Context: until then a copy of its key would go on working. The computer is a
  new one in Context, and its settings start fresh.
- The program is not on anyone's PATH, so give its whole address:
  `sudo /opt/context-machine/bin/context-machine forget` removes all of it, and
  `service uninstall --system` in place of `forget` only the service. The
  install prints the line for this computer.
- The Mac app's own runner keeps its key in your account, so it takes no bots.

### A server for your bots

A server kept for one person's bots runs everything in a box of its own, with no
network but the run's forwarder and no login on the server
([server-boxes](../../docs/decisions/app-and-console/server-boxes.md)). On a new
Ubuntu 24.04 server, as root:

```sh
curl -fsSL https://raw.githubusercontent.com/Supa-Media/context/main/apps/machine-runner/box/server-setup.sh -o setup.sh
sudo bash setup.sh
```

It installs podman, makes the account the runs are started in, closes everything
but ssh by key, and sets up the system service with `--server`. The boxes' image
is built after that; the server shows as offline until it is there. The tests
that try the walls from inside a real box need the image and
`CONTEXT_TEST_BOXES=1` (`src/forwarder/tests/boxes.rs`).

### Updates

A runner put in place by `install.sh` keeps itself up to date: five minutes
after it starts and then every six hours it looks for a newer
`machine-runner-v<x.y.z>` release, checks the download against its `.sha256`,
swaps the binary in, and once no job or install is under way restarts into it
with the same arguments. The Mac app's runner never does (the app updates as a
whole). `CONTEXT_MACHINE_AUTO_UPDATE=off` turns it off; `context-machine update`
does it at once. A prerelease is never picked, by the updater or by
`install.sh`; it installs only by name (`install.sh --version <version>`), and that
computer then waits for the next ordinary release. The system service's program is root's, so `guard` updates it the
same way, and by hand it takes `sudo`.

## Commands

| Command | What it does |
| --- | --- |
| `pair [--endpoint URL] [--name NAME]` | Pairs with a short code. Every poll is signed with the machine key. |
| `run` | Connects and takes jobs in the foreground. |
| `status [--json]` | Pairing, tools, slots, today's and this week's use, and the `when` rule in effect; under `away`, whether the computer counts as away now and why (idle seconds, no screen, on battery). |
| `service install\|uninstall [--system]`, `stop` | The background service: per user by default, or with `--system` and `sudo` the one that lets bots in (above). |
| `update` | Updates to the newest release now and restarts the background service onto it. |
| `forget` | Removes the service, the key, the grant and every run's files. |
| `key [--json]` | Prints the public key (made on first use); with `--json`, `{publicKey, facts}`. |
| `hook <event>` | What Claude Code's hooks run: joins as a mail-only device and shows its mail to the session. Always exits 0. |
| `join` | Joins as a mail-only device in the background; prints the code the session approves with `manage pair_device`. |
| `mail wait [--timeout S]`, `mail read` | Ends the moment mail arrives (exit 3 on timeout); prints unread mail. |

### A Claude Code cloud session as a mail-only device

In this repository, `.claude/settings.json` runs `scripts/context-machine-hook.sh`
on SessionStart, UserPromptSubmit, PostToolUse, Stop and SessionEnd, only in
Claude Code on the web (`CLAUDE_CODE_REMOTE=true`). It installs the runner if it
is missing, and the session approves the printed code with its own Context
connection (`manage pair_device`). The device takes note mail and never jobs, and
leaves when the session ends. `CONTEXT_MACHINE_HOOKS=off` turns it off.

`--dir` (alias `--data-dir`) moves the runner's own folder from
`~/.context-machine`; so does `CONTEXT_MACHINE_DIR`.

### For the Mac app

The app pairs itself, then starts:

```sh
context-machine key --data-dir DIR --json
context-machine run --data-dir DIR --grant-file FILE --socket-url wss://… \
  --machine-id ID --status-json --no-keep-awake --stop-with-stdin
```

The grant file must be mode 0600. With `--status-json`, stdout carries one
JSON line per change: `state` is `starting`, `online`, `offline`, `paused`,
`notReady` or `failed`, with `busy`, `slots`, `recommended`, `most`,
`notReady`, `pausedUntil` and `freeMemoryMb` (`failed` carries `error`).
SIGTERM exits 0. With `--stop-with-stdin` it also stops, the same way, when stdin
closes: the app holds that pipe open, so a crash or a force quit ends the runner
too. A `goodbye` exits non-zero: `revoked` exits 3 and deletes the grant (the app
forgets its stored grant), a grant that does not fit this machine's key exits 4,
another runner taking over exits 5, any other exits 1.

Release assets: `context-machine-<target>.tar.gz` with a `.sha256`, for
`x86_64-unknown-linux-musl`, `aarch64-unknown-linux-musl`,
`x86_64-apple-darwin` and `aarch64-apple-darwin`, from the
`Release machine runner` workflow (tag `machine-runner-v<version>`). It
publishes only with `publish` ticked; without it, it tests, builds, signs and
notarises the same and leaves the files on the run. It publishes a prerelease
unless `prerelease` is unticked. The tag must name the
version in `Cargo.toml`, and the release's words are
`release-notes/<version>.md`.

## Keeping a workspace on a server

A paired computer can keep a shared workspace its owner moves to it, with no screen: in the Context app, on any device,
open the workspace, then Settings, Hosting, and pick the computer by name. The same page moves it back to Context Cloud.
Nothing is typed on the server.

- The first move signs the server in to that one workspace, with the owner's yes in the app. That access opens nothing
  else, and is given back when the notes return to the cloud.
- The notes are in `hosting/` in the runner's own folder. With `service install --system` that is the
  `context-machine` account's, which no bot's work can open. Back that folder up as you would any other.
- It is reachable while the server is on and online. No port is opened: the runner calls out.
- `forget`, `leave` and an uninstall that deletes everything refuse while a workspace is kept there.

The reasoning is in [server-hosting](../../docs/decisions/app-and-console/server-hosting.md).

## What the machine enforces itself

The gateway checks the rules too, but the runner never trusts it to: every
`assign` is checked locally first and refused with a schema refusal code.

- **Folders.** A run starts only under an allowed folder, compared after
  resolving symlinks and `..`; never `/` or a home folder itself. Inside it a
  run is plain Claude Code or Codex (owner, 2026-11-04): it starts in the
  checkout the job names when that is under the folder, or in the folder
  itself, told to clone the repo, when it is not. Nothing is copied, no branch
  is made, and nothing is removed when the part ends. A machine whose owner
  chose no folder runs jobs in its own work folder, made on first use:
  `~/.local/share/context-machine/work` (`$XDG_DATA_HOME` respected), or
  `~/Library/Application Support/context-machine/work` on a Mac, or
  `CONTEXT_MACHINE_WORK`. The gateway names it with the word `@work`, never a
  path, and a `folders` list in `local.json` must hold it for it to be used.
- **Limits.** Agent time per day and week, others' share and runs per day,
  the longest run, an optional weekly token ceiling, slots (one kept for the
  owner if asked), free memory of at least 1 GB, and a pause while a plan is
  at 95% or rejected, until it resets. Days are the owner's time zone.
- **When.** `rules.when` is `never`, `away` or `always` (absent: `always`).
  `never` refuses everything (`rule`). `away` refuses a bot's run and anyone
  else's job with `inUse` unless the computer is away: no keyboard or pointer
  input for five minutes, or no screen session at all, so a server is always
  away. On battery nothing new starts under `away`. The owner's own ask to
  Tex (`fromOwner`, and not a bot's run) is stopped only by `never`. Only new
  work is checked: nothing stops a run because its owner sat back down. Idle
  time is one number, read when an assignment arrives: `HIDIdleTime` from
  `ioreg` on a Mac; on Linux `xprintidle` where there is a display and the
  program, else the login manager's idle hint for this user's graphical and
  console sessions. A screen session that cannot be read counts as in use.
  The runner says it enforces this with the fact `whenRule: true`.
- **Bots, turns and helpers only with the system service.** With the
  per-user service or the Mac app the runner says none of `botRuns`,
  `turnRuns` or `helperRuns`, and refuses each (`not_ready`) if one is sent.
- **Bots.** An assignment with `kind: "bot"` (the fact `botRuns: true`) is a
  workspace bot's run. It runs only in the work folder (`@work`), never in
  one of the owner's folders, never with computer use, and is told it is a
  bot of a Context workspace, not one of Tex's jobs (the gateway's
  `settings.systemPrompt` wins when sent). Its grant is a 0600 file deleted
  when the run ends, as a job's is. `when` governs it even when the bot is the
  owner's own.
- **Somebody else's bot** (`kind: "bot"` without `fromOwner`) is held to a
  folder of its own (`src/confine.rs`): its shell runs in the system's
  sandbox with the owner's files hidden, nothing outside the folder writable
  and no network, and its file tools are held to the same folder. It needs
  Claude Code 2.1.341 or newer, and `bwrap` and `socat` on Linux ("On Ubuntu"
  below: as shipped, its own rules stop them); a computer
  without them refuses it (`not_ready`) rather than running it plainly. Codex
  is refused (`tool`), because its sandbox reads the whole disk.
- **A chat turn and a helper** (`kind: "turn" | "helper"`, the facts
  `turnRuns` and `helperRuns`) are driven step by step from the cloud. Either
  runs only for the computer's owner (`fromOwner`); a bot's helper (`forBot`)
  has its bot's rules instead. A newer part of the same `jobId` stops the
  older one first. A `message` or `interrupt` with `ack` is answered
  `delivered`, and one id is taken once; `checkRun` is answered `runState`.
  See `docs/decisions/app-and-console/node-runs.md`.
- **Owner only.** Computer use. Full permission and the folder's own
  `.claude` settings, hooks and MCP servers are every other run's, the owner's
  and anyone's they let in: who may send work is the control.
- **Credentials.** The machine key and grant are 0600 files in a 0700 folder.
  A run's grant goes into a 0600 file (Claude's `--mcp-config`, or the
  `mcp-proxy` Codex starts), never argv, the environment or a log, and is
  deleted when the part ends; any left by a crash are swept at start.
- **Logins from the environment** (`logins` on an assignment) never reach
  this computer. The run gets a made-up login and the address of a forwarder
  of its own (`src/forwarder.rs`), and Context adds the real one. Only the
  owner's own run may have them, and only with the system service: the keeper
  opens the forwarder (`src/keeper/runs.rs`). On a server, install it with
  `--server` too, so such a run reaches no private address. See
  `docs/decisions/app-and-console/login-forwarder.md`.

`~/.context-machine/local.json` can only narrow what Context allows:

```json
{ "folders": ["/home/me/code"], "tools": ["claude"], "maxSlots": 1,
  "dayMs": 3600000, "ownerOnly": true, "allowedCommands": ["git", "cargo"],
  "when": "away" }
```

`when` there is the stricter of the two: a local `away` holds when Context
says `always`, and a local `always` never loosens Context's `away` or `never`.

## How it runs the CLIs

- **Claude Code**: `-p --input-format stream-json --output-format stream-json
  --verbose --strict-mcp-config --mcp-config FILE`, with a session id the
  runner chooses (`--session-id`, or `--resume` for a later part or after a
  restart). Permission `read` allows only Read, Glob and Grep; `edits` uses
  `acceptEdits` plus `Bash(<cmd>:*)` for the allowed commands; `full` is
  `bypassPermissions`. With network off, a sandbox settings file (a working
  `bwrap` and `socat` on Linux; a no-network run refuses to start without
  them, and its commands reach no host but Context's). Mail and
  interrupts go into the same stdin session.
- **Codex**: `codex exec [resume ID] --json --skip-git-repo-check --cd DIR`
  with `--sandbox read-only|workspace-write` and the network setting, one
  process per turn.

Each run's process group is killed on cancel, deadline or exit.

### On Ubuntu

Ubuntu's AppArmor profile for `bwrap` (`bwrap-userns-restrict`) lets a sandbox
start and refuses the one Claude Code makes inside it. The runner notices,
and refuses somebody else's bots and offline jobs there rather than running
them with no sandbox. It never changes the profile itself. The computer's
owner can, with `bubblewrap` and `socat` installed: this puts Claude Code's
[own profile for `bwrap`](https://code.claude.com/docs/en/sandbox-troubleshooting.md)
in its place, so any program may make user namespaces through `bwrap` and
Ubuntu's limit stays on every other.

    if [ -e /etc/apparmor.d/bwrap-userns-restrict ]; then
      sudo mkdir -p /etc/apparmor.d/disable
      sudo ln -sf /etc/apparmor.d/bwrap-userns-restrict /etc/apparmor.d/disable/
      sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict
    fi
    printf '%s\n' 'abi <abi/4.0>,' 'include <tunables/global>' 'profile bwrap /usr/bin/bwrap flags=(unconfined) {' '  userns,' '  include if exists <local/bwrap>' '}' | sudo tee /etc/apparmor.d/bwrap
    sudo apparmor_parser -r /etc/apparmor.d/bwrap

To undo it, remove `/etc/apparmor.d/bwrap` and the link in `disable/`, and
restart.

## Spikes and checks

- Claude Code headless: about 210 MB per session; stream-json gives the
  session id, each tool call, token usage and rate-limit events (status,
  window, utilization, reset time), which drive the plan pause.
- A dropped socket does not stop a run: the next hello lists it with its
  session and last step, and the workspace object's `welcome.keepRuns` says
  which to keep. Results are kept on disk and sent again until no longer
  wanted.
- Sabotage-tested: weakening the folder check, the secret guard, owner-only
  computer use, the day limit, the command-name check, the hello signature or
  a schema field name each fails its test. So does dropping the `away` check,
  the login-name check on the system service, or exit code 3 for a
  revoked grant.

```sh
cargo test                                               # unit + end-to-end with a fake CLI
CONTEXT_TEST_CLAUDE="$(command -v claude)" cargo test --test e2e confined   # somebody else's bot, held by the real claude; calls no model
cargo test --test e2e --config 'target."cfg(unix)".runner="sudo -E env CONTEXT_TEST_SYSTEM=1"' system   # the system service with two real accounts; changes this computer, and puts it back
cargo test --test e2e live_claude -- --ignored --nocapture   # with the real, signed-in claude
```
