# App and console — the Projects List is drawn as the approved mock

## The Projects List is the approved mock's table (2026-12-06)

Dev2, 2026-12-06, of the live Projects page beside the mock they approved:
"the project page looks nothing like the mock, I was promised, fix this".

The List of a projects folder (`packages/projects/screens/old/RankedList.tsx`) is
drawn as that mock:

- **Count chips** over the list: active, in progress, to do, need attention,
  no priority. Each one filters the list; the chosen one is filled.
- **One compact row per project**, 36 high with a hairline under it: its
  priority ("P1", a dash with none; see below), its status mark, its **short name**, then the
  columns Health, Owner, Done (a bar and its percent), Updated ("today",
  "3d") and Links (the pull requests its `prs:` line names).
- **The short name** is the project's `name:` line, else its folder's name in
  words ("tex-context-usage" is "Tex context usage"). This replaces "the List
  shows the note heading" (Steve Jobs, 2026-12-05): headings ran to a line
  each. The panel's title is the short name too, its words below.
- **Health is on every row, On track included**: Stalled (status), At risk (a
  `risk:` line), "No update Nd" after 3 days without a change, else On track.
  This replaces the 14-day "Quiet" word and the rule that an on-track project
  shows no pill.
- **The panel** beside it is the mock's narrow column (380): the health pill
  under the title, "Done" for the percent, an "Updated" row with the date, the
  latest update (`update:`, else `next:`) and the pull requests named.

## Closing the Mock Verifier's gaps (2026-12-07)

The Mock Verifier scored the live page 54 of 100 against the approved mock
(85 ships), so the page follows the mock where it had drifted:

- **Phone rows are one line**, the mock's priority, name, face, bar and percent:
  the status ring gives its slot to a health dot, drawn only for a row that
  needs a look (Steve Jobs's review of the mock, 2026-12-05), so a name of
  about 22 characters fits at 390. A finished project carries no health.
- **Group heads** are the mock's small capitals ("RANKED · 7"); count chips
  and health are the shared `Pill` (`selected` for the picked chip, `flat` for
  a row's tag).
- **The panel** reads in the mock's order: Priority, Owner, Status, Done, Updated,
  the latest update, "Pull requests · live state" with each title and state,
  "Mail and chat" (a `threads:` line) and "Notes in this folder". Area, Estimate, Tags, Due and subtasks wait under More. On a phone the
  panel is the whole page with one way back.
- **The desktop panel is a column of the page** beside the List: no
  card, one hairline rule at its left (`PanelBeside` `flush`). Lying over the
  list on a narrow window it is still a card, lifted off the list.
- **PR state is on for everyone** (Steve Jobs, 2026-12-07, after a clean
  two-hour staff read): the `projects.pr-state` flag is gone. Each pull
  request shows GitHub's state, or where GitHub will not answer (most project
  repositories are private) the mark its `prs:` line writes; one with neither
  shows no state at all rather than a guess.
- **The List draws by its own width, not the page's** (Dev2, 2026-12-07: with
  the panel open in a laptop window the names were squeezed to nothing and
  "12 PRs" ran past the panel's rule). From 760 (the page column at 1440 is about 800) it is the mock's full table;
  from 520 (beside an open panel) a row is priority, ring, name, a health dot only
  when it needs a look, the owner's face, a short bar, Updated and Links, with
  the chips on one sideways line and Filter and Group on the caption line;
  under 520 it is the phone's row, the chips wrapping as the mock draws them.
- **Pull requests open on GitHub** (Dev2, 2026-12-07). In the panel each line
  is a link; on the List "1 PR" opens it and "N PRs" asks which in a menu. The
  team's short form ("context#371", "tex#547") is read in the repository the
  Projects folder's own `repos:` line names (`repos: Supa-Media/context,
  Supa-Media/tex`); a name no line knows gets no link rather than a guessed
  one. "N PRs" counts pull requests as the panel reads them, never the digits
  of a time or run id. A run id, clock time or commit written beside a pull
  request is never its title, and words written once for several ("#593/#598
  (addressee facts)") give way to each one's GitHub title where it answers.
- **More is a quiet button**, as Filter is, not an underlined link; the panel's
  scroll ends with room for the corner `+`, so its last line clears it.
- **The Board and Lanes beside the panel** (Steve Jobs, 2026-12-07, UI audit
  A-H21 and A-P18). The panel is the List's flush page column, not a card.
  With more columns than room, every column takes one width so the room ends
  at a column's edge and the rest scroll in sideways (`cutColumnWidth`),
  never a column cut mid-card. **The lifecycle's waiting box** (A-P19) draws
  the phone's layout at every width: the words and Open brief on one line,
  Approve under them. `apps/projects/projectsBoardBesidePanel.test.ts` fails if
  either is reversed.

## Priorities P0 to P4 replace the rank (2026-12-08)

Dev, 2026-12-08: "remove the proposal thing, its stupid, we should probably just have priorities, P0-P4". A project's
`priority:` is one of `p0` to `p4`, shown as P0 to P4 everywhere (a task's priority too, which was Urgent to Low on four
steps); a bare number is no priority. It replaces the numeric rank (`priority: 3`, 1 = top, renumbered 1..N on every
move) and everything that kept it: Up, Down, Remove rank and Rank it last, the `ranked-by`, `ranked-at` and
`ranked-from` stamps, "Set by", and the "Lint Bot changed rank · Undo" line. Agent proposals went the same day
([agent proposals](../gateway-protocol/agent-proposals.md)).

- **Group: Priority** is the default: P0 to P4, then No priority, then Finished (every done project, whatever its
  priority), each group most recently updated first. With nothing filtered, an empty priority still draws its head,
  `P3 · 0`, as the place to drop on, with no dashed box under it.
- **A row leads with its priority**, "P0" in ink and semibold, P1 to P4 muted, a dash for none, in a 28-wide slot.
- **Dropped anywhere in a priority's group**, on its head or any row, a project takes that priority; on No priority it
  loses it; on Finished it is refused. There is no order inside a group to keep, so a drop among a group's own rows
  (on the List, the Board or Lanes) changes nothing.
- **The panel's Priority row** is five pills, P0 to P4, the current one filled; a press writes it, pressing the filled
  one clears it. Board and Lanes cards carry a flat "P1" pill; a project with none has no priority line.
- **Ranks already written were mapped once, in the notes**, never in code: ranks 1 and 2 became P0, 3 and 4 P1, 5 and
  6 P2, 7 and 8 P3, 9 and after P4.

What a "simplification" would cost: the page drifts from the look the owner
approved, which is the complaint this answers. `apps/projects/projectsRankedList.test.ts`
("every row has its health pill", "the count chips") and
`apps/projects/projectsRedesign.test.ts` ("projectName", "a rank number, p5, blank and words are no priority") fail if it
is reversed.

## Finished projects stay on the List; only the oldest past 30 are archived (Seyi, 2026-12-09)

Seyi, 2026-12-09 8:22 AM ET: "make sure that when things are marked as done, they are not archived, or they are only
archived when the list gets to like over 30 items or something, I like seeing the list of things that did get done".

- **A finished project stays in the Projects folder**, under Finished on the List. Moving a project to the archive is
  still what takes it off the List (`projectIds.ts`), so nothing should move it there on finishing.
- **Only once more than 30 finished projects are in the folder** do the oldest finished ones move to the archive.
- **Agents learn this from orient's folder lines** (`apps/mcp/src/orient/systemFolders.js`). They had said "a finished
  project moves to Archive", and on the night of 2026-12-08 a bot following that line archived twelve projects that
  had just finished, so they vanished from the List. The line now states this rule.

What a "simplification" would cost: the old line comes back and finished work disappears from the page the moment it
is done. `apps/mcp/test/orientSystemFolders.test.mjs` ("finished projects stay in Projects") fails if it is reversed.

## The List names the assignee, not when a project changed (Dev2, 2026-12-26)

Dev2, on the List's five columns: "would love if the view showed an asignee column to replace the last updated column".

- **Assignee takes Updated's place** in the wide table, between Owner and Links: the face and name in the project's
  `assignee:` line, drawn as Owner is, and the column sorts. Nobody assigned leaves the cell empty.
- **Beside a panel** a row shows the owner's face and then the assignee's, in place of "3d". A phone's row is unchanged.
- **How long a project has sat still is not lost**: Health still says "No update 3d", and the panel keeps its Updated row
  with the date.

This replaces every line above that lists Updated among the List's columns. `projectsRankedList.test.ts` ("Assignee names
who has it, not when it changed") fails if it is reversed.

## The Projects page looks at one lead or one area (Seyi, 2026-12-26)

Seyi, of the ranked List: "still looks like this and is overwhelming", and then "I want to be able to laser focus into
just 1 lead or 1 area", by a "default view by org lead that allows you to go deeper into the nesting", with "positions
not names". Two drawings that kept every project on one page, in sections and as an outline, were turned down for this.

- **Where the workspace has an org chart, the Projects folder's views are Leads, Areas and Board.** Leads and Areas take
  the place of List and Lanes there; the Board is as it was. With no chart to read (a personal workspace, a visitor, the
  demo, a folder of projects inside Projects) the views stay List, Board and Lanes. This replaces the List's Lead menu
  of the same day.
- **The first page is a list of positions** (or areas), each with how many P0s and P1s and how many projects. Pressing
  one makes the page only theirs: P0, P1 and Later, then nothing else. Positions under them are words over the list, and
  each opens as a page of its own; "Other" is what none of them has. The title switches to the others beside it.
- **The page opens where it was last left**, per viewer. A lead who has left the chart, or has nothing left, gives way to
  the page around it.
- **A project's lead is the holder of its area** (`projects/projectLeads.ts`): the highest folder on its `area:` path
  that a position holds, then up the chart to the last position before a person. The nearest holder was tried and put one
  corner of the product area under a bot on another team. With no area anybody holds it is its owner's lead's, then its
  assignee's, else "No lead": that is how a missing or misspelt `area:` is noticed.
- **A folder that only groups areas (`area: false`) is no step of its own**, and an area is called what its note's
  heading says.
- **Parked and finished projects are counted apart**, as links at the foot that show them there, so finished work is
  still a press away (Seyi, 2026-12-09). Parked means the status says so, or the lifecycle's open step does.
- **A row says a status only when it is out of the ordinary**: verifying, or blocked.
- **The page waits for the chart up to 2.5 seconds**, then draws the ranked List; a chart that comes later takes over. A
  chart read is used for five minutes and never past a sign-out: it is forgotten with the page cache, so the next
  account on a device never sees it.

`projectFocus.test.ts` and `leadChart.test.ts` fail if any of these is reversed.
