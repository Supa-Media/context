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

## A workspace turns Organization off

*Seyi, 2027-01-02: "off should never remove the underlying files, but it should
remove the UI and stop the functionality of the app."* That is the rule for
every app's switch.

- **It is on until somebody turns it off**, on Settings > Apps, and on where the
  switches can't be read, so a storage error never changes who decides.
- **Off is the build without Organization, for one workspace.** The gateway asks
  the switch each time it asks for the chart (`seats/positionsHere.js`), and the
  workspace's object each time it reads it (`seatsFromNotes`). Nobody gains a
  power, the grants and open decisions wait, mail to a position is refused, and a
  position's routines stop (`apps/bindings/routines.js`).
- **Nothing is deleted or rewritten.** Position notes, asks a position owes, who
  has held it since when, and the grants stay as they are. On again, they are
  read as they were, and a routine that fell due meanwhile is not sent late.
- **An answer still counts while it is off.** A reply or a close clears the ask it
  answers, or finished work would come back (`orgChartKept`). An ask an
  assistant handles is not handed back as late, and nothing new is opened.
- **No protection goes with it.** A mail-reach policy an owner enforces still
  refuses, and a question for a lead is refused instead of going to a stand-in:
  positions are unknown while it is off, never none (`decisionLedger.js`).
- **The bar that picks who answers for you stays** on the Bots page. That line is
  Context's and keeps working, so it has to stay changeable.
- **The pages go**: the rail button, the phone's and the settings page, and the
  organization folder is ordinary files (`plugins/organizationOn.ts`). An area
  still names its owner on the Areas page.
- **The question says how many routines stop first**, as for Areas.

Held by `apps/mcp/test/organizationApart.test.mjs`, `organizationSwitch.test.mjs`,
`apps/organization/organizationOff.test.ts`,
`authorityNoOrganization.test.mjs`, `assistantAdmin.test.mjs`,
`chartApartDelegate.test.mjs`, `chartApartMail.test.mjs`,
`chartApartOneApp.test.mjs`, `chartApartOwed.test.mjs`,
`chartApartReads.test.mjs`, `chartApartRuns.test.mjs` and
`chartApartUnreadable.test.mjs`.

Reversing it makes approvals, which every app needs, fail to build without the
org chart.
