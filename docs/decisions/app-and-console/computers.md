# Computers: bots run on computers people lend

Seyi, 2026-12-24 (SUPA-316): a workspace's bots can run on computers its people already
have, and on servers the workspace rents, instead of only in Context's own cloud boxes.
One runner does all of it: the `context-machine` runner a person's computer already uses
for Tex's coding jobs ("Your machines"). The person sees **Computers**; the code keeps the
word `machine`.

This file is the contract between the pieces. A change to one side changes this file in
the same pull request.

## Who has it

Everyone, with no switch (Seyi, 2026-12-25: "I hate leaving flags that we might forget"). It was behind
`bots.own-computers` until 2026-12-26. A bot starts only on a runner that says it takes bots (0.3.0 or
newer; an older one answers `runnerTooOld`) and that [its service paired](#paired-by-the-service), and only on a computer whose owner lets that bot in: a computer nobody
has set lets none in.

## What a person sees

**A side panel of its own, on the right rail** (Seyi, 2026-12-24: "do option A", after
rejecting a page in the notes and a tile in mail). Below the rule, so it opens beside the
page ([rail-pages-and-panels](./rail-pages-and-panels.md)). It lists the computers of the
workspace that is open, or of the person's own where they can't add one, says what each is doing in a sentence, and asks **one question**
per computer, never a page of settings (Seyi: "super simple, easy to use and not
intimidating"):

> When can bots use this computer? **Never** · **When I'm away** · **Always**

and one more for whose bots: **Only mine** · **Every bot here**. Everything finer (slots,
daily hours, folders, tools) stays on the computer's existing full page, one link away.

A bot's card has one line, **Runs on**, whose choices gain **A computer**.

On the rail it sits before the vault, as the approved mock draws it. A computer that asked
to connect and waits for its yes offers that yes in its own row: **Let it help** and
**No thanks**, the same approve and decline that Add sends.

### Where this departs from the mock

The approved mock is option 1 (a Computers panel on the rail). Three things are built
differently, each on purpose:

- **Add opens as its own page in the panel, with a typed short code.** The mock opens the
  two ways in above the list, and a new computer "shows up here a moment later". The UI
  guide's rule is that anything with fields is its own page with Back, so Add takes the
  list's place with one row back. The code is typed because the app cannot find a waiting
  code by itself: the person types the one that computer printed, it is looked up once,
  and the computer is named before anything is approved. A computer is never trusted for
  having asked.
- **The panel has no "Context cloud" row.** The cloud is not a computer a person sets: it
  has no "when" and no "whose bots" to answer, and a row that opens on nothing reads as
  broken. Where a bot runs is said on the bot's own card (**Runs on**).
- **The phone has no Computers panel.** The side panel does not exist under 880 wide, so
  there is nothing to open it in. A bot's card on a phone still says where it runs, and
  its Computer list leaves out "Open Computers" there.

**The panel follows the open workspace** (SUPA-316, 2026-12-25). It always used the personal one, so a code typed with a
shared workspace open still added the computer to the personal one, where the shared workspace's bots can't use it. An
owner or editor of an open shared workspace now sees and adds that workspace's computers, and the panel says so before
the yes. The Mac app's switch and "All settings" are left out there: both are the personal workspace's. Put it back and
`texChatTab.test.ts` fails.

## Presence in the workspace object

The computer's workspace object updates `seenAt` on a verified hello and subsequent socket reports.
The app reads this from `/machines/app/list`. Resolving a machine grant happens before proof of the
computer's key and on outbound requests. Writing presence there too would count a failed hello as activity.
The old optional `lastSeenAt` in Convex stays readable in storage for compatibility and is omitted from
the legacy list. Machine authentication still checks the live grant, owner role and any mail-only expiry
and parent grant on every request. No cached decision can outlive a revocation.
Tests in `machineSockets.test.mjs` and `texMachines.test.ts` cover both sides.

## Settings on a machine

Three fields join a machine's row in the workspace object, settable through
`/machines/app/set`:

| Field | Values | Default | Meaning |
| --- | --- | --- | --- |
| `when` | `never`, `away`, `always` | `always` | When work the owner did not ask for themselves may start. |
| `bots` | `none`, `mine`, `workspace` | `none` | Whose bots may run here: none, the owner's own, or any bot of this workspace. |
| `dedicated` | on, off | off | It is [only for its owner's bots](#a-server-only-for-your-bots). |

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
`computer: <machine id>` or `computer: any`. `any` takes the first online machine that
admits the bot **among its owner's own** (Torvalds, 2026-12-24). A colleague's machine, even one
set to every bot here, runs somebody else's bot only when the card names it: "any" is not
a yes to run on another person's computer. With `only_my_computers: on` a name is not enough either, but for a server
kept for every bot here ([server-boxes](./server-boxes.md#a-server-for-every-bot-of-its-workspace)).

The wire: `Assign` gains an optional `kind: "job" | "bot"` (absent means `job`), sent only
to a runner whose facts carry `botRuns: true`. A bot run is otherwise an ordinary
assignment: tool, `@work` folder, brief, system prompt, a deadline, and a grant.

- **The grant is the bot's own run grant** (`context_bot_runner_<bot>`, minted by the same
  gate a cloud run passes), a short-lived file on the computer, deleted when the run ends,
  exactly as a Tex job's grant is today. It is not a credential of the vault's.
- **The model is the computer's own signed-in Claude Code or Codex.** No model key is sent.
- **No vault secret, environment secret or repository token goes to a computer**
  (non-negotiable 1: "never on a device"). A bot whose environment needs any of them is
  refused a computer (reason `needsSecrets`) and keeps running where it ran, except on
  [a server only for your bots](#a-server-only-for-your-bots), which is still sent none.
- **Lending crosses people only by the owner's own choice.** `bots: workspace` is the
  computer's owner saying yes to other people's bots using their computer and their model
  sign-in. Nobody else can set it: only the
  machine's own owner may change `bots`, not even the workspace's owner.
- The gate re-checks, at start, that the bot's card still names a computer and that its
  owner may run it. A runner is never trusted with ids it was handed.

What the gateway builds for it, and what it leaves out, is in
[computer-runs](./computer-runs.md). Three things
there are narrower than this page first said, each for a reason:

- **A run lasts one hour at most, not two.** The bot's run grant lives 60 minutes and nothing renews it on a
  computer, so the deadline is the earlier of two hours and the grant's end. On [a server only for your bots](#a-server-only-for-your-bots) the grant lives two hours too.
- **`needsSecrets` covers the environment, not the bot's own sign-in.** A repository, a network secret or an
  environment sign-in refuses a computer; a model sign-in the bot saved for its cloud runs does not, because it is
  never opened for a computer run. Refusing on it would make "move this bot to my computer" fail for every bot that
  ever ran in the cloud.
- **An environment's network rule, setup script and variables are not applied on a computer.** The computer is its
  owner's own machine; the environment is read only to decide whether the bot may run there at all.

The reasons a waiting bot's status can carry: `needsSecrets`, `botsNotAllowed`, `offline`, `off`, `inUse`, `busy`,
`not_ready`, `runnerTooOld`, `tool`, `noComputer` (none paired, or the card names one that is gone), `paused`,
`harness` (not Claude Code or Codex), `environment` (the card's environment is missing or invalid), `vaultUnread`,
`notTheirBot`, `cardPrivate` (the card is open to the workspace's owners alone, and a bot's run reads at a normal
connection's scope, so it can't read its own card; in its person's personal workspace it reads its own folder
([bots-own-folder](../privacy-and-sharing/bots-own-folder.md))), `noGrant`, `cloudRun` (its cloud run is still going), `cloudUnread` (the cloud runner could not be asked), and the usage limits (`limit_day`, `limit_week`, `limit_others`, `plan_limit`).

### Somebody else's bot is held to a folder of its own

`bots: workspace` runs bots the computer's owner never wrote, so such a run (the bot's owner is not the computer's)
does not get the reach the owner's own runs have. The runner starts Claude Code confined
(`apps/machine-runner/src/confine.rs`):

- **One folder per bot** in the runner's work folder. Its shell runs in the operating system's sandbox (Seatbelt,
  bubblewrap): the owner's home, other people's homes, mounted disks, the allowed folders and shared temp folders can't
  be read, nothing outside the folder can be written, and the shell has no network. System folders stay readable,
  because programs live there. Its file tools are held to the same folder.
- **What it leaves there is never trusted.** Settings, hooks and git configuration in the folder are not used, and the
  owner's jobs never take a bot's folder for a checkout.
- **It keeps** its Context connection, web search and what is in its folder. It has no web fetch, which would reach the
  owner's own network.
- **Claude Code only.** Codex's sandbox reads the whole disk, so the workspace object and the runner both refuse Codex
  for somebody else's bot (`tool`).
- **It never falls back.** A computer that can't hold it (Claude Code older than 2.1.341, no working `bwrap` or no
  `socat` on Linux) refuses with `not_ready`. No API key in the runner's environment reaches it, so a computer signed
  in only that way can't run one.

The owner's own bots are not confined: they run as the owner's jobs do. `tests/real/confined.rs` proves both against
the real Claude Code, with a scripted hostile model. `tests/real/escape.rs` tries the ways out it does not: an address
outside the computer and the sandbox's own proxies, other programs' sockets, environment and keychain, a sandbox of
the bot's own, a program that outlives the run. CI runs both on Linux and on a Mac.

### When no computer can take it

There is no queue inside a machine. The workspace object keeps one pending item per bot
(`ws_bot_computer`: the bot, its owner, the item's kind and note path, the ids of the
threads its people wait in, times; a row nothing took in seven days is dropped) and tries again when a machine connects, reports ready, or
finishes a run, and on an alarm. The mail itself never leaves the bot's mailbox, so nothing is lost if the pending
row is. A bot that waited ten minutes says so in its status ("Waiting for a computer").

### A computer that does not answer

A laptop that falls asleep keeps its socket. A frame sent there is written, nothing fails, and the laptop reads as
connected until its network gives the connection up. On the first real Mac a helper sent just after it slept was waited
for ten minutes (2026-12-25). A runner that is there says `accept` or `refuse` within a second or two, so the workspace
object now counts (`workspaceStore/acceptWait.js`): a run nobody answered for in one minute is taken back, for a bot's
run, a turn, a helper and a job alike.

- **It never began**, so it ends as a computer's own refusal does (`refused: "offline"`), with `untaken: true`: its
  grant ends, no transcript is written, and a bot's run goes to the next computer its card allows at once. With no
  other allowed, the bot waits as above and is not marked failed.
- **Taking it back holds.** The run is over here before anybody hears of it. The computer's socket is closed, a stop is
  sent behind the work on it, a late `accept` is answered with a stop, and a runner that reconnects with the run is not
  told to keep it. So a laptop that wakes later does not do the job a second time.
- A run stopped after 20 seconds without an answer is taken back then, not at the minute.
- A runner that reconnects and names the run has taken it, whatever became of its `accept`.

One gap is left: a runner that took the work in the same moments its connection died both ways may work on it until it
reconnects (at most about 90 seconds; its grant ends once whoever asked reads that the run is over). Waiting longer
than that for every sleeping laptop costs more.

Holds: `apps/mcp/test/machineNoAnswer.test.mjs`, on the queue and on the real object with its real alarm, and
`apps/mcp/test/e2e/botAsleep.e2e.mjs`, with the real runner frozen as the work reaches it and let go on afterwards.

### What a computer does not do yet

Said plainly on the panel and the bot card rather than hidden:

- no helper pool: a bot on a computer runs as one session (its own subagents only on a computer
  its own person owns);
- no spend ledger: the model use is the computer owner's own plan;
- one workspace per runner: a computer serves the workspace it was paired into.

## Paired by the service

Bots, a person's own turns and helpers, and an environment's logins go only to a computer that the runner's own system
service paired. Any other computer still does the jobs its person asks Tex for, and answers the rest with `runnerTooOld`:
installing the service is the update it needs. It can't be [kept for its owner's bots](#a-server-only-for-your-bots) either.

- The service says so once, with `service: true` in its request to pair. The computer's row keeps it from then on. No
  hello, setting, sign-in from the app or second pairing adds it, so a computer paired another way pairs again.
- It is the runner's own word. It keeps work off a computer that was set up another way; it does not prove what runs there.

Dropping the rule sends bots to a runner that was never installed to take them: `machineService.test.mjs` fails.

## A server only for your bots

Seyi (as Dev2), 2026-12-25: "I was thinking we could just treat our rented server as someones own computer", and, of the
stronger walls first asked for: "the walls made sense when the entire bot ran in a box, but now, part of a bot runs in cf
worker, workflows, data in context, etc, its different".

A person can say that a computer of theirs is only for their bots (`dedicated` on its row). Two limits lift there, and
nowhere else:

- **A bot whose environment has a repository, a network secret or a sign-in may run there.** Context still sends none of
  them (non-negotiable 1 stands): the bot uses what the computer itself is signed in to, such as its own GitHub login. It is told its
  repositories, and that saved secrets it may count on are not there, so it says what is missing instead of guessing.
- **A run may last two hours, as in the cloud, not one.** Its grant lives as long, and still ends with the run.
  A bot's helper has the same two hours there and the same
  grant (2026-12-25: two of 29 helpers in one real run took 48 and 51 minutes). A bot's own turn stays at 30 minutes.

What holds it:

- **Only that computer's own owner may say so, in the app** (the Computers panel, "Kept just for bots?", asked once
  "Whose bots?" is "Only mine"). No bot, no Tex action, no pairing, and nothing a runner
  reports about itself. The workspace's owner can't either.
- **Only for that owner's own bots, matched by user id,** or for every bot of the workspace on a server that gives each run
  its own box ([server-boxes](./server-boxes.md#a-server-for-every-bot-of-its-workspace)). Anywhere else `dedicated` stands only while `bots` is `mine` and no chat lets
  anybody else in. Lending the computer turns it off, and it does not come on again by itself.
- **It is decided for the computer that takes the run.** `admit` asks again as the run is assigned, so such a run, or its
  longer grant, goes to no other computer: a laptop refuses it with `needsSecrets`, and a run waiting for a server that is
  away says `offline`.
- **For everyone, with no switch,** since 2026-12-26. It was behind `bots.dedicated-computers` until then.

Context adds the environment's logins to such a run's requests itself, and the bot no longer leans
on the computer's own: [computer-logins](./computer-logins.md).

What it costs, said plainly: the owner's own bots are not held to a folder. They run as the runner's user, so each can read
the computer's sign-ins and the other bots' files, and one that goes wrong reaches them all. So keep nothing personal on
such a computer, and give it a GitHub login of its own that reaches only the repositories its bots need. The environment's
network rule and setup script are not applied there, as on any computer.

Removing the owner check, or the second look in `admit`, lets a run that leans on one person's sign-ins start somewhere it
was never allowed: `botOnDedicated.test.mjs` fails.

## The computer's key is not in the person's account

Bug Basher, 2026-12-25: a run has its person's reach, and the runner's key is kept where that reach ends. A computer
takes bots, turns and helpers only with the **system service** (`apps/machine-runner/src/guard.rs`, `src/keeper.rs`):
the key, the grant and the socket are held by one process under a system account nobody logs in to, the runs are
started by another in the person's account, and the program is in a folder only root changes.

- **It costs one administrator password, at install.** Only a separate account is a wall the system itself keeps, and
  making one takes an administrator. So there is no version of this without the password. Updates never ask again.
- **Without it a computer still does its owner's own jobs**, as before 0.3.0, and says nothing of bots: the runner
  leaves `botRuns`, `turnRuns` and `helperRuns` out of its facts, so the workspace object refuses it (`runnerTooOld`),
  and refuses one itself (`not_ready`). The Mac app's runner is such a one.
- **An earlier key is given up, not moved.** Installing the service pairs again with a new key and gives the old grant
  back. If Context doesn't confirm that, the install says which computer to remove there. The settings start fresh.
- **Nothing in the person's account can ask for a signature.** The keeper signs the hello for a challenge that came in
  on its own socket. A "sign this" would be the key in all but name. Whatever else must be signed is made in the
  keeper.
- **An account that becomes root without a password is refused**, at install and at every start: `NOPASSWD`, doas's
  `nopass`, the `docker` group, a Docker socket it can open. A check that fails counts as a way in. What isn't looked
  for: a root service that runs a program the person can change, as some Homebrew services do.

`tests/real/system.rs` installs the service with two real accounts and has a run try everything it can reach. The
service also serves a computer with no screen: it starts at boot with nobody logged in. Pairing still ends with a
person's yes on a short code: a server is never trusted because it asked.

## Each computer is a note

Seyi, 2026-12-24: "keep computers and computer settings more like files and folders".
Each machine has a note `computers/<name>.md` in its workspace, beside `bots/`: its owner's
handle, system, memory, cores, `when`, `bots` and slots in the front matter. It never holds
a key, a grant, a code, an address, a folder, an id or anything of a run: the text is built
from a short list of the row's fields, each an enum, a whole number or a checked word
(`apps/mcp/src/machines/machineNotes.js`). The row in the workspace object stays the source
of truth; an agent changes a computer with `/machines/app/set` or Tex's `computers` action
(`do: bots` sets `when` and `bots`), and the note follows.

- **The gateway writes it, with the acting person's session**, through the same
  `write_note` and `move_note` every client uses, so the note has a tree row, its folder's
  default visibility, history, a backup copy and a search entry. The workspace object does
  not write it alone: a first note under a new top-level folder is the control plane's to
  place, and a save's backup copy is the gateway's to write.
- **When:** after the panel's set and disconnect, after Tex's rename, limits, `bots` and
  disconnect, and when the panel lists the computers and finds a note stale. The listing is
  what writes the note of a computer a runner's pairing just added, because that call has
  nobody's session. A listing by someone who cannot write writes nothing.
- **Only what changed:** the row keeps its note's path and a sum of its text. A runner's
  status frames, "more time today" and a chat's rule change neither, so they write nothing.
- **A note that cannot be written fails nothing.** The setting stands and the note is tried
  again at the next change (a listing waits ten minutes after a failure).
- **Renamed:** the note moves. Two computers of one name: the second's note carries the
  first characters of its id.
- **Disconnected:** Context has no delete, and archiving needs the note's etag and an
  archive folder, so the note is rewritten to say the computer was disconnected
  (`connected: false`) and its person archives it. A computer that left on its own (its
  grant given back, a session's device timing out) is marked at the next change.
- A mail-only device is a session, not a computer, and gets no note.

Removing the short list (writing the row's facts as they are) puts whatever a runner
reports into a note the whole workspace reads: `machineNotes.test.mjs` fails.

## Reversing this

Removing `when` returns every lent computer to "always", which lets work start on a laptop
its owner is typing on: `machineWhen.test.mjs` fails. Removing the `bots` check lets one
person's bot run on another's computer without their yes: `machineBots.test.mjs` fails.
Sending a secret to a computer breaks non-negotiable 1: `botOnMachine.test.mjs` proves a
bot with an environment secret is refused.
