# An agent's change to a project's rank, owner, status or area waits for a person

Signed off by Steve Jobs on 2026-12-05 (`projects/projects-page-redesign/agent-proposals.md` in @supa), built in two
halves in one pull request: the gateway's (Workhorse) and the app's (Urkel). Behind the staff flag
`projects.agent-proposals`. This narrows, and does not undo, [No proposals](./no-proposals.md): there is still no
queue for a whole note, and no `propose_note`, `list_proposals`, `read_proposal` or `review_proposal` tool.

## What it does

- **The gateway decides, never the model.** A save through the write tools (`tools/notes/write.js`, which every
  agent's write reaches: AI clients, Tex, the app's own assistant, a routine) holds a change to `priority`, `owner`,
  `status` or `area` on an existing note under the projects folder when the acting person has the flag on. The held
  fields are put back to the note's values before anything is stored; the rest of the save lands as asked. A save that
  changed nothing else stores nothing. Code: `apps/mcp/src/proposals/gate.js`.
- **A person's own save lands at once.** The app saves through `/files/write` and the control plane, which never pass
  the gate. Any other field, any other folder, and a new note land as before.
- **The door's answer** says "proposed, waiting for a person" with an id per field, that an agent cannot approve, and
  carries the note's app link for the agent to hand on. The agent reads its own with `fetch "proposals:"` and takes one
  back with `write` action `withdraw` (the `agent_proposals` tool). It sees only its own grant's proposals.
- **Only a person answers.** `POST /files/proposals` (`http/proposals.js`) answers the console's own client only, with write
  scope and sight of the note, so a share link never reaches it. Approve marks the proposal answered and the app writes
  the field through its ordinary path, with its `ranked-by` stamps and Undo; Decline keeps an optional reason and
  tells the agent by mail on the note when its write was shown as a bot. The contract's capability list says approving
  is a step only a person takes, and that the agent hands over the note's link (`@supa-media/tex-contract` 0.16.34).
- **Two proposals for one field merge**, the newest winning and keeping the id. **Fourteen days unanswered** declines
  one with the reason "No answer"; a settled one is kept fourteen more days for its agent to read, then dropped.

## Where it is kept

One JSON record per field under `.context/proposals/fields/`, beside `.context/approvals/`: in the workspace's own
bucket, never in the note's body, so the note stays plain Markdown and every copy of the workspace's keys (the backup
and Download as folders) carries the pending edits. A record holds the path, field, the proposed and former values,
the proposer's ids and shown name, and its state; never note text. The plan said "in the workspace's own object": only
note bodies and collaboration history live in the object today (`workspaceStore/api.js` `isWorkspaceObjectKey`), and
other `.context/` records live in the workspace's bucket, so these do too. Tenancy holds either way: both are the
workspace's own.

## What reversing it costs, and the tests that fail

Holding nothing lets a bot reorder a person's priorities with only an Undo after the fact (context#306's marker).
Letting an agent approve makes the hold decoration. The five tests the plan named are in
`apps/mcp/test/agentProposals.test.mjs` ("an agent's write to priority under projects/ is held", "an agent cannot
approve or approve its own proposal", "a person's write lands at once", "another workspace cannot read a proposal",
"export includes pending proposals"), and end to end through the gateway in `apps/mcp/test/noteWriteRoute.test.mjs`
("a person's write lands at once while an agent's change to a project's priority is held"), which also fails if the
flag stops reaching the actor.

## Known limits

- An encrypted note's front matter is not compared, so nothing on it is held.
- An expired proposal is declined when the list is next read; its "No answer" is not mailed.
