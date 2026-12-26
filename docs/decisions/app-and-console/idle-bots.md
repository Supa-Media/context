# An idle bot with work it can move is started again (2026-12-24)

SUPA-325. Seyi asked why the bots were idle on 2026-12-24 at 1:21 AM ET. A managed bot's run starts only when something
new reaches it, so one that ended with work left slept on it: two builders were off for up to an hour with 9 and 10 open
asks, and most of the threads waiting on them were about projects already finished. Asked "Wake idle bots every 15
minutes while they have work they can move?", Seyi said "Yes, build it". On 2026-12-25 the look moved to every hour,
except when a movable row is due within that hour (SUPA-459).

- **It runs in the workspace's own object, on its alarm** (`apps/mcp/src/workspaceStore/workWake.js`). The object
  already holds every work list, so a look costs one question to the runner and one read, and no run, box or model. The
  runner's daily sweep is unchanged.
- **The runner is asked first.** A bot that is running, waiting, paused, signed out or at today's limit is left alone and
  its work is not read. The runner drops the wake if the bot got busy in between, so it never adds a second run.
- **Only work the bot can move counts:** a row to act on, or its own approval. A row waiting on someone else, one it said
  it is on in the last 2 hours, and a notice do not.
- **A row that has waited 30 minutes gets one try** at the hourly look, so the bot is told how to unblock it. The same
  waiting rows do not start another run on later hourly looks, or after the six-hour rest, until a new one joins them
  (SUPA-459). One leaving does not count, and neither does a row only changing. Seyi, 2026-12-24, 1:38 AM ET: "lets be sure to tell them why they were woken up, and prompt them how to
  unblock things".
- **A bot's own block is honored** (SUPA-459): the row is not tried before the block ends. A project's or a step's `due`
  is its deadline, not a "not before", so it holds nothing back.
- **A row with no time it has waited since is not tried.** A missing time used to read as waited long enough. A project
  says when it was last updated, so it is tried once it has stood 30 minutes; one already tried and saved again is not
  forgotten meanwhile, so a run that edits its own project does not earn another.
- **That run is given the waiting rows it was woken for** (`RUN_WOKEN`, `infra/bot-runner/src/workHints.mjs`). A run
  whose list has nothing to act on ends before its model starts, so until 5 AM ET that night a bot whose rows all waited
  was woken and did nothing. They count in that run only, and none is left over to start a follow-up run.
- **A wait of a day or more needs a written reason,** the bot's own waits included: that first night, bots looked into a
  row and set it aside until two days later.
- **The run is told why it was woken and what to do about each kind of row.** The object sorts the open rows by what they
  wait on (`workspaceStore/wakePlan.js`): the bot itself, a decision, the person it assists, another bot or a review,
  code, a date or a real case, or only the closing. The runner writes the prompt from the kinds that are there
  (`infra/bot-runner/src/wakePrompt.js`), so advice for a kind is said only when there is a row of it.
- **It reads the mail before the project note.** That night some projects noted as waiting on a person had their answer
  already, and others had never been asked. An ask an assistant holds waits on the assistant, not on the person.
- **It points at the organization's own policies and grants nothing:** a hold, a failed check and a named person's
  approval stand.
- **The plan holds ids, paths, names and times,** never a subject or a line of mail, and the runner refuses any other
  shape. The simulator found the runner refusing the plan before it was taught it: the wake then counts as not taken.
- **Mail about finished projects wakes nobody** (`asks/finishedWork.js`): every project the topic names is finished, and
  the ask is older than the project's last save. A person's line, an approval, an ask opened again and an ask made since
  the project ended still count.
- **That mail closes itself.** On a bot's check-in, the threads that wait on it and the ones it asked close behind the
  answer when their projects are finished (`asks/finishedAsks.js`), up to 50 at a time (10 until SUPA-459), with a line that names the project. The
  asker's bot is not woken, as nothing is left to do, and an ask opened again stays open. It goes through the one close
  act, so a reader who may not write closes nothing, and `CONTEXT_ASK_RULES=off` stops it.
  `apps/mcp/test/finishedAsks.test.mjs` fails if it is reversed.
- **A comment a bot settles is saved** (2026-12-24, the first hour live: Closer and Bug Basher were each woken again for
  five comments they had already settled, which only their own run had kept). The runner's "verified" on a comment marks
  that bot's item read in the workspace object, up to the comment it read, so it is not listed again until a newer line
  comes. Never a person's comment, or one asked of a position: those are settled by a reply. The comment stays in the note.
  `apps/mcp/test/settleComment.test.mjs` and `infra/bot-runner/test/workReconcile.test.mjs` fail if it is reversed.
- **Two tries at the same rows, then a rest** of 6 hours or until a row is new or changes. A bot whose runs failed gets
  one, because the runner already retried it. This is what keeps a bot with work it can't move from running all day.
- **Bots take turns,** one a minute at most, each every hour, or sooner when a movable row is coming due in the next
  hour (`now < due <= now + 60 minutes`). Work that is already overdue does not pull the look forward: bots carry many
  overdue rows, and treating those as due within the hour would keep the old short cadence.
- **Mail still wakes at once.** A person's line or an interrupt starts a run now; other mail waits the card's
  `batch_minutes`. The hourly look is only for leftover work after a run ended.

In the simulator (`pnpm sim`), a bot whose sessions end with 3 pieces of work left never finished them before and now
finishes all 3 (`left-work`). A bot that leaves the same work every time is tried a few times in 8 hours, not every
hour (`stuck-work`); without the rest it would be tried at every look.

A bot found running is looked at again 10 minutes later, not an hour (2026-12-26), so one that has just ended is not
taken for busy; what counts as a try, and the rest after two, are unchanged. An idle bot with nothing it can move is
shown to its manager ([assign-work](./assign-work.md)).

Off switch: `CONTEXT_WORK_WAKE=off` on the gateway. Each look logs `work_wake` with `trigger: "timer"` and why, so
timer-started runs can be counted. Reversing it:
`apps/mcp/test/workWake.test.mjs`, `infra/bot-runner/test/wakePrompt.test.mjs` and `sim.test.mjs` fail.
