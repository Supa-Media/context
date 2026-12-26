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
the measurement fails. `arrivalGapMs` is the interval between the first and
last configured elements becoming visible; it represents the brief's arrival
gap only if the list captures the actual layout-moving arrivals.
