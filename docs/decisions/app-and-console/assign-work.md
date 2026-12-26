# Every manager is shown its idle bots and the unstarted projects, and assigns them (2026-12-26)

SUPA-473. Bots sat idle, or with 2 of 10 helpers at work, while projects nobody had been given waited in the backlog.
The first plan had a bot with a free helper take the next project itself. Seyi, 2026-12-25: "I would rather have the CTO
assign work". The first build then looked for the CTO's position, and Seyi, the same day: "why are we hardcording the
CTO? this is an org wide problem and should generalize on the org chart". So it is the same rule at every level.

- **One row in a manager's work list** (`apps/mcp/src/workspaceStore/assignWork.js`): its own idle bots, with their
  positions, how many helpers each may run and how many projects each holds, and the projects to assign, most urgent
  first. The row says what to do: set `assignee:`, `ask:` and `status: in progress` on the project. Nothing is assigned
  by code, and no bot takes a project.
- **The manager is the position above, by the same rule as a project nobody moves** (`darkRelay.js` `managerOf`), so no
  position is named in code. For a person it is the bot that is their delegate, since a person is never sent an alert.
  With neither, the bot is in nobody's row: a person whose delegate is Tex has no bot to send it to, so the bots right
  under them are shown to nobody yet. A bot that holds the seat above one of its own is not its own manager.
- **Idle means the hourly look found it so** (`workWake.js`): free to start, under its limit, not failing, with no row it
  can move. A bot that is running with helpers to spare is not in the row; the runner knows that, not this object.
- **What is left out:** a project somebody holds, one a person put off (paused, parked, on hold, deferred), one with no
  status, and one whose `look_again:` day has not come. That line sets aside a project nobody could start yet.
- **Whose project it is to assign.** One that names a bot in `builder:` is for that bot's manager. Any other is shown to
  each manager with an idle bot. `owner:` and `area:` do not narrow it: they say whose product it is, and most of an
  engineering team's bugs are owned by the product team. The cost is that a manager may be shown projects that fit none
  of its bots, and it leaves those.
- **Fast both ways.** A newly idle bot has its manager looked at now, and the bot it assigns to is started when the
  project is saved. A bot found running is looked at again in 10 minutes instead of an hour.
- **No repeats.** The row's version is which bots and which projects, so changed words or counts do not start the
  manager again, and its own block on the row holds until one of the two changes.
- **Limits stay the organization's.** How many projects a bot may hold is a rule in its own notes; the row shows the
  count and enforces nothing.
- **Privacy:** only projects the manager's own person may open are in the row. Whether the chosen bot may open one is
  not checked.

The simulator's `--rule assign` (`infra/bot-runner/sim/backlog.mjs`) compares this with bots taking projects themselves.
The manager's delay there is a guess, said so with the result, until real assignments can be timed.

On by default; `CONTEXT_ASSIGN_WORK=off` on the gateway is the switch. `apps/mcp/test/assignWork.test.mjs` fails if any of
this is reversed.
