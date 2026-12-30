# Load-speed browser measurement

This diagnostic records three fresh Chromium contexts for each project, bot,
and note fixture at phone and desktop sizes. It samples a visible fixture
marker's bounding box each animation frame. `firstContentMs` is the median
navigation-relative time that the marker first appeared; `movementGapMs` is
median time from then to its last observed movement. Each run includes its
individual samples. Movement is only a clue: inspect the actual arriving
content and confirm it caused the movement before treating it as the brief's
arrival gap. An eight-second observation window can miss a later movement.

Use a current-main preview with fictional fixtures, not customer content. Keep
the signed-in Playwright storage-state file and the configuration outside the
repository; they can contain credentials and private URLs. Set `PLAYWRIGHT_BROWSERS_PATH`
if the browser is installed outside Playwright's usual location.

```json
{
  "storageState": "/private/path/state.json",
  "pages": {
    "project": { "url": "https://preview.example/project", "selector": "#fictional-project-marker", "arrivalSelectors": ["#first-project-element", "#last-project-element"] },
    "bot": { "url": "https://preview.example/bot", "selector": "#fictional-bot-marker", "arrivalSelectors": ["#first-bot-element", "#last-bot-element"] },
    "note": { "url": "https://preview.example/note", "selector": "#fictional-note-marker", "arrivalSelectors": ["#first-note-element", "#last-note-element"] }
  }
}
```

Run `node scripts/load-speed-browser.mjs /private/path/config.json /private/path/results.json`.
The output contains geometry and timings, not fixture text. A missing marker
fails the run instead of recording an apparent success. The diagnostic does
not itself enforce the regression budget: after attribution, feed actual
arrival-gap measurements into `load-speed-compare.mjs`. Do not rename the
movement field to an arrival gap without that attribution.

Choose arrival selectors after inspecting the actual layout-moving content in the
healthy preview. Each configured selector must become visible in every run or
the measurement fails. `arrivalGapMs` is the time from first content to the last of the configured
elements becoming visible or the last layout shift of at least 0.001, matching
the baseline's arrival-gap definition. Layout shifts are observed in the page;
an element that moves after it is visible still counts.


## The pre-ship gate

`scripts/load-speed-baseline.json` holds the signed-in current-main baseline
recorded 2026-12-29T15:25-15:28Z (median first content and median arrival gap,
in ms, for project, bot and note pages on phone and desktop). The budget is
10% above each number. `node scripts/load-speed-gate.mjs <config.json>
[output.json] [--baseline baseline.json]` measures three cold runs per page and
device with real Chromium, compares them with that baseline, writes the
measurements and exits non-zero when any metric is over budget. The default is
the checked-in baseline; `--baseline` takes measurements captured in the same
environment and session on pinned current main, for a like-for-like comparison
when absolute first-content times move with host load.
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` may name a local browser build. The gate's own
test serves an unchanged fixture page and a deliberately delayed build in
Chromium: the unchanged page passes the checked-in baseline and the delayed
page fails the 10% budget.
