# An idle bot with work it can move is started again (2026-12-24)

SUPA-325. Seyi asked why the bots were idle on 2026-12-24 at 1:21 AM ET. A managed bot's run starts only when something
new reaches it, so one that ended with work left slept on it: two builders were off for up to an hour with 9 and 10 open
asks, and most of the threads waiting on them were about projects already finished. Asked "Wake idle bots every 15
minutes while they have work they can move?", Seyi said "Yes, build it".

- **It runs in the workspace's own object, on its alarm** (`apps/mcp/src/workspaceStore/workWake.js`). The object
  already holds every work list, so a look costs one question to the runner and one read, and no run, box or model. The
  runner's daily sweep is unchanged.
- **The runner is asked first.** A bot that is running, waiting, paused, signed out or at today's limit is left alone and
  its work is not read. The runner drops the wake if the bot got busy in between, so it never adds a second run.
- **Only work the bot can move counts:** a row to act on, or its own approval. A row waiting on someone else, one it said
  it is on in the last 2 hours, and a notice do not.
- **Mail about finished projects wakes nobody** (`asks/finishedWork.js`): every project the topic names is finished, and
  the ask is older than the project's last save. A person's line, an approval, an ask opened again and an ask made since
  the project ended still count.
- **Two tries at the same rows, then a rest** of 6 hours or until a row is new or changes. A bot whose runs failed gets
  one, because the runner already retried it. This is what keeps a bot with work it can't move from running all day.
- **Bots take turns,** one a minute at most, each every 15 minutes.

In the simulator (`pnpm sim`), a bot whose sessions end with 3 pieces of work left never finished them before and now
finishes all 3 at minute 68 (`left-work`). A bot that leaves the same work every time runs 12 times in 8 hours, where it
ran 4 times and stopped (`stuck-work`); without the rest it would be tried at every look. Over 20 random days the cost
per finished task did not change ($1.53, made-up token counts).

Off switch: `CONTEXT_WORK_WAKE=off` on the gateway. Each look logs `work_wake` with why. Reversing it:
`apps/mcp/test/workWake.test.mjs` and `infra/bot-runner/test/sim.test.mjs` fail.
