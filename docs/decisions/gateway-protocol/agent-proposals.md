# Agent proposals on projects: removed (2026-12-08)

Dev, 2026-12-08, of the Projects page's "Urkel proposes rank 3 · Approve · Decline" rows: "remove the proposal thing,
its stupid, we should probably just have priorities, P0-P4".

From 2026-12-05 (Steve Jobs's sign-off) to 2026-12-08, an agent's change to a project's rank, owner, status or area
was held by the gateway as a field proposal that a person approved or declined on the project's row. That is gone, all
of it:

- **The gate is gone.** A save through the write tools lands as asked, whoever makes it; `apps/mcp/src/proposals/`,
  the app's door `POST /files/proposals`, the `agent_proposals` tool, `fetch "proposals:"`, `write` action `withdraw`
  and ChatGPT's `withdraw_proposal` were removed, and the contract's capability list lost `write.withdraw` and the
  can't that only a person approves.
- **The app's half is gone**: the row's proposal line, Approve and Decline, and the proposals in Download as folders.
- **What replaced the reason for it.** The hold existed so a bot could not quietly reorder a person's numeric ranks.
  Projects now carry a priority, `p0` to `p4` (see [the Projects List](../app-and-console/projects-list.md)), which a
  person or an agent sets directly, and the note's own history says who changed it.
- **Records already kept** under `.context/proposals/fields/` are left where they are, as the whole-note queue's were
  ([No proposals](./no-proposals.md)): nothing reads them. They were an agent's pending edits, never the person's notes,
  so Download as folders no longer asks for them.

What reversing this would cost: a screen to review a queue again, which the owner called the wrong shape. The tests that
fail if a hold comes back: "an agent's change to a project's priority lands at once" in
`apps/mcp/test/noteWriteRoute.test.mjs`, and "no proposal lines" in `apps/mobile/__tests__/apps/projects/projectsRankedList.test.ts`.
