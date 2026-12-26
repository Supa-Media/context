# A project is always in one bot's inbox (2026-12-25)

SUPA-473. Seyi, 2026-12-25: "every single project should have an assignee on the hook for moving it forward", and "Is
there a way we can have it so that a project must Always stay in someones inbox". Projects stood still in three ways: no
`assignee:` line, so everyone saw a project to review and nobody one to do; a block recorded on another bot, which took
the project off its holder's list for up to a day and put it on nobody else's; and a pass that the next bot only met at
its next hourly look.

- **An active project always has a holder** (`apps/mcp/src/workspaceStore/ownedProjects.js` `actingHolder`). With no
  `assignee:` line it is held by the first bot its `builder:` names, else the first its `owner:` names. One that is in the
  backlog, parked, to do or without a status is held by nobody: nobody has started it. `open_project` writes the line.
- **Waiting on another bot is a handoff, not a block** (`projectHandoff.js` `refusedFor`). The holder's block is refused,
  with the bot to pass it to, found by its name or the position it holds. The runner keeps the claim and shows those
  words. A wait on a person, a date or a check is still a block, because no bot could go on.
- **`ask:` says what the holder is to do next,** one line beside `assignee:`, shown to the holder alone.
- **The bot it is passed to is looked at now** (`workWake.js` `soon`), if it is idle and under its limit.
- **Lifecycle steps are unchanged:** a step still reads its project's written `assignee:` only, because a step has an
  owner of its own.
- **What it can't do:** a project held by a name that is no bot in Agent Mail (a person, a Claude project's thread) is in
  no bot's inbox.

On by default; `CONTEXT_PROJECT_HANDOFF=off` stops the refusal and the early look. `apps/mcp/test/projectHandoff.test.mjs`
and `infra/bot-runner/test/workReconcile.test.mjs` fail if any of it is reversed.
