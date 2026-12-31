# A position's working knowledge stays with the position

*Decided by Dev2, 2026-12-16*, as SUPA-235 (position memory) of the Organization
and Authority project. Proposed and self-reviewed by the project's owner,
approved by Dev2. Builds on [A former position holder keeps nothing the position
gave](./former-position-holders.md) and [assistant powers](./assistant-powers.md).

**The rule.** What a position has learned lives in its own folder, beside its
charter, so the next holder picks it up and a bot with two jobs keeps them
apart:

```text
organization/positions/<slug>/
  about.md      the position's note        as any note (role and access)
  MEMORY.md     short index                holder, its assistant, an owner
  lessons/      corrections, signed        holder, its assistant, an owner
  playbooks/    verified procedures        holder, its assistant, an owner
  handovers/    open work, next check      holder, its assistant, an owner
  ask-rules/    how a kind of ask is settled   holder, its assistant, an owner
  AGENTS.md     operating instructions     an owner only
  decisions/    links to decisions         an owner only
```

- **Who writes** is read from the org chart (the position notes) on every save, move and
  archive (`tools/notes/positionMemorySave.js`, rules in
  `organization/positionMemory.js`): the bot the chart names, through a connection
  bound as it; the person the chart names, signed in; an Executive assistant
  holding a power for that person whose `positions` include it; or a workspace
  owner. A former holder is refused on its next call.
- **Every lesson, playbook, handover and [ask rule](../ask-rules.md) is signed** in its front matter by the
  gateway, replacing anything the writer claimed: `position:` and
  `written_by:` ("vale for pos-3", or "quill for user-lee, under obligations").
- **One folder per position, named by its slug** (Dev2, 2026-12-16: "shouldnt
  positions be folders? if we are going to store institutional knowledge
  here"). The position is the folder: its `about.md` is the position note and
  its records sit beside it. A save under its `pos-N` is pointed to the slug
  folder. Records are signed with the permanent `pos-N`, so a rename moves the
  folder and changes no record. Paths in `organization/positionPaths.js`.
- **A position's record never goes in a bot's folder:** a save in `bots/` whose
  front matter names a `position:` is refused with where it belongs.
- **Search:** a search aimed at a position's folder runs only for whoever acts
  for it; any other search leaves position records out, so a two-job bot sees
  one job's lessons only when it searches as that job. The bot runner tells
  bots to search and save this way (`infra/bot-runner/src/prompts.js`).
- **No new reach.** `canSee` is unchanged: these notes keep their folder's
  visibility, and a member who may read team notes can still open one by its
  path, as the former-holder decision already records. This decides who writes
  a position's records and whose search reaches them.
- Only where `CONTEXT_ORG_CORE` covers the workspace; elsewhere, saves go as
  before. `about.md` is the position's note, saved and searched like any note,
  as the flat `organization/positions/<slug>.md` it replaces was; that flat form
  is still read until a workspace moves it, and loses to its folder when both
  exist. The chart is read from the notes, so a move changes nothing else.

- **Every door that saves** (SUPA-235, 2026-12-22): `write` and its `rows`,
  the app's whole-note save (`/files/write`) and the live editor
  (`/collaboration`, which the typing room's elected writer saves through) all
  ask `positionMemoryEdit`. A refusal reaches the app as 403
  `POSITION_READ_ONLY`, which the app says and never hands to the control
  plane's save. A live update is judged against the note as it stands and
  signed after it lands, one replacement on that exact version, as dates are
  stamped; the editor gets it from presence. A sheet (`.csv`) in a position's
  folder is checked like any record and never signed, since it has no front
  matter to carry it.

**What reversing it costs.** Lessons go back to each bot's own `MEMORY.md`, and
a replacement bot starts without the last correction (the SUPA-225 repeat).
`apps/mcp/test/positionMemoryAcceptance.test.mjs` (the `supa235-handover`
fixture on the real store), `apps/mcp/test/positionMemorySave.test.mjs` and `apps/mcp/test/positionMemoryLive.test.mjs` fail.
