# On a server, every run is in a box of its own

Decided by the owner, 2026-12-25 (SUPA-316): "these hosts will be empty buckets where we can inject all the details
needed ... it wouldnt need its own login in the server, rather just a 1 time environment install". One box for one task,
sized for it, and helpers "physicaly isolated". A server is a computer like any other in Context, kept for its owner's
bots; what differs is `service install --system --server`, which root writes in the service file (`src/boxes.rs`).

- **One container a run, thrown away after.** Podman, started by an ordinary account with no password and no way to
  root. The run is not root in its box either, has no rights of the system's, and can't get any: no program in the image
  may change who it is.
- **No network at all.** A box has a loopback of its own and one socket file, which leads to the run's own forwarder
  (login-forwarder.md) and nowhere else. So no rule about addresses can be wrong or missing: another box, the server and
  the provider's own addresses don't exist in there.
- **It can't make a box in a box.** Podman's list of allowed kernel calls lets a program make user namespaces, where it
  is root of its own and reaches kernel code nobody else can. Ours is podman's list without those (`boxes/filter.rs`).
- **The kernel holds the size.** 2 GB for a quick turn, 6 GB for a long thread or a helper. From 590 real runs: nine in
  ten quick turns stayed under 1.8 GB, and nine in ten of the largest helpers under 4.9. A run that grows ends itself.
- **A server is filled by memory, not by a count of slots** (`boxes/room.rs`). Some room is kept for quick turns, 2 GB
  for each 16 GB of the server up to eight, so long work never makes a person wait for an answer. Each run counts as 2 GB
  whatever its size, because over a day of ten bots 41 tasks at once used 45 GB between them, and 67 used 61. A long run
  starts only while its whole 6 GB is free and the system's 8 GB too. A box takes its memory after it starts, so for
  its first five minutes a long run is also counted as 6 GB of what reads as free (2026-12-26): without that, two long
  starts on one reading both passed. A computer's usual
  limits of 4 hours a day and 20 a week don't count here, because many runs at once would use them up in minutes. A limit
  the owner chose does. The computer's page is told the same (`used.dayCounts`), so it doesn't call such a server paused.
- **If the server itself runs out, a long run goes first,** then a quick turn, and the runner last (`oom-score-adj`). That
  can happen, because the sizes together are more than the server has: many builds would have to grow at the same moment.
- **The disk is watched, not walled.** Podman without root can't hold a folder to a size. So no run starts when less than
  40 GB is free, and a run is ended when its own files pass its share (10 GB for a quick turn, 60 GB for a long one), or
  when the disk is nearly full and it has more than a little (`boxes/disk.rs`). A run can pass its share for a moment,
  which is what the free room is for.
- **Codex may not run "read only" here.** It keeps such a run to reading with walls of its own that no box has room for.
  With its environment's logins it could still change something elsewhere, so the server refuses it.
- **Only what an environment can log in runs here.** A run without that tool's login and one that wants the screen are
  refused. So is a run for somebody else, unless the server is kept for every bot of its workspace (below).
- **The bot's environment is put in the box, each time** (`boxes/environment.rs`): its variables, its repositories in
  `~/work`, then its setup script, from the words its owner approved and Context sent. All of it happens inside the box,
  never on the server. The tool starts at once and the rest goes on beside it, so an answer never waits for a setup
  script: `/tmp/prepared` says how it went once it is over. A variable never replaces one the run already has.
- **The leave-full-runs switch comes from the runner** (`boxes/environment.rs`, `boxes.rs`, `guard.rs`): every boxed run
  gets `BOT_LEAVE_FULL_RUNS` from the server runner's own service environment, defaulting to `"1"`.
  Only an explicit `"0"` disables it. It replaces any note variable of that name and leaves every other variable
  unchanged. `guard` forwards only that variable from the root service environment to the worker's cleared environment,
  never to the keeper.
- **The environment's network rule is a wall here.** `none`, a list or everything, held by the forwarder, which is the only
  way out. One address can answer for many websites, so under a rule the forwarder opens each connection and passes on
  only requests for the website it was made for (`src/forwarder/inside.rs`). It checks the website's certificate itself.
  It reads the `Host` of a request, not other headers or bodies, which reach the allowed website as they were sent.
  The price: no WebSockets, no HTTP/2, and a browser there has to be told to trust it. Context and the websites of the
  environment's logins are reached under any rule. A server refuses a run without an environment. A computer without
  boxes is sent no environment and refuses one: there the rule would only be a request.
- **GitHub.** Where Context adds GitHub's access (computer-logins.md), a box reads and changes the environment's
  repositories under any rule, `none` included. With no login it can also read what anybody can on `github.com`, public
  repositories too, and change nothing there. Where it doesn't, naming a repository under a list lets the box reach all of `github.com`,
  and only public repositories can be cloned.
- **Only the conversation stays, for a week**, for the box that carries it on, one at a time. Everything else a run
  wrote is deleted as it ends. Work is kept where other people can see it: in Context or on a branch.
  When the server leaves Context, every box is ended and then every conversation deleted, in the bots' account
  (`logins::sessions::forget`, `tests/fake/server.rs`).
- **No box, no work.** Without the kernel's limits, the call list or the image, the server stays offline. It never falls
  back to running outside a box.
- **The image is built on the server** from `box/Containerfile`, again every week, so the tools and the system in it are
  never old. The one in use stays until the new one is whole and each tool in it has started once. A run never waits for it or fetches anything.
- **Trusted bots of one workspace.** Boxes share the server's kernel. That is enough between bots its owner trusts and not
  between strangers, so a server is never lent to a chat or outside its workspace.

## A server for every bot of its workspace

Seyi (as Dev2), 2026-12-25: "I want everyones bots running on this, not just mine".

Its owner may choose "Every bot here" and still keep the server just for bots. Then each bot of the workspace runs there as
the owner's own do: its own environment, its own logins, no share of the owner's limits. What holds it:

- **Only where each run has its own box** (`keptForAll`, `apps/mcp/src/workspaceStore/machineRoom.js`): a runner paired by its
  system service, that says it runs in boxes and takes environments. A laptop can't be kept for everyone.
- **The owner says it for everyone.** A yes given for "Only mine" ends when "Every bot here" is chosen, and is asked again.
  It goes back to "Only mine" once other people's runs there are over. "None" always works at once.
- **Each person's logins stay theirs.** A run gets only the logins of its own bot's person, from the card and environment that
  person approved in the app. The server's owner can't approve for them.
- **A bot comes there by name.** "Any" still means its person's own computers, so its card names the server. Naming it changes
  the card, so its person approves it for that server, and is told what whoever runs it could do.
- **It counts as theirs once named** (2026-12-26): their bot's own turns run there as well as its helpers, `only_my_computers`
  allows it, and a bot held to it waits for it as for a computer of theirs. Until then only helpers could, so a colleague's
  bot on Tex had no place to answer from. A laptop lent to every bot, and a server kept for its owner's own, still don't.
- **Several environments at once,** because no two runs share a box. A computer without boxes still keeps to one.

What it costs: whoever runs the server controls it. They could read what every bot there writes while it runs, and its
conversation for the week it is kept, and use a run's logins, through Context, until that run ends. So could a bot that broke
out of its box. A login itself never reaches the server, so none outlives its run there.

What a runner says of its boxes is its own word: a server's owner could change their runner to say it. That gives them no
more than running the server does. It takes their own yes, the bot's person naming that server and approving it, and a
live run there, each checked by Context.

To its runner such a run is the owner's own (`fromOwner`), because the owner said so in the app. Reversing any of this fails
`apps/mcp/test/serverForAll.test.mjs`.

What it costs: a run's code is fetched again every time, because nothing is shared between boxes.

Each half of the service gives up new rights as it leaves root (`account::become_account`), except a server's worker:
podman without root needs one small root program (`newuidmap`) to give a box its own accounts. That worker starts no run
outside a box, its account has no way to root, and the setup refuses one that has.

`box/server-setup.sh` makes a new Ubuntu 24.04 server into one: updates, the account, a firewall that lets in ssh by key
alone, and the runner. Only Linux can be a server.

Reversing any of this fails a test in `src/boxes/tests.rs`, `src/boxes/room.rs`, `src/boxes/filter.rs` or
`src/forwarder/tests/boxes.rs`. The last one starts real boxes and tries every wall from inside; it runs on Linux in the
full checks.

How often long work waits is in the log: `computer_full` for each start refused for room, with the long work and turns
running then, and `freeMb` on every `tex_bot_runners` line. A newer runner on a server that advertises the capability
reports its one-minute processor load and free disk, and with its own `healthReports` opt-in bounded CPU, memory,
root-disk and top-process readings through the `healthV1` status view; both flags default off (SUPA-316). The same line then
carries `health`: the CPU, memory and root-disk readings with their sample and receive times, and only a count of processes.

## One full plan never stops the server

2026-12-26, 4:51 PM ET: one person's Claude plan reached 95%, the runner paused Claude until its reset three days later,
and the server refused every bot, those on ChatGPT too. "Pause near my plan's limit" is for somebody's own computer, where
the computer's login is that person's. A server has none: each run brings its environment's. So Context tells a server's
runner not to pause and keeps no pause it names (`workspaceStore/machineRoom.js` `pausesWhole`); a login Claude refuses
rests alone, and another saved for the same environment is tried (`http/claudeSignIn.js`). Reversing it fails
`apps/mcp/test/machineSockets.test.mjs`.

## Whether it is up is looked at every five minutes

*Seyi, 2026-12-27:* "this can be done tonight, also it doesn't have to notify me, just update the metric and alert
torvalds maybe, things only come to me if it's something only I can handle".

Until now a bot worked out a day's uptime from the logs the next morning, and a stop nobody asked about was missed.

- **The workspace object looks, by plain code** (`workspaceStore/serverWatch.js`), so no bot is woken to find nothing and
  the watch does not stop with the server. Only a server kept for every bot is watched, never somebody's laptop.
- **Up** means its runner spoke within three minutes and says it is ready. Being connected says nothing: a server that lost
  its power keeps its socket for a while, and each release of Context cuts every connection for some seconds. A login that Claude or ChatGPT refuses is not seen here.
- **Time nobody looked is not counted**, up or down. The day is New York's.
- **A stop is told once, and once more when it is over**, each after two looks in a row that agree.
- **Who is told is a note, not code.** A routine in `routines/when-server-down/` or `when-server-back/` waits for that
  instead of a time (`packages/shared/src/areaRoutines.cjs`), and goes to whoever holds the seat. An event outside this
  list is still a folder that "isn't a schedule".
- **The metric's sheet** is filled every hour by a data source whose about.md says `source: server`
  (`data/sync/runServer.js`). It writes `minutes` and `up`. `turns` and `answered` in the same rows are kept by whoever
  runs the bots, and it never changes them. Any owner or editor may start it, in the app or with `data_sync`.

It cannot see Context itself being down. Reversing any of this fails `apps/mcp/test/serverWatch.test.mjs`.

## Cloudflare answers while the server is away

*Seyi, 2026-12-27:* "backup wise I was thinking cloudflare", "i also don't want to run up a bill on cloudflare when not
needed".

A bot held to the server (`only_my_computers: on`) used to wait until the server was back. With `computer_backup: cloudflare`
on its card, the bot runner's box answers for it meanwhile (`apps/mcp/src/botRunner/cloudBackup.js`).

- **The same tool on the same plan.** The box starts the card's own coding tool with the environment's sign-in. Tex's own
  models, which are paid by use, are never tried, because `only_my_computers` stays on. Turning that off is not this: it
  sends the bot to Tex's models, and at a brief gap too.
- **Away is five minutes of silence** from every computer the card allows. A runner speaks every minute and a reconnection
  takes seconds, so neither opens a box. A server that is there but full, or signed out of a tool, is not away: its work
  waits for it as before.
- **Checked where the message is handed over and again as the box starts**, so a server that came back in between leaves
  the box off, and one message is never answered twice. A run already going in the box finishes, and mail for that bot
  waits until it has.
- **Nothing stays on.** The box closes as its run ends, whatever `warm_minutes` says, and nothing is kept ready.
- **It is the card's word, one bot at a time.** Any other value is no backup. The app has no switch for it yet.

Not covered: a turn the server was in the middle of. Tex reports it lost, and it is given again only if it had changed
nothing yet. Reversing any of this fails `apps/mcp/test/cloudBackup.test.mjs`.
