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

## The rollback

The flag `areas.metrics-in-browser` turns the gateway off and the page works
every metric out in the browser as before. It is temporary: it expires
2026-12-15, and the pull request that deletes it deletes that path of the
Areas page with it.

**What replacing it costs.** Moving readings back into the browser puts the
megabytes back on every reload. A route that judged the metric note but not
each sheet would tell a reader a value from a sheet they may not see. The
checks: `apps/mcp/test/metricsRoute.test.mjs` ("a caller who sees one sheet but
not another", and "the engine judges every sheet with canSee itself").
