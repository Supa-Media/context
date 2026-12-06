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

What a "simplification" would cost: the page drifts from the look the owner
approved, which is the complaint this answers. `__tests__/projectsRankedList.test.ts`
("every row has its health pill", "the count chips") and
`__tests__/projectsRedesign.test.ts` ("projectName") fail if it is reversed.
