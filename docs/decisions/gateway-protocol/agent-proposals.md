# An agent's change to a project's rank, owner, status or area waits for a person

Signed off by Steve Jobs on 2026-12-05 (`projects/projects-page-redesign/agent-proposals.md` in @supa), built in two
halves in one pull request: the gateway's (Workhorse) and the app's (Urkel). Launched to everyone on 2026-12-07 (Dev2:
"all context changes should ship with the flag default on for everyone ... only Tex changes need a more careful
release"): the staff flag `projects.agent-proposals` is gone, and every agent's change is held except a Tex turn's
(`TEX_CLIENTS`), which lands as before until a Tex release of its own. This narrows, and does not undo, [No proposals](./no-proposals.md): there is still no
queue for a whole note, and no `propose_note`, `list_proposals`, `read_proposal` or `review_proposal` tool.

## What it does

- **The gateway decides, never the model.** A save through the write tools (`tools/notes/write.js`, which every
  agent's write reaches: AI clients, Tex, the app's own assistant, a routine) holds a change to `priority`, `owner`,
  `status` or `area` on an existing project's own note (a single-file project directly in the projects folder, or a
  project folder's front note: `about.md`, `overview.md`, `index.md`, `README.md`) when the actor is an agent with a
  client that is not a Tex turn's. A task or any other note deeper in a project is not the project, so its status lands. The projects folder is
  `projects/` and `1-projects/` always, plus the folder doing the projects job; if that job cannot be read, both
  defaults are still held. The held
  fields are put back to the note's values before anything is stored; the rest of the save lands as asked. A save that
  changed nothing else stores nothing. Code: `apps/mcp/src/proposals/gate.js`.
- **Who is held is the actor's client**, carried on the actor from the session (`texContract/identity.cjs`): every
  AI client, routine on a computer and the app's own assistant; never a Tex turn (`context_texts`, group texts,
  routines, housekeeping, dreams, heartbeat) and never the gateway's own jobs, which have no client. Before the launch
  it was the acting person's flag.
- **`set_area` attach and detach say so** when the front note's `area` change is held: the project is "not attached
  yet", with the proposal's lines, never "now serves".
- **A person's own save lands at once.** The app saves through `/files/write` and the control plane, which never pass
  the gate. Any other field, any other folder, and a new note land as before.
- **The door's answer** says "proposed, waiting for a person" with an id per field, that an agent cannot approve, and
  carries the note's app link for the agent to hand on. The agent reads its own with `fetch "proposals:"` and takes one
  back with `write` action `withdraw` (the `agent_proposals` tool). It sees only its own grant's proposals.
- **Only a person answers.** `POST /files/proposals` (`http/proposals.js`) answers the console's own client only, with write
  scope, an owner's or editor's role (checked again on the grant's own scopes) and sight of the note, so a share link never reaches it. Approve marks the proposal answered and the app writes
  the field through its ordinary path, with its `ranked-by` stamps and Undo; Decline keeps an optional reason and
  tells the agent by mail on the note when its write was shown as a bot. The contract's capability list says approving
  is a step only a person takes, and that the agent hands over the note's link (`@supa-media/tex-contract` 0.16.35).
- **Two proposals for one field from one agent merge**, the newest winning and keeping the id. Another agent's newer
  proposal for the same field declines the first with the reason "Replaced by another agent's proposal" and gets an
  id of its own, so an agent never holds an id another was given. **Fourteen days unanswered** declines
  one with the reason "No answer"; a settled one is kept fourteen more days for its agent to read, then dropped.

## Where it is kept

One JSON record per field under `.context/proposals/fields/`, beside `.context/approvals/`: in the workspace's own
bucket, never in the note's body, so the note stays plain Markdown and the backup carries the pending edits. Download as
folders lists notes, never `.context/` plumbing, so a whole-workspace download asks the app's door for them
(`POST /files/proposals` with `{ export: true }`: every record the person can see, waiting or answered) and writes
them to `.context/proposals/fields.json` (`apps/mobile/features/console/files/proposalsDownload.ts`); when they cannot
be read the download says it is short. A record holds the path, field, the proposed and former values,
the proposer's ids and shown name, and its state; never note text. The plan said "in the workspace's own object": only
note bodies and collaboration history live in the object today (`workspaceStore/api.js` `isWorkspaceObjectKey`), and
other `.context/` records live in the workspace's bucket, so these do too. Tenancy holds either way: both are the
workspace's own.

## What reversing it costs, and the tests that fail

Holding nothing lets a bot reorder a person's priorities with only an Undo after the fact (context#306's marker).
Letting an agent approve makes the hold decoration. The five tests the plan named are in
`apps/mcp/test/agentProposals.test.mjs` ("an agent's write to priority under projects/ is held", "an agent cannot
approve or approve its own proposal", "a person's write lands at once", "another workspace cannot read a proposal",
"export includes pending proposals", with the archive's half in
`apps/mobile/__tests__/proposalsDownload.test.ts`), and end to end through the gateway in `apps/mcp/test/noteWriteRoute.test.mjs`
("a person's write lands at once while an agent's change to a project's priority is held"), which also fails if the
flag stops reaching the actor.

## Known limits

- An encrypted note's front matter is not compared, so nothing on it is held.
- A `member` holding an edit grant on one project note cannot answer its proposals yet: the door asks for an
  owner's or editor's role, as `/files/write` does. Stricter than the plan, never wider.
- The gate runs on a save to an existing project note only: a new project note, a move into the projects folder, and
  a note moved away and written fresh at its old path land at once. One follow-up.
- The isolation test shows each door finds nothing of another workspace's, but no local edit makes it fail (the
  store is the boundary), so it is not sabotage-checked.
- An expired proposal is declined when the list is next read; its "No answer" is not mailed.
