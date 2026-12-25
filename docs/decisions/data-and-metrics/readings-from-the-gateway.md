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
- **Busy is not "not here", and unread is not hidden** (2026-12-24). An object
  too busy to answer is 503 `workspace_busy`: the app waits 1.5 seconds and asks
  once more before it reads the sheets itself. It used to be 409, so the app read
  every sheet at the busiest moment. A sheet whose read failed makes its metric
  an `error` that says its data couldn't be read just now; `hidden` is kept for a
  sheet the reader may not see.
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
  request ended. It showed the two were cut off while still waiting more than 30
  seconds after the app had gone, which is what a busy workspace object looks
  like, not memory.
- **Every sheet is found in one lookup, and read side by side.** Nearly all of an
  ask is waiting for the workspace object. Four groups of sheets at once
  (#1755) took 2 to 6 seconds for 40 metrics on a quiet afternoon, then 13 and
  20 when the object was busy and each call took 0.5 to 5. Now the lookup says
  each sheet's size, from its row (`workspaceStore/lookupBody.js` `withSheets`),
  and they are read all at once from the files bucket, where a sheet's bytes are.
- **Test this with sheets where production keeps them** (2026-12-24). #1798 first
  took the size from the object, which holds Markdown text alone, so no real
  sheet had one: fifteen sheets of 10 MB counted as 79 and every ask read one
  group at a time. Its tests kept their sheets in the object, and passed.
- **An ask opens with one call, not three.** The metric notes, then their
  sources' notes, then the sheets' lookup each waited its own turn: together 3.3
  to 4.7 seconds of three asks that took 6.7 to 8.1 on production. The
  object now works out all three for the reader (`workspaceStore/metricsLookup.js`),
  with the same function the gateway then runs again over the answer
  (`orient/metricSheets.js`). It is a field on the lookup, so an object that
  doesn't know it answers as before and the gateway asks the old way.
- **All asks in an isolate share one limit on sheets, 24 MB**
  (`data/sheetRoom.js`; Torvalds, 2026-12-24: count every request's together). An
  ask takes room for all its sheets once, before it reads any, so two can't wait
  on each other. With no room it waits, and is never refused. Room comes back
  when the ask ends or fails, and after 30 seconds without a sign of life where
  the request was killed. An ask larger than the limit has the room alone and
  works one group of sheets at a time.
- **Access is judged as before.** Only paths the reader's `canSee` passed are
  looked for, the object judges the lookup again and adds a size only to
  a row it found for that reader, and `sheetAt` judges each path once more.
- **A date column is read once per ask** (`dates` in `data/formula/evaluate.js`),
  not for every window of every metric.
- A metric's own kept sheet is read only when it is a "right now" metric.

The same ask is 39 calls and about half a second, with the same answers byte
for byte. The checks: "metrics that share a sheet read it, and its source's about
note, once between them" and "a sheet's dates are read once for every window".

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
