# The CTO is shown idle bots and unstarted projects, and assigns them (2026-12-26)

SUPA-473. Bots sat idle, or with 2 of 10 helpers at work, while projects nobody had been given waited in the backlog.
The first plan had a bot with a free helper take the next project itself. Seyi, 2026-12-25: "This one is interesting, I
would rather have the CTO assign work". The CTO already could, on an hourly sweep that did not say who was idle.

- **One row in the CTO's work list** (`apps/mcp/src/workspaceStore/assignWork.js`): the idle bots it leads, with their
  positions, how many helpers each may run and how many projects each holds, and the projects to assign, most urgent
  first. The row says what to do: set `assignee:`, `ask:` and `status: in progress` on the project. Nothing is assigned
  by code, and no bot takes a project.
- **The CTO is a position, never a bot's name.** It is the bot seat titled CTO on the org chart, and its bots are those
  whose positions report up to it. With no such seat there is no row.
- **Idle means the hourly look found it so** (`workWake.js`): free to start, under its limit, not failing, with no row it
  can move. A bot that is running with helpers to spare is not in the row; the runner knows that, not this object.
- **What is left out:** a project somebody holds, one a person put off (paused, parked, on hold, deferred), one with no
  status, and one whose `look_again:` day has not come. That line is how the CTO sets aside a project that can't start.
- **Fast both ways.** A newly idle bot has the CTO looked at now, and the bot it assigns to is started when the project
  is saved. A bot found running is looked at again in 10 minutes instead of an hour.
- **No repeats.** The row's version is which bots and which projects, so changed words or counts do not start the CTO
  again, and its own block on the row holds until one of the two changes.
- **Limits stay the CTO's.** How many projects a bot may hold is a rule in the organization's own notes; the row shows
  the count and enforces nothing.
- **Privacy:** only projects the CTO's own person may open are in the row. Whether the chosen bot may open one is not
  checked.

The simulator's `--rule assign` (`infra/bot-runner/sim/backlog.mjs`) compares this with bots taking projects themselves.
The CTO's delay there is a guess, said so with the result, until real assignments can be timed.

On by default; `CONTEXT_ASSIGN_WORK=off` on the gateway is the switch. `apps/mcp/test/assignWork.test.mjs` fails if any of
this is reversed.
