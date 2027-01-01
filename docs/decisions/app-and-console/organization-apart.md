# Organization supplies the chart, and Context decides by it

SUPA-541, 2027-01-01. Organization is becoming an app Context can ship without,
after Projects, Meetings and Areas ([areas-apart](./areas-apart.md)). Approvals
stay in Context, because every app uses them (Dev2's split, 2026-12-30). Until
this date approvals and Organization imported each other.

**The rule.** Context keeps who a position reaches: mail, asks and approvals
sent to one, the decision grants, the policies, and the rules on who may act for
whom. Organization says which positions there are and who holds them. Context
asks it by name.

| Folder in `apps/mcp/src` | Owner | Holds |
|---|---|---|
| `seats/` | Context | A position's id and names, position numbers, the tree over them, assistants' powers, a person's one assistant, and `positionsHere.js`, which asks for the chart |
| `approvals/` | Context | Votes, routes, the decision grants and who may publish them, and where policies live |
| `organization/` | Organization | The position notes as a chart, memory, and the simulator |

- **The chart is a part of Organization's** (`organization/parts.js`, registered
  in `apps/bindings/parts.js`). Two apps that both offer one are refused, so a
  second can never decide who approves.
- **No app is not the same as no answer.** `positionsHere.js` answers "no
  positions" for one reason: no app in this build keeps any, and it says
  `absent`. A chart that can't be read throws or carries `issues`, and both hold
  every decision back. Read as an empty chart, a slow workspace would look like
  one where nobody approves anything.
- **Without Organization nobody gains a power.** Nothing is published, opened,
  voted on or sent on, the owner's own call included, so the grants and open
  decisions wait for its return. What was decided can still be read. A card's
  `delegate:` line gives a bot its person's mail and never their owner steps.
- **The simulator stays Organization's** and replays the rules approvals decide
  by. Those four imports are the only ones left between the two folders.

The gateway reaches Organization by name or through `apps/bindings/`.
Only `tools/notes/positionMemorySave.js` still imports `organization/positionMemory.js`
directly because it decides who may read a position’s records. Organization
cannot yet be removed or turned off.

Held by `apps/mcp/test/organizationApart.test.mjs`,
`authorityNoOrganization.test.mjs`, `assistantAdmin.test.mjs`,
`chartApartDelegate.test.mjs`, `chartApartMail.test.mjs`,
`chartApartOneApp.test.mjs`, `chartApartOwed.test.mjs`,
`chartApartReads.test.mjs`, `chartApartRuns.test.mjs` and
`chartApartUnreadable.test.mjs`.

Reversing it makes approvals, which every app needs, fail to build without the
org chart.
