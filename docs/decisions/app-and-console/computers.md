# Computers: bots run on computers people lend

Seyi, 2026-12-24 (SUPA-316): a workspace's bots can run on computers its people already
have, and on servers the workspace rents, instead of only in Context's own cloud boxes.
One runner does all of it: the `context-machine` runner a person's computer already uses
for Tex's coding jobs ("Your machines"). The person sees **Computers**; the code keeps the
word `machine`.

This file is the contract between the pieces. A change to one side changes this file in
the same pull request.

## What a person sees

**A side panel of its own, on the right rail** (Seyi, 2026-12-24: "do option A", after
rejecting a page in the notes and a tile in mail). Below the rule, so it opens beside the
page ([rail-pages-and-panels](./rail-pages-and-panels.md)). It lists the computers of the
person's own workspace, says what each is doing in a sentence, and asks **one question**
per computer, never a page of settings (Seyi: "super simple, easy to use and not
intimidating"):

> When can bots use this computer? **Never** · **When I'm away** · **Always**

and one more for whose bots: **Only mine** · **Every bot here**. Everything finer (slots,
daily hours, folders, tools) stays on the computer's existing full page, one link away.

A bot's card has one line, **Runs on**, whose choices gain **A computer**.

## Settings on a machine

Two fields join a machine's row in the workspace object, both settable through
`/machines/app/set`:

| Field | Values | Default | Meaning |
| --- | --- | --- | --- |
| `when` | `never`, `away`, `always` | `always` | When work the owner did not ask for themselves may start. |
| `bots` | `none`, `mine`, `workspace` | `none` | Whose bots may run here: none, the owner's own, or any bot of this workspace. |

Existing machines read as `always` and `none`, so nothing changes for them until their
owner says so.

- `when` governs **bot runs and other people's jobs**. The owner's own ask to Tex
  (`fromOwner`) is never held back by it, except by `never`, which stops everything.
- `away` means the computer is not being used: no keyboard or pointer input for five
  minutes, or it has no screen session at all (a server), so a headless computer is always
  away. On battery nothing new starts under `away`.
- **A limit only stops new work.** Work already running is never cut off because its owner
  sat back down.

### Who enforces what

Both ends check, as they do for every other rule: the workspace object refuses first, the
runner refuses again, and the gateway can never widen what the runner's owner narrowed.

- `never`: the workspace object refuses in `admit` (reason `off`).
- `away`: only the runner can know. It refuses with the code `inUse`. The workspace object
  sends `rules.when` only to a runner whose facts carry `whenRule: true`; for an older
  runner it treats `away` as `never`, because an unenforced "when I'm away" is a lie.
- `bots`: the workspace object refuses a bot run when `bots` is `none`, or is `mine` and
  the bot's owner is not the machine's owner (reason `botsNotAllowed`).

## A bot run on a machine

`runs_on` on a bot's card gains the value `computer`, with one more line,
`computer: <machine id>` or `computer: any`. `any` takes the first online machine in the
workspace that admits the bot, in the order its owner's own machines first.

The wire: `Assign` gains an optional `kind: "job" | "bot"` (absent means `job`), sent only
to a runner whose facts carry `botRuns: true`. A bot run is otherwise an ordinary
assignment: tool, `@work` folder, brief, system prompt, a deadline, and a grant.

- **The grant is the bot's own run grant** (`context_bot_runner_<bot>`, minted by the same
  gate a cloud run passes), a short-lived file on the computer, deleted when the run ends,
  exactly as a Tex job's grant is today. It is not a credential of the vault's.
- **The model is the computer's own signed-in Claude Code or Codex.** No model key is sent.
- **No vault secret, environment secret or repository token goes to a computer**
  (non-negotiable 1: "never on a device"). A bot whose environment needs any of them is
  refused a computer (reason `needsSecrets`) and keeps running where it ran. Lifting this
  needs the local proxy the vault already describes, and an owner's decision.
- **Lending crosses people only by the owner's own choice.** `bots: workspace` is the
  computer's owner saying yes to other people's bots using their computer and their model
  sign-in, as lending to a group chat already is. Nobody else can set it: only the
  machine's own owner may change `bots`, not even the workspace's owner.
- The gate re-checks, at start, that the bot's card still names a computer and that its
  owner may run it. A runner is never trusted with ids it was handed.

### When no computer can take it

There is no queue inside a machine. The workspace object keeps one pending item per bot
and tries again when a machine connects, reports ready, or finishes a run, and on an
alarm. The mail itself never leaves the bot's mailbox, so nothing is lost if the pending
row is. A bot that waited ten minutes says so in its status ("Waiting for a computer").

### What a computer does not do yet

Said plainly on the panel and the bot card rather than hidden:

- no helper pool: a bot on a computer runs as one session (its own subagents if the chat
  rule allows helpers);
- no spend ledger: the model use is the computer owner's own plan;
- one workspace per runner: a computer serves the workspace it was paired into.

## A server with no screen

`context-machine service install --system` writes a system unit that runs the runner as
the installing user at boot, with no login session, and `install.sh --service` does the
install, the pairing and the unit in one line. Pairing still ends with a person's yes on a
short code: a server is never trusted because it asked.

## Each computer is a note

Seyi, 2026-12-24: "keep computers and computer settings more like files and folders".
Each machine has a note `computers/<name>.md` in its workspace, beside `bots/`, written by
the workspace object whenever the machine or its settings change: owner, system, memory,
`when`, `bots`. It never holds a key, a grant or an address. The row in the workspace
object stays the source of truth; an agent changes a computer with `/machines/app/set`,
and the note follows.

## Reversing this

Removing `when` returns every lent computer to "always", which lets work start on a laptop
its owner is typing on: `machineWhen.test.mjs` fails. Removing the `bots` check lets one
person's bot run on another's computer without their yes: `machineBots.test.mjs` fails.
Sending a secret to a computer breaks non-negotiable 1: `botOnMachine.test.mjs` proves a
bot with an environment secret is refused.
