# The Areas page's readings are worked out by the gateway

*Architect, 2026-12-01, on Dev's report the same day that the Areas page loads
"super slow".* The app worked out every metric in the browser, so the Areas
page read every sheet a metric names, whole, on each reload: about 7 MB in a
large workspace, one synced GitHub sheet alone 2.3 MB.

## What it is

- `POST /files/metrics` (`apps/mcp/src/live/metricsRoute.js`) works out the
  metric notes the page names, at most 40, with the engine `orient` and routine
  briefs already use (`orient/areaMetrics.js` `workMetric`). The answer is
  versioned (`version: 1`), capped at 96 KB, and carries values, periods and the
  newest row's time, never a sheet.
- **Every sheet is judged by `canSee` on its own path**, with the session's
  granted names. A sheet the reader may not read is `hidden` and nothing else:
  no value, no period, no newest row, no note naming it. A metric note the
  reader may not see answers as a missing one.
- Read from the workspace's object and buckets, never the control plane: a
  workspace not in its object answers 409 `not_object` and the app works the
  metric out itself.
- Parsed sheets are kept in the isolate by workspace, path and stored etag
  (`data/sheetCache.js`), with no time limit, and asked only after the reader's
  own `canSee` passed. Logs carry counts and timing only.
- The app asks only for metrics that read sheets alone. One that counts notes
  (the Context source) or whose formula cannot be read is worked out in the
  browser from what it already holds; so is every metric once the metric
  picker opens, since the builder needs the sheets.

## One ask, each sheet once (2026-12-24)

Dev, 2026-12-24: every metric on the Areas chart showed "…". On a local copy
with 33 metrics over 9 MB of sheets, one ask made 179 calls to the workspace
object, one after another, used about 2.8 seconds of computing, and held about
117 MB of parsed sheets (in Node), where an isolate has 128 MB. The app waits 8
seconds, then reads every sheet itself.

- **Metrics that read the same sheet are worked out together**, and the sheet is
  let go after the last of them. The large synced sheets don't fit
  `data/sheetCache.js`, whose cap protects the isolate, so each ask reads them;
  it now holds them one after another instead of all at once.
- **Only the columns the metrics name are kept** (`data/narrowSheet.js`), with the
  sheet's first date column. The first fix (#1566) let sheets go one after
  another but still read each whole, and the first two asks after it went live
  started and never finished. The narrow read is held to `parseSheet` cell for
  cell by `narrowSheet.test.mjs`.
- **An ask is finished even after the app gives up on it**, so its log line says
  how long it took; one that logs only its start died. Two more did, after the
  narrow read went live, so each step is logged as well
  (`metric_readings_step`: a name, counts and milliseconds), and the Metric read
  timings workflow prints how far each ask got and how Cloudflare says the
  request ended. Until that names the cause, memory is a guess.
- **A date column is read once per ask** (`dates` in `data/formula/evaluate.js`),
  not for every window of every metric.
- The sources' about notes are read in one call, and a metric's own kept sheet
  is looked for only when it is a "right now" metric.

The same ask is 39 calls and about half a second, with the same answers byte
for byte. The checks: "metrics that share a sheet read it, and its source's about
note, once between them" and "a sheet's dates are read once for every window".

## Sheets are read side by side (2026-12-24)

Torvalds, 2026-12-24: after the change above, 40 metrics of a large workspace
still took 39 and 21 seconds in production. Measured there the same day, metric
by metric, the time did not follow the size of the sheets: a 226-character sheet
took 1.5 to 2.7 seconds, one of 3.3 million characters 0.3 to 2.5. Each sheet
was four trips to the workspace object (find the note, ask its version, find it
again, read it), the sheets went one after another, and a trip is slow while the
object is busy.

- **Every sheet is found in one call, then read side by side**
  (`apps/mcp/src/live/metricSheets.js`): at most 10 calls and 6 MB of sheet text
  on the way at once. On a test object that takes 0.3 seconds a call, 40 metrics
  over 20 sheets went from 25.4 seconds to 2.6, with the same answers.
- **An ask that names more than 32 MB of sheets** still works its metrics out one
  after another, so the isolate's 128 MB holds.
- **Access is judged as before**: only paths the reader's `canSee` passed are
  looked for, and `sheetAt` judges each again before it asks any cache.
- The flag `areas.metrics-read-together` is on for everyone; off, sheets are read
  one after another. It goes by 2026-12-31.

The checks: "forty metrics read their sheets side by side" and "a sheet the
reader may not read is never asked for" in `metricsRoute.test.mjs`.

## The rollback

The flag `areas.metrics-in-browser` turned the gateway off and had the page work
every metric out in the browser, as it did before. It expired on 2026-12-15 and
was deleted. The browser path stays only as the fallback for an answer that
never arrives, and for a workspace that isn't in its object yet.

**What replacing it costs.** Moving readings back into the browser puts the
megabytes back on every reload. A route that judged the metric note but not
each sheet would tell a reader a value from a sheet they may not see. The
checks: `apps/mcp/test/metricsRoute.test.mjs` ("a caller who sees one sheet but
not another", and "the engine judges every sheet with canSee itself").
