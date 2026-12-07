# App and console — the Projects List is drawn as the approved mock

## The Projects List is the approved mock's table (2026-12-06)

Dev2, 2026-12-06, of the live Projects page beside the mock they approved:
"the project page looks nothing like the mock, I was promised, fix this".

The ranked List of a projects folder (`folderPage/projects/RankedList.tsx`) is
drawn as that mock:

- **Count chips** over the list: active, in progress, to do, need attention,
  not ranked. Each one filters the list; the chosen one is filled.
- **One compact row per project**, 36 high with a hairline under it: its rank
  ("#3", a dash with none), its status mark, its **short name**, then the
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

- **Phone rows are one line**, the mock's rank, name, face, bar and percent:
  the status ring gives its slot to a health dot, drawn only for a row that
  needs a look (Steve Jobs's review of the mock, 2026-12-05), so a name of
  about 22 characters fits at 390. A finished project carries no health.
- **Group heads** are the mock's small capitals ("RANKED · 7"); count chips
  and health are the shared `Pill` (`selected` for the picked chip, `flat` for
  a row's tag).
- **The panel** reads in the mock's order: Rank, Owner, Status, Done, Updated,
  the latest update, "Pull requests · live state" with each title and state,
  "Mail and chat" (a `threads:` line) and "Notes in this folder". Moving the
  rank, Area, Estimate, Tags, Due and subtasks wait under More. On a phone the
  panel is the whole page with one way back.
- **The desktop panel is a column of the page** beside the ranked List: no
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
  from 520 (beside an open panel) a row is rank, ring, name, a health dot only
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
  Approve under them. `__tests__/projectsBoardBesidePanel.test.ts` fails if
  either is reversed.

What a "simplification" would cost: the page drifts from the look the owner
approved, which is the complaint this answers. `__tests__/projectsRankedList.test.ts`
("every row has its health pill", "the count chips") and
`__tests__/projectsRedesign.test.ts` ("projectName") fail if it is reversed.
