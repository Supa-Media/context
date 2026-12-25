# A bot run on a lent computer (SUPA-316, Seyi, 2026-12-24)

A card that says `runs_on: computer` (with `computer: any` or one machine's id) is run on a computer its people lend,
through the `context-machine` runner, and not by this Worker. The contract is
[computers](./computers.md#a-bot-run-on-a-machine), and the Cloudflare run is [bot-runner](./bot-runner.md); this is what differs from a Cloudflare run, and what does not.

**The same.** The grant is the bot's own run grant, minted by the control plane only for the bot's person
(`openForBot`, the gate's own check): the card is read as that person, must be theirs, and is read again at start, so
a card that changed, was paused, or left computers while its item waited starts nothing. The run is bound as the bot.
Only an item's kind and note path are kept and sent, never mail text. The transcript is written by the gate's writer
at `bots/<owner>/<bot>/sessions/<timestamp>.md`, and the grant ends with the run. Mail batches for the card's
`batch_minutes`; a person's line, an interrupt, a routine and a wake start now.

**Different.**

- **No credential leaves Context.** No model key, vault secret, network secret, environment sign-in or repository
  token goes to a computer (non-negotiable 1). A bot whose environment names a repository, or has any vault entry
  sealed for it (a network secret or an environment sign-in, whoever saved it), is refused with `needsSecrets`, and a
  vault that can't be listed refuses too (`vaultUnread`), so "couldn't check" never reads as "none". A bot with no
  environment, or one with only a network rule, hosts, a setup script and variables, runs. The bot's own saved model
  sign-in is not a reason to refuse: it is never opened for a computer run. The environment's network rule, setup
  script and variables are **not applied** on a computer; the environment is read only to decide this. The one place
  such a bot may run is [a server only for its person's bots](./computers.md#a-server-only-for-your-bots), and nothing
  is sent there either.
- **The queue is the workspace object's**, not a Durable Object per bot: one row per bot in `ws_bot_computer`
  (`apps/mcp/src/botRunner/machineRun.js`), tried when it is due, when a machine connects, reports or finishes a run,
  and on the object's alarm (the `botcomputers` kind in `dueTimes`). Before any grant is minted the object asks its own
  machine rows whether a computer would admit the bot, so a bot waiting on a closed laptop costs nothing.
- **Whose bot it is, for the computer's `bots` rule, is the grant's person** (`session.actorUserId`), never a field a
  caller sends. `place` puts the bot's identity, `kind: "bot"`, the `@work` folder and "no computer use" after
  anything else in the assignment, so nothing upstream can turn a bot's run into a job or point it at a folder.
- **One run per bot, and the next only after the last is settled.** Items that arrive during a run ask for one more
  after it; the transcript is written and the grant ended before that one starts.
- **Each run's end names its own grant** ([bot-run-grants](./bot-run-grants.md)). With `bots.grant-per-run` on, the row
  keeps the hash of the run's grant (`grant_hash`: it names the grant and opens nothing), and the end, a refusal and a
  stuck finish end that one alone, so a cloud run of the same bot goes on and the transcript is still written.
- **A computer start still waits for a live cloud run**, so a bot is never working in two places. It asks the cloud
  runner first and mints nothing while that says `running` or `waiting` (`cloudRun`), or can't be asked
  (`cloudUnread`). With the flag off this also protects the grant: a bot then has one, which a mint would replace and
  a refused start would end, and a computer run that ends beside a live cloud run ends nothing and loses its
  transcript (`botOnMachine.test.mjs`, `botOnMachineStart.test.mjs`).
- **A run whose computer goes away is done again** (Closer's QA of context#1766, 2026-12-24). While the computer is
  not connected, or has not reported for three minutes, `status` keeps `computer` and adds `waiting: {since, reason:
  "wentAway"}`: nobody knows whether the run goes on, so the app says "Waiting for <computer>", never "Running on". If
  the computer comes back with the run, it carries on. If it comes back without it, or its deadline passes, the run is
  `lost`: its transcript is written, its grant ends, and the work starts again at once wherever the card allows.
  Nothing else would wake the bot for the mail it was reading. The next run's brief says the last one was cut off and
  to check what is already done before it sends or changes anything; a lost run's grant is ended first, so the two
  never act at once. It is done again at most twice in a row (`REDO_MAX`), because a run may be what takes its computer
  down, and never after its person pressed Stop. `botOnMachineLost.test.mjs` holds each of these, and
  `test/e2e/botRunLost.e2e.mjs` kills the real runner half way.
- **A run lasts the grant's hour at most.** The deadline is the earlier of two hours and the grant's end; today the
  control plane's grant lives 60 minutes and is not renewed on a computer. Anything unfinished is the next run's.
- **No spend ledger, daily limit, helper pool, kept workspace or health check.** `raise` and `reset` are refused for a
  computer bot; `status`, `wake` and `stop` are answered by the workspace object (`ws.bot.computer`), and `stop`
  cancels the run on the machine. `status` adds `computer: {id, name} | null`, `waiting: {since, reason?, long} |
  null` and `chosen: {id, name | null} | null`, the computer the card names, so an idle bot's panel says where its next
  run goes.
- **Not in the unified fleet.** `unifiedInbox` stays a Cloudflare bot's: a computer bot gets no work-list script and no
  timed work wake. It reads its mail through `orient` with `for: bot`.
- **Tex hears nothing of it.** A machine's events for a bot's run (`chat: "bot"` on its row) go to this queue and never
  to the texting Worker (`routeMachineEvent`).
- **`CONTEXT_BOT_COMPUTERS=off`** turns it off: a computer bot is then told as a self-hosted one is. It does not need
  `CONTEXT_BOT_RUNNER` or the runner binding, so a self-hosted gateway without Containers can still run bots on its
  people's computers.

Reversing any of this: `apps/mcp/test/botOnMachine.test.mjs` fails (its header lists the guards that were broken on
purpose and the test each one failed).
