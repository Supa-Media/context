# Areas, Organization and Bots have folders of their own

SUPA-553, 2026-12-31. Areas is becoming an app Context can ship without, and
Organization is to follow. Their screens and the bots' shared one folder,
`folderPage/areas`, so none could be taken out. They now sit beside each other.

| Folder in `folderPage` | Holds |
|---|---|
| `areas/` | Goals, metrics, routines, an area's projects and mail, the list and the chart |
| `packages/organization/screens/` | Who holds an area, who acts for them, how to reach them, what they may decide. What it takes from the console is in `console/appHosts/organization/` |
| `packages/bots/screens/` | Bots' cards, health, runs, logins and spend, the bots page and a chat with a bot. `packages/mail/screens/` is Bots' too |

- **Bots stay in Context.** So Areas and Organization may use them, and Bots
  may need neither. Areas and Organization may not need each other. With
  Organization off, an area still names its owner.
- **The crossings that are left are listed** in
  `scripts/area-folder-crossings.json`, and `scripts/sdkAreaFolders.test.mjs`
  fails on a new one and on a line whose import is gone. Only what Areas and
  Organization take from Bots is left, and that may stay.
- **A holder's card is Context's, not an app's.** `folderPage/cards.ts` holds
  how to reach a person or a bot. It is beside the three folders, not in one,
  because all of them and Agent Mail read it. `noteLines.ts` beside it reads a
  front note's lines.
- **So is the gateway's answer on routines** (`routineState.ts`,
  `useAreaRoutineState.ts`). One answer carries each routine's runs and every
  bot's health, mail counts and scorecard, and the bots page and Agent Mail
  need it with no area on the page.
- **So are a folder's mail notes and the cards read beside the page**
  (`areaMail.ts`, `useAreaCards.ts`). A bot's mail is a `mail/` folder of its
  own, read the same way as an area's.
- **The bots page is not the Areas page.** `areas/AreasView.tsx` drew both.
  `packages/bots/screens/page/BotsFolder.tsx` draws the bots folder now, `useHolders.ts` reads the
  cards and faces both need, and `AreasPage.tsx` gives the folder page the one
  it asks for and hands Bots Organization's delegate bar.
- **An area is given its owner's part.** `areas/areaParts.ts` says what the
  Owner section, the approval rules and the seat's pop-up are given, and
  `AreasPage.tsx` hands in Organization's. Nothing in `areas/` reads
  `organization/`.
- **A page that draws two of them hands one to the other.** `botPanelOrg.tsx`
  is the pattern: Bots says what may be handed in, and Organization fills it.

- **Bots and the org chart ask for Areas, and take none for an answer.**
  `folderPage/areasHere.ts` is the Areas app as this build has it, and
  `areaChartHere.ts` what it gives the org chart (`areaChart.ts`): which
  folders are areas, their metrics' readings and the marks they are drawn
  with. Both may be null. A bot then holds no area and the chart draws
  positions alone, which `withoutAreas.test.ts` checks with `areas/` refusing
  to load.
- **The console builds with Areas deleted.** Seven hand-over files are all that
  import `areas/`: `areasHere.ts`, `areaChartHere.ts`, `areaChoicesHere.ts` (the
  areas a project can serve), `areaPreloadHere.ts` (reading the folder ahead), `areasSlotHere.ts` (whether a page
  is the Areas app's; it must stay light, `scripts/sdkAreasLoad.test.mjs`), `AreasPage.tsx` and,
  for fixtures, `e2e/areaPieces.ts`. `scripts/without-app.mjs areas` puts a
  plain version in each one's place, and the Areas folder is then its ordinary
  files. `sdkAppRemoval.test.mjs` fails when another file imports `areas/`.
  Which area a project names is Context's (`projectAreas.ts`), because a project
  says so with or without the app.
- **What an area's note says is Context's to name** (`folderPage/areaSeat.ts`),
  and so are a metric's line, its target and its drawing (`files/data/`:
  `metricLines.ts`, `targets.ts`, `verdict.ts`, `headline.ts`, `Trend.tsx`).
  The Data page and the org chart read them with no area on the page.

## The gateway's half

- **Opening a note and changing its front matter is nobody's**
  (`tools/notes/noteChange.js`). Both `manage area` and a bot's own settings
  are written that way, and Bots took it from Areas' tool.
- **`manage area` is one tool over two halves.** `tools/notes/setArea.js` only
  hands the call on: `areas/areaSettings.js` writes what an area keeps,
  `botSettings.js` a bot's card and webhook. The tool's name, order and answers
  are as they were.
- **Areas' code is in one folder, `apps/mcp/src/areas/`,** and only
  `apps/bindings/` imports it. A build without Areas swaps those files for
  empty ones and still bundles (`scripts/sdkAppRemoval.test.mjs`).
- **A tool Context keeps asks for an app's part by name** (`apps/parts.js`):
  `orient`, `manage area` and a routine's opening call Areas that way. With no
  Areas, `orient` says nobody holds an area and still names the other bots and
  a bot's place in the chart (`orient/withoutAreas.js`), and `manage area` says
  Areas is not here. The part gets what the tool was given and no more, so who
  may read is decided where it always was.
- **The clock that sends routines is Context's** (`workspaceStore/routineClock.js`).
  Positions have routines too, and one alarm serves both, so an app says only
  which notes are its routines and who is told (`apps/bindings/routines.js`,
  `areas/routineSource.js`). Its table keeps its name, `ws_area_routines`.
  `workspaceStore/routinesWatch.js` joins the clock to Bots' inbox, asks and
  use of the week (`botWork.js`).
- **Areas is handed what the org chart knows.** `orient/areaOrg.js` and
  `setArea.js` name Organization for it: who sits for an owner, a bot's place
  in the chart. With none handed in,
  an area still names its owner, runs its routines and answers.
  `areaOwners.test.mjs` fails when an Areas file imports Organization, or any
  file but a binding imports Areas, and runs each with the other gone.
- **Moving code between owners must not cost a request more.**
  `areaCosts.workerd.test.mjs` counts the rows each Areas request reads and
  writes, and `pnpm check` runs it for a change to any of them.

## The Areas package

- **`packages/areas/rules` says what an area is**, for the app and the gateway
  alike: `seat.js` which folders are areas and what each one's `about.md` says,
  `files.js` the words for its files, `gatewaySeat.js` what bots are told of
  one note. The console takes them through `folderPage/areas/seat.ts` alone and
  the gateway through `apps/mcp/src/areas/rules.js` alone.
- **The two sides read three cases differently, and that is kept.** They are a
  delegate on an area no person owns, `area: false` beside a seat's lines, and a
  folder that says nothing. The second stays because such a folder's routines
  still run, so the bot that owns it has to be told it does. A target after a
  comma, and a `metric:` and `target:` line that both name one, read alike
  since 2026-12-31.
  `packages/areas/tests/bothReadings.test.mjs` reads 41 made-up notes with both
  and holds each side's answer, so a change to one is a choice somebody makes.
- **`packages/areas/screens` draws the list, the chart, the side
  panel, the routines and the metric picker**, on
  `@context/sdk/screens`. `folderPage/areas/AreasDrawn.tsx` hands them what the
  page knows: each area's number already read and judged, whether its sub-areas
  are showing, and where a press goes. They are everybody's since
  2027-01-01 (Dev: "Both now"), and the versions they replaced are gone. On a
  phone an area's page draws no Back of its own: the console's bar has it. How a number stands is said in
  words, never by its colour, and a target nobody has agreed is marked as proposed.
- **How a metric's line is written is Context's**
  (`packages/shared/src/areaLines.cjs`), because the Data page and the org
  chart read it with no Areas app here.

## A workspace turns Areas off

*Dev2, 2026-12-31: turning Areas off stops its bots' routines, and the Apps
page says how many first.*

- **The switch is `packages/areas`' own**, on Settings > Apps. Off, no note
  changes. It is off where nobody has chosen (Dev2, 2026-12-31: "Only the 5
  that use it"): the workspaces with an owner, a goal or a running routine had
  "on" recorded for them first, and a new one starts without it.
- **The routines of its areas stop, and nothing is owed.** The clock keeps their
  rows with no next time. On again, each waits for its next time, and what fell
  due in between is never sent (`workspaceStore/routineClock.js`). A position's
  own routines are Organization's and carry on. Run now sends nothing either.
- **The question says how many before it can be answered.** The page asks
  Areas' own read, `areas.stopping` (`packages/areas/stopping.js`), which an
  agent gets from `orient { about: "health" }`, and Turn off waits for the
  number for eight seconds at most. A number that can't be had is said, and
  never keeps the app on (`plugins/routineStops.ts`).
- **Off is the build without Areas, for one workspace.** The folder is ordinary
  files, a bot holds no area and the org chart draws positions alone
  (`plugins/areasOn.ts`); `orient` says nobody holds one, and `manage area`
  refuses an area's lines and still sets up bots (`apps/parts.js`).
- **Nothing is drawn until the switch is read**, so a page never shows areas and
  takes them away. A switch that can't be read counts as on.

Held by `apps/mcp/test/areasApp.test.mjs`, `areaRoutines.test.mjs`,
`apps/areas/areasOff.test.ts` and `appsPanel.test.ts`.

Reversing it puts three owners back in one folder, and taking one out breaks
the other two.
