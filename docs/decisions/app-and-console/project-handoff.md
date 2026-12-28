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
  bot of the project's ladder (`projectLadder.js`), asked to name the one bot that will carry it from start to finish, starting at its open lifecycle
  step, never a bot for each step (`ownedProjects.js` `triageAsk`). Idle bots do not take projects themselves. One put off
  (paused, parked, on hold, deferred, an idea) is asked about by nobody. One that can't
  start yet is kept by its owner, whose `ask:` says what it waits on, with no date: Seyi, 2026-12-25, ruled out snoozing
  a backlog item. A `look_again:` already on a page still quiets it.
- **A bot holds at most 4 projects** (Seyi, 2026-12-27: "lets do 4 projects each", in place of 1.5 for each helper).
  Whoever assigns is shown each bot's room, most first (`projectRoom.js`), beside the row and not in its version, so it
  changing wakes nobody. It is shown, not enforced: a save past the limit lands, because a full bot is better than no holder.
- **A project never waits on another bot, and never moves to one** (Seyi, 2026-12-27: "most bots should be able to
  complete their work even if other bots are paused right? thats the goal"). This replaces the rule of 2026-12-25 that
  such a wait was a handoff. The holder's block is refused (`projectHandoff.js` `refusedFor`), naming the bot by its name
  or the position it holds, and the holder has a fresh subagent stand in for that seat ([seat checks](./seat-checks.md)).
  The runner keeps the claim and shows those words. A wait on a date, a check, a pull request or somebody outside is
  still a block, because nobody here could go on. A project still moves when its holder is offline or leaves it
  twice: up the ladder, below.
- **A bot written as a person is still a bot** (`botByHandle`). On 2026-12-26 a block on another bot was refused, and a
  minute later the same bot recorded it on "@" and that bot's name. A handle no person card here has is read as the bot's.
- **Waiting on a person with a mailbox gives them the project** (2026-12-26; Seyi: "if its a person, why isnt the person
  the assignee and therefore in that persons mail"). The holder's block is refused with their handle, found by handle,
  the name on their card or their position. `assignee:` naming them is an ask on them, shown as the project's title and
  its `ask:` line; for one with an assistant, the assistant sees it first. It comes back to the bot that passed it
  (`projectHolders.js` `passedBy`), which is woken, when the ask is settled, with the words they settled it with, or
  after a day with nothing saved, so that bot follows up. Only then does it go up the ladder.
- **A project goes only to somebody with a mailbox** (`apps/mcp/src/projects/assigneeInbox.js`; Seyi, 2026-12-26: "we
  have to make sure they can only choose assignees with a mailbox"). A bot had passed one back to a Claude project's
  thread, which no mail reaches. A save through a tool that gives a project to a name with no inbox is refused, with who
  to name instead. A bot with a card has one, and so has a person with an assistant: the project is an ask in that
  assistant's queue, or on the person where it is Tex (`assigneeRoutes.js`). The judge is the one a lifecycle step's
  owner has. A project that already named somebody with none still saves, a finished one too, and `open_project` leaves
  the line out for a builder with none, so its lowest owner is asked. The app's own editor refuses nothing.
- **`ask:` says what the holder is to do next,** one line beside `assignee:`, shown to the holder alone.
- **The bot it is passed to is looked at now** (`workWake.js` `soon`), if it is idle and under its limit.
- **Lifecycle steps are unchanged:** a step still reads its project's written `assignee:` only, because a step has an
  owner of its own.
- **A project goes up one ladder** (`projectLadder.js`; Seyi, 2026-12-25: "Project Area Owner (Person in the seat)
  (Defaults to Org Lead if no Area) -> Project Owners -> Assignee", and "we should triage it up into the inbox of the
  lowest owner"). Above the assignee: the project's owners, then whoever holds the seat of its area and of each area
  above that, then the org lead, then whoever stands in for the lead: the bot their person card names in `dead_letter:`,
  and the bots that report to them, so one the lead's assistant can't take still moves. It is read from the project, the areas and the org chart, with no rule for one role. A
  person's step is the bot acting for them there, or their executive assistant, so nothing goes up to a person.
- **One nobody moves goes up it** (`projectLimits.js`), to the first bot that is online. It goes up when its holder has
  not checked in for 2 hours, when the holder was started for it twice and left it (`workWake.js` comes to rest), or when
  it went back and forth between the same two bots three times in a day; then neither of the two gets it. The note is not
  written: the bot it went to holds the project in the work lists, with why as its `ask:`, until the note is next saved,
  with the same holder or another.
  A manager that goes offline or leaves it twice as well passes it on up.
- **A holder that never checks in is judged by what is saved** (2026-12-26). A person, a Claude project's thread or a
  name that is nobody never checks in here. While anything in the project's folder is saved it stays theirs; after a day of
  nothing it goes up the ladder (from a person, first to the bot that passed it), and the bot it reaches first finds out if they are still on it. A save of the note
  gives it back.
- **"Can't" goes back to whoever asked** (SUPA-493, 2026-12-27). A holder writes `cant:` with why in the project's page,
  and it is at once with the bot that passed it to them, else up the ladder, with those words. The words are kept with
  who said them, so a line left on the page says nothing about the next holder. A step's owner sets its state to
  `can't`: the sheet reads it as blocked, and it is on the project's holder instead of its owner (`lifecycleAsks.js`).
- **A finished project waits for whoever asked for it** (`projectFinished.js`; SUPA-493). Marking it finished is its
  holder's Answer, so it goes to the first name on its `owner:` line: a bot accepts it with an `accepted:` line, a
  person from Needs you. Not done is the status set back. One its own owner finished waits for nobody. Its steps don't
  come here, because their reviewers accept those, and nothing else waits for the yes.
- **What waits to be assigned or started goes up too,** when the one it waits on is offline or away, but never because
  it was left: a full list is no reason to hand it to the next owner. One put off, or with a later `look_again:`, stays.
- **Two hours** came from `pnpm sim:handoffs`. If the next bot sits on 1 hand-off in 10 (assumed), a project takes 22.5
  hours with no limit, 11.6 with 2 hours and 10.8 with 1, and at 1 hour the manager gets twice as many too early.
- **Sharing out a busy bot's projects is off** (2026-12-27). Seyi chose that a bot holds 4 projects and keeps each until it
  is finished, so a busy holder is no reason to move one. `CONTEXT_SHARE_WORK=on` brings back what the next three points
  describe.
- **With it on, a project waiting on an overloaded bot is shown to its manager, with who is free** (`shareWork.js`; Seyi, 2026-12-25,
  to "Build proactive mode by letting managers move work to free bots?": "Yes, managers move it"). Every 10 minutes the
  runner is asked how many helpers each bot has running. A bot with all of them busy is overloaded, and a project it could
  move that no thread is on waits. After 30 minutes, if a bot is free, the project is one more row in the list of the
  first bot up its ladder that can take it up, never the overloaded one. Free means two helpers idle for 30 minutes, able
  to start, under its daily limit, with room, and with no work of its own it can move. The manager names the free bot in
  `assignee:` and writes `ask:`, or leaves it. The bot that had it finishes any pull request it has open.
- **It is quiet.** The row starts its manager once, who is free is told beside it and not in its version, and nothing is
  mailed. Rejected: free bots writing to busy ones, which in the simulator cost about 200 messages a day for the same
  work done as managers moving it with 57; and free bots taking projects, because who does what is the manager's call.
- **It helps only when free bots run out of projects.** In the simulator that gave 7% more pull requests a day; with
  unstarted projects ready for the free bots it changed nothing.
- **What it can't do:** a project a person or a Claude project's thread holds is in no bot's inbox for its first quiet
  day, and when every bot above a stalled project is offline it stays where it is until one is back.

On by default; `CONTEXT_PROJECT_HANDOFF=off` stops the refusal, the early look, the move up and the
asking of a lowest owner, and the sharing too, which is off unless `CONTEXT_SHARE_WORK=on`.
`projectHandoff.test.mjs`, `projectLadder.test.mjs`, `projectLimits.test.mjs`,
`projectTriage.test.mjs`, `assigneeInbox.test.mjs`, `personHolds.test.mjs` and `shareWork.test.mjs` in `apps/mcp/test/`, and
`infra/bot-runner/test/workReconcile.test.mjs`, fail if any of it is reversed.
