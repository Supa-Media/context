# A project is always in one bot's inbox (2026-12-25)

SUPA-473. Seyi, 2026-12-25: "every single project should have an assignee on the hook for moving it forward", and "Is
there a way we can have it so that a project must Always stay in someones inbox". Projects stood still in three ways: no
`assignee:` line, so everyone saw a project to review and nobody one to do; a block recorded on another bot, which took
the project off its holder's list for up to a day and put it on nobody else's; and a pass that the next bot only met at
its next hourly look.

- **An active project always has a holder** (`apps/mcp/src/workspaceStore/ownedProjects.js` `actingHolder`). With no
  `assignee:` line it is held by the first bot its `builder:` names, else the first its `owner:` names. `open_project`
  writes the line.
- **Any other project with no assignee is in its lowest owner's inbox** (2026-12-26). Seyi: "if something doesnt have an
  assignee, we tell the owner to assign it based on the lifecycle steps, if it doesnt have an owner, it goes in the inbox
  of the area owner, if no area , to org owner". So the backlog and projects with no status are held too, by the first
  bot of the project's ladder (`projectLadder.js`), asked to name whoever does its open lifecycle step (`ownedProjects.js`
  `triageAsk`). This replaced two plans: idle bots taking projects, and managers handing them to idle bots. One put off
  (paused, parked, on hold, deferred, an idea) is asked about by nobody, and `look_again:` still quiets a backlog one.
- **A bot holds at most 1.5 projects per helper** (Seyi, 2026-12-25: "lets limit to 1.5x helper count"). Whoever assigns
  is shown each bot's room, most first (`projectRoom.js`), beside the row and not in its version, so it changing wakes
  nobody. It is shown, not enforced: a save past the limit lands, because a full bot is better than no holder.
- **Waiting on another bot is a handoff, not a block** (`projectHandoff.js` `refusedFor`). The holder's block is refused,
  with the bot to pass it to, found by its name or the position it holds. The runner keeps the claim and shows those
  words. A wait on a person, a date or a check is still a block, because no bot could go on.
- **`ask:` says what the holder is to do next,** one line beside `assignee:`, shown to the holder alone.
- **The bot it is passed to is looked at now** (`workWake.js` `soon`), if it is idle and under its limit.
- **Lifecycle steps are unchanged:** a step still reads its project's written `assignee:` only, because a step has an
  owner of its own.
- **One nobody moves goes to its holder's manager** (`projectLimits.js`), the bot in the seat above, or the next one up
  when that bot is offline too. It goes up when its holder has not checked in for 2 hours, when the holder was started
  for it twice and left it (`workWake.js` comes to rest), or when it went back and forth between the same two bots three
  times in a day. The note is not written: the manager holds the project in the work lists, with why as its `ask:`, until
  the note is next saved, with the same holder or another.
- **Two hours** came from `pnpm sim:handoffs`. If the next bot sits on 1 hand-off in 10 (assumed), a project takes 22.5
  hours with no limit, 11.6 with 2 hours and 10.8 with 1, and at 1 hour the manager gets twice as many too early.
- **What it can't do:** a project held by a name that is no bot in Agent Mail (a person, a Claude project's thread) is in
  no bot's inbox.

On by default; `CONTEXT_PROJECT_HANDOFF=off` stops the refusal, the early look and the move to a manager.
`apps/mcp/test/projectHandoff.test.mjs`, `apps/mcp/test/projectLimits.test.mjs`, `apps/mcp/test/projectTriage.test.mjs` and `infra/bot-runner/test/workReconcile.test.mjs` fail if any of it is reversed.
