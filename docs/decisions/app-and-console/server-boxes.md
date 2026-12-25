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
  starts only while its whole 6 GB is free and the system's 8 GB too. A computer's usual
  limits of 4 hours a day and 20 a week don't count here, because many runs at once would use them up in minutes. A limit
  the owner chose does.
- **If the server itself runs out, a long run goes first,** then a quick turn, and the runner last (`oom-score-adj`). That
  can happen, because the sizes together are more than the server has: many builds would have to grow at the same moment.
- **The disk is watched, not walled.** Podman without root can't hold a folder to a size. So no run starts when less than
  40 GB is free, and a run is ended when its own files pass its share (10 GB for a quick turn, 60 GB for a long one), or
  when the disk is nearly full and it has more than a little (`boxes/disk.rs`). A run can pass its share for a moment,
  which is what the free room is for.
- **Codex may not run "read only" here.** It keeps such a run to reading with walls of its own that no box has room for.
  With its environment's logins it could still change something elsewhere, so the server refuses it.
- **Only what its owner's environment can log in runs here.** A run without that tool's login, a run for somebody else,
  and one that wants the screen are refused.
- **The bot's environment is put in the box, each time** (`boxes/environment.rs`): its variables, its repositories in
  `~/work`, then its setup script, from the words its owner approved and Context sent. All of it happens inside the box,
  never on the server. The tool starts at once and the rest goes on beside it, so an answer never waits for a setup
  script: `/tmp/prepared` says how it went once it is over. A variable never replaces one the run already has.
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
- **One owner's trusted bots.** Boxes share the server's kernel. That is enough between one owner's own bots and not
  between strangers, so a server is never lent.

What it costs: a run's code is fetched again every time, because nothing is shared between boxes.

Each half of the service gives up new rights as it leaves root (`account::become_account`), except a server's worker:
podman without root needs one small root program (`newuidmap`) to give a box its own accounts. That worker starts no run
outside a box, its account has no way to root, and the setup refuses one that has.

`box/server-setup.sh` makes a new Ubuntu 24.04 server into one: updates, the account, a firewall that lets in ssh by key
alone, and the runner. Only Linux can be a server.

Reversing any of this fails a test in `src/boxes/tests.rs`, `src/boxes/room.rs`, `src/boxes/filter.rs` or
`src/forwarder/tests/boxes.rs`. The last one starts real boxes and tries every wall from inside; it runs on Linux in the
full checks.
