# Organization, the server part

Plan for an engineer who can ask nobody. Work through `steps.json` in order. Every path is from the repo root.

**What this is.** Organization becomes an app Context can ship without. Context keeps who a position reaches: mail,
asks, approvals, grants, and who may act for whom (`apps/mcp/src/seats/`, `apps/mcp/src/approvals/`). Organization
only says which positions there are and who holds them (`apps/mcp/src/organization/`). Part 1 is on main. Part 2, the
workspace object asking an app for the chart, is written in `server2.patch` and has had no outside review. Part 3 here
is three small moves. Nobody using Context should see any change. The rule and its reasons:
`docs/decisions/app-and-console/organization-apart.md`.

**Four rules. Breaking one is a failed step, even with green tests.**

1. "No app keeps a chart" and "the chart can't be read" are two answers. Only the first may say there are no positions.
   A failed or partial read throws or refuses. Never add a `catch` that answers `[]` or `null` for a chart.
2. Taking Organization out never lets a person or a bot do more than before.
3. At most one app supplies the chart. Two are refused, never picked from.
4. Stored data stays as it is. Don't drop, rename or rewrite any `ws_*` table.

**Files**

| File | What it is |
|---|---|
| `server2.patch` | Part 2, made from main at `050158ab6`. It applied cleanly there, and the local check and 2,423 related tests passed |
| `app-removal-test.patch` | Two lines of `scripts/sdkAppRemoval.test.mjs` that part 2 makes out of date |
| `tests/` | Locked tests at their final paths. Never edit them, here or where they are copied |
| `steps.json` | The steps |

**The locked tests.** With part 2 applied, all ten `chartApart*` tests pass. Without it, eight fail because
`apps/mcp/src/apps/bindings/chart.js` doesn't exist, and two pass: mail to a position with the chart there, and the
count of disk reads. Each was checked by breaking its rule and seeing it fail. The four in `check/imports.test.mjs`
fail until `move-published-chart`, `move-position-numbers` and `tex-seat-by-name` are done. The last of the four needs all three.

**Don't do these tonight, even where they look like the next step**

- `organization/positionMemory.js` and its import in `tools/notes/positionMemorySave.js`. It decides who may read and
  write a position's records. A missing app there must refuse, and that needs its own design.
- `workspaceStore/cutOver.js`. It reads an unreadable chart as none today. Changing that is a decision for a person.
  `publishedChart.js` does the same: move it and change nothing in it.
- Anything in `approvals/`, any table, a switch to turn Organization off, and moving `orient/orgGuide.js`,
  `orient/areaOrg.js` or `workspaceStore/orgLive.js`.
- Anything in `apps/mobile`. Another thread has it.

**Traps**

- Nothing in `organization/object/` may import `workspaceStore/rows.js`, `workspaceStore/facts.js` or a file that reads
  mail. The modules would load in a circle, and the error is "Cannot access ... before initialization" in a far-off file.
- Lists in `apps/bindings/` are read when asked, never while a file loads.
- In `apps/bindings/routines.js` Areas stays last, and the positions' line has no `app`.
- `seats()` of the chart is for the object alone. People get `seatsSeen`, which hides what they may not open.
- A file over 1,000 lines fails `pnpm architecture`. Over 700 it needs review.
- The whole gateway suite refuses to start on some machines. Name files instead:
  `cd apps/mcp && node test/run.mjs unit --only test/a.test.mjs test/b.test.mjs`.

**If a step fails** and two honest tries don't fix it, undo that step's changes, write what failed and the exact error
in `overnight/organization-server/stuck.md`, and go to the next step whose `needs` are done. Never weaken a test, skip
one, or edit a locked one to get past it.
