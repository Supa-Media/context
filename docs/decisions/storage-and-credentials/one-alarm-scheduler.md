# A workspace object's background jobs run from one list of due times

Decided by Dev2, 2026-12-16 (`projects/one-alarm-scheduler` in @supa): "go ahead and implement this end to end".

## Why

A Durable Object has one alarm, and ten jobs share the workspace object's: the mirror to Convex, member copies,
Tex's routines, area routines, bot wake-ups, overdue obligations, project stalls, form rows and the search index
builds (comment email was the tenth, removed the same day). Every arm asked every job "when are you next due?", and
every alarm ran every job's step. A save arms the alarm at once for the mirror, so on @supa the alarm ran about every
10 seconds and each run read the workspace again: about 76% of the object's row reads on 2026-12-16 (Analytics Engine
`context_calls`, `alarm*` cost points, 17:18-17:33 UTC). The object is single-threaded, so every open and save waited
behind it.

## What it is

- **`ws_due`, one row a job** (`apps/mcp/src/workspaceStore/dueTimes.js`): each job's next time. The alarm is armed
  from the earliest, and a step runs only when its own time has come (`runAlarm`).
- **A job is asked again only when it says so**: its `arm` callback goes through `armFor(kind)`, which marks it to be
  asked at the next look; after it runs; or when its answer is five minutes old, the safety net for a change nothing
  announced. Every save marks obligations and bot wake-ups, which have no callback of their own, and every tree
  change marks area routines and project stalls.
- **Two kinds are cheap and asked every time**: the mirror (a count) and the index build (a time held in memory).
- **A job that saves mark "run now"** (area routines, project stalls) runs at most once a minute (`gap`), so a stream
  of saves is taken together instead of waking the alarm for each one.
- **Failed sends back off**: a mirror or member send that fails waits 30 s, then doubles each time up to 5 minutes; a
  clean flush starts again at 30 s. A new save still arms the flush at once.

## What a simplification would cost

Asking every job on every arm puts the per-arm cost back on every save, and running every step on every alarm puts
the rescan back on every write burst. Tests: `apps/mcp/test/dueTimes.test.mjs` (each guard sabotage-checked) and
`apps/mcp/test/callCounts.test.mjs` ("an alarm writes a cost point for each step it ran").
