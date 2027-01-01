# Phone screens

Both open steps passed on the first try. Nothing is parked.

## Opening a note

The WebView applies the note’s colours before the editor starts. Typing keeps the same opening script and page source, so the editor keeps its cursor. The bridge still updates colours when the theme changes.

## Connected apps

Settings leaves the count blank until every member workspace has supplied a grant list. A failed request keeps the count blank. Once all lists arrive, the row shows the grouped app count or “None” for an empty result.

## Checks and limits

- 442 editor tests and 171 settings and console tests passed. The final mobile typecheck passed without errors.
- Both reviewers found no reproducible faults. Independent checks covered delayed page creation, escaping and mixed workspace results.
- The WebView tests used a simulated page. First paint still needs a visual check on a phone.

The runner lists three later tasks that are still closed. They cover the offline Mail list, the Tex panel during loading and requests before first paint.
