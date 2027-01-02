# The org chart shows each position's areas and their metrics

*Decided by Dev, 2026-12-24*: make the org chart look like the Areas chart,
"show the person that is in that role, and then attach the different areas
underneath that role", with several areas and several metrics each: "It's
mainly for the metric, really".

**What it is.** One box per position, drawn with the Areas chart's own lines
and metric (`ChartLines.tsx`, `areas/ChartMetric.tsx` handed in, so the two charts
cannot drift): the role, who holds it, then each area it is responsible for
with its first metric. A second metric is behind "1 more metric", a position's
reports behind "2 reports"; both are remembered per viewer
(`foldMemory.ts`, view `org`). On a phone, where the tree is one long
column, only the top position starts open. The seat panel, the Office view and the
Areas page are unchanged.

- **An area belongs to the position its note names**, in `position:`, which the
  chart already reads
  ([org-chart-is-the-notes](../identity-and-access/org-chart-is-the-notes.md)).
  Its `owner:` line is never used to guess one. An area that names no position
  on the chart is listed after it, under "Areas with no position on this
  chart", so none goes missing.
- **The Areas folder's own metric is the workspace's objective** and is drawn in
  the top position's box when there is exactly one.
- **An area under a folder marked `area: false` is still shown.** The Areas
  chart stops at such a folder; here its position would seem responsible for
  less than it is. The marked folder itself is never drawn.
- **Every area is read, however deep.** The chart reads all the `about.md` notes
  beneath the Areas folder in one ask (`abouts` in the gateway's
  `folderNotesRoute.js`, `packages/organization/screens/page/useAreaNotes.ts`), not a folder page's read,
  which stops two levels down: with that one, 20 of 47 areas were missing with
  nothing saying so. If the read fails, the chart says the areas are not there.
- **Metrics are asked for together**, 40 names a call
  (`askEveryReading` in `areas/gatewayReadings.ts`), never one call a box. Past
  40 names used to be dropped, and a bigger workspace has more than that.
- **The Office and Chart load with the note and folder views**
  (`files/workspaceViews.ts`), not with the first screen: the chart shares the
  Areas page's code, which is over the first-load budget otherwise.

**What a reversal costs.** Guessing from `owner:` shows a person responsible
for work nobody gave them, and hiding the unheld areas hides exactly the gaps
the chart is for. `orgPage.test.ts` fails on both, and on an area
five folders down going missing; `areasGatewayReadings.test.ts` fails if names past 40 are dropped.
