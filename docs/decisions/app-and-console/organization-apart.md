# Organization supplies the chart, and Context decides by it

SUPA-541, 2027-01-01. Context can ship without Organization. Approvals
stay in Context because every app uses them.

Context routes mail, asks and approvals to positions. It keeps decision grants,
policies and the rules for acting on someone else's behalf. Organization
supplies the chart of positions and their holders.

| Folder in `apps/mcp/src` | Owner | Holds |
|---|---|---|
| `seats/` | Context | A position's id and names, position numbers, the tree over them, assistants' powers, a person's one assistant, and `positionsHere.js`, which asks for the chart |
| `approvals/` | Context | Votes, routes, the decision grants and who may publish them, and where policies live |
| `organization/` | Organization | The position notes as a chart and the simulator |

- **Only one app may supply the chart.** The gateway registers
  `organization/parts.js` in `apps/bindings/parts.js`. It refuses a second provider.
- **An unreadable chart blocks decisions.** A failed read throws or returns
  `issues`. Only a build with no chart provider gets `absent` from
  `positionsHere.js`.
- **Without Organization nobody gains a power.** Nothing is published, opened,
  voted on or sent on, the owner's own call included, so the grants and open
  decisions wait for its return. What was decided can still be read. A card's
  `delegate:` line gives a bot its person's mail and never their owner steps.
- **Organization's simulator** replays the rules that Context uses for approvals.

Outside `organization/`, only `apps/bindings/` imports the gateway's Organization
code. The rules for writing and searching position records live in
`seats/positionMemory.js`. See [position memory](../identity-and-access/position-memory.md).

The console reads the gateway's answers in `features/approvals/chart/`.
An unreadable chart makes `readSeatData` throw and `positionsFrom` return
`null`. Organization uses these readers through its `approvals` contract.

Held by `apps/mcp/test/organizationApart.test.mjs`,
`authorityNoOrganization.test.mjs`, `assistantAdmin.test.mjs`,
`chartApartDelegate.test.mjs`, `chartApartMail.test.mjs`,
`chartApartOneApp.test.mjs`, `chartApartOwed.test.mjs`,
`chartApartReads.test.mjs`, `chartApartRuns.test.mjs` and
`chartApartUnreadable.test.mjs`.

Reversing it makes approvals, which every app needs, fail to build without the
org chart.
