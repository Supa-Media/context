# Every request and every workspace object call is counted by who made it (2026-11-06)

On 2026-11-06, one workspace object took 18,624 requests in one minute, when it usually takes 300 to 500. Every
feature on that workspace failed together: a send was "overloaded", a read gave "malformed note id entries", the
Tex page lost its history, a job on a computer failed, and a note's mail vanished. Cloudflare's Durable Object
analytics name the object and the minute, but not which client sent the requests. The owner chose to count calls
first (2026-11-06), so the next spike names its source, and so we can see whether each later step (no Convex for
notes, mail pushed on a live channel, jobs that wait on pushes) lowers the load.

## What is written

There is one Analytics Engine dataset, `context_calls` (binding `CALL_COUNTS`; staging `context_calls_staging`). It
gets one point per call, from `apps/mcp/src/observability/callCounts.js`:

- **The gateway writes one point for every request it answers.** Its fields are `blob1` `in`, `blob2` the route as a
  fixed name (`agent/machine/run`, `mcp`, `collaboration`, `internal/workspace-store`, …), `blob3` the client's kind
  (`browser`, `node`, `claude-code`, `python`, `curl`, `convex`, `other`, `none`) and `blob4` the status class
  (`2xx` …), and since 2026-12-24 `blob5` which of the app's own calls it was (`files/read`, or blank;
  [app-timings](./app-timings.md)), and a request that threw is counted as the status it was answered with. It also has `double1` 1 and `double2` the milliseconds, and the route as its index.
- **A workspace object writes one point for every call it answers.** Its fields are `blob1` `object`, `blob2` the op
  (`ws.rows.lookup`, `get`, … or `frame.machine`, `frame.tree`, `frame.access`, `frame.tex` for a socket frame) and
  `blob3` the caller. The caller is `gateway`, `convex` (through the door), `socket` (an upgrade) or `tex` (a
  person's Tex). Its index is the object's own id, the same id Cloudflare's `durableObjectsInvocationsAdaptiveGroups`
  names.

- **The gateway writes one `search` point for every search it answers** (SUPA-93, 2026-12-31), one per workspace
  searched: its index is the workspace id, `blob1` `search`, `blob2` the surface (`ai` or `app`), `blob3` which index
  answered (`fast`, `index`, `scan`), `blob4` `who` (`ai`, `tex`, or blank for the app), `blob5` the
  refresh outcome (`none`, `listed`, `rechecked`, `found`, `failed`, or blank), and doubles `[1, ms, found,
  touched, removed, pending, truncated, pages, objects]`. It never holds the query, a path, a title, a snippet or a
  searcher's id. This replaced the Worker's post of search timing and quality to Convex.

- **The product's own counters are points in two datasets of their own** (SUPA-93, 2027-01-02), written by
  `apps/mcp/src/usage/points.js` and read by the staff pages through
  `apps/convex/functions/lib/adminFns/usageCounts.ts`. `usage_counts` takes one point a call, indexed by workspace:
  `blob1` the client's family, the numbers in the order `USAGE_COLUMNS` names
  (`packages/shared/src/usageMetrics.cjs`). `usage_people` takes one a person and day, indexed by the usage source's
  MAC and never an account: `blob1` `wrote` or `called`. They replaced three Convex tables (`usageDaily`,
  `usageActiveDaily`, `usagePeopleDaily`) whose writes were the most frequent calls left on Convex. Nothing writes
  those rows now. Every reader adds them to the points, and the longest window is 90 days, so from 2027-04-02 nothing
  needs them. They are not in `context_calls` because Analytics Engine keeps only a share of that busy dataset's
  points (weights of 1 to 10 on 2027-01-02), which would drop a quiet person's whole day. A sandbox and a pull
  request's preview count nothing that production reads. The calls of 2027-01-02 from 7:51 UTC until this shipped were
  counted there and are read by nothing, so that day is a few hours short. A deployment without the analytics token shows its rows
  alone, and a refused read is an error, never a run of zeroes. Tests: `apps/mcp/test/usageBatch.test.mjs`,
  `apps/convex/__tests__/usageCounts.test.ts`, `apps/convex/__tests__/usage.test.ts`.

- **The door writes one point for every control-plane call it lets through** (added 2026-11-06, after the first
  production minutes showed about 4,000 note reads a minute arriving from Convex through the door). Its fields are
  `blob1` `door`, `blob2` the op and `blob3` the caller's own label, sent as `x-door-caller`: `file:<operation>` for a
  file operation (`lib/filesFns/fileOperationBarrier.ts`), `tree` and `facts` for the control plane's tree and fact
  reads, and otherwise the calling module's name. An unusable label is recorded as `unlabelled`, and a Convex caller
  that names none is recorded as `convex`. Its index is the workspace.
  Since 2026-12-02 it also carries bytes (Finance, 2026-11-28: Convex's data egress was over its plan, and the call
  counts could not say which caller moved the bytes). `double1` stays 1, so every count query still holds. `double2`
  is the request's bytes as the caller sent them, before the door names the workspace in a `ws.*` call's body.
  `double3` is the response's bytes as the caller got them: the `Content-Length` when the response has one, or
  otherwise the bytes counted as the body streams through unchanged. The point is written once, when the last
  byte has passed, the stream fails, or the caller cancels it. A call whose object throws is written with
  `double3` 0. Sizes only: never a body, a header or an error's text. The calls counted are the same as before:
  every call the ticket let through, including the 400, 403 and 503 that follow it.

A point never holds a path, a slug, a note id, a token or a word. A route the list doesn't name is recorded as `page`
(a workspace's own path) or `other`, and an op that isn't a plain name is recorded as `other`. Writing a point never
throws and never waits, and without the binding nothing is written (tests, self-hosting).

## Reading it

Analytics Engine SQL (`POST /accounts/{id}/analytics_engine/sql`). This query gives one object's busiest minute,
split by op and caller:

```sql
SELECT toStartOfMinute(timestamp) AS minute, blob2 AS op, blob3 AS caller, SUM(_sample_interval) AS calls
FROM context_calls
WHERE blob1 = 'object' AND index1 = '<object id>' AND timestamp > NOW() - INTERVAL '1' HOUR
GROUP BY minute, op, caller ORDER BY minute, calls DESC
```

The same query with `blob1 = 'in'` grouped by `blob2, blob3` names the gateway route and the client kind behind a
spike.

The bytes each control-plane caller moved through the door, which is the question Convex's egress bill asks:

```sql
SELECT blob3 AS caller, SUM(_sample_interval) AS calls,
  SUM(_sample_interval * double2) AS request_bytes, SUM(_sample_interval * double3) AS response_bytes
FROM context_calls
WHERE blob1 = 'door' AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY caller ORDER BY response_bytes DESC
```

## What a simplification would cost

Counting only at the gateway would miss Convex's calls through the door and every socket frame, which are two of the
suspects. Counting only in the object would miss which client route caused the calls. Putting a path or an id in a
blob would put customer data in a dataset that is kept for months. `apps/mcp/test/callCounts.test.mjs` fails if
either side stops counting, or if a path reaches a point.

**What the counts found first (2026-11-06).** The door's labels named `file:readMany` for about 14,000 reads in 40 minutes. On each workspace object, about the same number of reads (2,953 then 2,994, and 4,819 then 4,866) came every ten minutes. That was the app's offline copy reading every note again on every pass. The cause: rows copied in from the control plane kept the bucket's etag, while the object's bodies carry the object's own hash. So a listing's version never matched a read's, until the note was written again. Now a listing stamps each row with its body's version first (`apps/mcp/src/workspaceStore/rowVersions.js`, `test/rowVersions.test.mjs`).

## Guarding calls per tool request

A runner asking for pending reviews used to read every position and area on each work check. A negative indexed ledger lookup now skips those file reads. A candidate still requires all existing visibility and eligibility checks. The runner can receive a larger work page so it usually builds its snapshot once. Overflow still uses the same versioned continuation.

The gateway unit suite counts actual WorkspaceStore binding calls for fixed fixtures, including deferred work. Expanding the chart must leave the no-review check unchanged. Investigate a failing budget before changing its cap. These counts exclude the outer MCP transport and authentication. The file listing and collaboration tests independently bound page builds and body reads inside the object.

The MCP Speed Budgets workflow compares two adjacent windows per tool and action across production. Divide the sample-weighted sum of object step counts by the sample-weighted number of responses, including failures and requests without any object steps. Warn when both windows have at least 20 observed responses and the increase reaches both one call and 25 percent. Check request mix, sampling and individual workspace traces before attributing a warning to a release. This metric measures calls, not CPU.

## What each call cost the object (2026-12-16)

A workspace object also writes `cost` as each call, socket frame and alarm ends: the op and caller as `object` has
them, and doubles `[1, wall ms, SQLite rows read, SQLite rows written]`. The rows come from every cursor the object's
`sql.exec` handed out while the call was open (`observability/sqlMeter.js`), so calls that overlap share them; a
minute's sum is exact and an op's median says which op reads them. Why: on 2026-12-16 @supa's object read about 800
million rows an hour at three quarters of a CPU, every open took 3 to 8 seconds, and the `object` counts could not say
which op was scanning. Test: `test/callCounts.test.mjs` (drop the `costed` call in `workspaceStore.js` and the
point-count assertion fails).

**One stretch of time (2026-12-23).** Actions → Mail read timings takes a start and a length, and prints what the
busiest object answered in it beside how long Agent Mail's reads took (`scripts/object-load.mjs`): op names, routes and
numbers, never which object. Why: mail reads that cost milliseconds took up to 5 seconds one evening, and the daily
report could not say what ran in those minutes.

**What it computes (2026-12-23).** Actions → Workspace object profile samples the busiest object with Cloudflare's own
profiler for up to 50 seconds, and prints function names and milliseconds (`scripts/object-profile.mjs`), never which
object. Why: an object's clock stands still while it computes, so `cost`'s milliseconds are only its waits. That morning
half of Agent Mail's reads waited over half a second for the object while every op it ran said 0 ms, and rows read did
not follow the slow minutes.


**What the first profile found (2026-12-23).** With nobody reading mail the object computed for 12 of 50 seconds. A
quarter of that was walks of the files under a folder carrying every column of every row, and most of the rest was
parsing the same privacy rules, and folding their note paths again, on every call. Rules are now parsed once while
their stored text stands (the text is still read and compared on each call, so a change or a rollback is never missed),
and a walk names the columns it needs and reads them from an index of the live files (`rows.js` `FILE_SHAPES`). On a made-up
tree of 20,000 notes and 1,500 note rules: judging one path went from 5.1 to 0.13 ms, and finding who holds which area
from 102 to 0.3 ms. Test: `test/objectReadCost.test.mjs`.

## Which calls compute for a second or more (2026-12-25)

One log line, `workspace_call_heavy`, for each call to a production workspace object that computed for a second or more,
with the computing time Cloudflare measured. Why: at 3:39 and 4:10 AM ET on 2026-12-25 one call computed for 2.07 and 1.40
seconds, the calls behind it were refused, and the `cost` points, which are sampled and show no computing, had neither.

- **How it is measured.** The objects' Worker names a Tail Worker, `context-heavy-calls`
  (`infra/workspace-store/heavy-calls`). Cloudflare hands it a record of each call after the call ends, with its
  computing time. It is deployed with the objects' Worker, before it (`scripts/workspace-store-worker.mjs`). If that
  fails, the deploy prints a warning and goes on: a logging tool never holds back production.
- **Why the object does not time itself.** Its clock stands still while it computes. context#1989 tried a timer set as
  the call ended; in production a timer is shown the time it was due, not the time it ran, so every hold read as about
  zero. In its first nine minutes live Cloudflare counted 7 calls over a second and the line logged none. The local
  runtime's timers show real time and the tests moved the clock by hand, so neither caught it. A measurement that rests
  on the clock is tried on Cloudflare before it is reviewed.
- **Tried on Cloudflare first (context#2008, 2026-12-25).** 69 calls on a preview computed for 1.5 to 2 seconds on
  purpose and gave 67 lines, the two missing being the overlapping calls below. Cloudflare's own figures, which are
  sampled, held 24 of them, each within a millisecond of its line. Two calls that only waited 1.5 seconds gave no line.
- **What the line holds.** `type` (`fetch`, `alarm`, `socket` or `other`), `op` for a fetch, `outcome`, `cpuMs`,
  `startedAt` and `object`, Cloudflare's opaque id for the object, the one on the `cost` points.
- **What it never reads.** A record also carries the call's headers, its whole URL, every line it logged and any error's
  words. The receiver takes only the operation from the URL, and only when it is a plain name; it reads none of the
  rest, never calls `getUnredacted`, and keeps and sends nothing. So that it needs no header, the control plane's door
  puts the bare operation after its path (`/door?op=`).
- **Matching a line to its gateway request.** A record has no request id. A line is matched by its object, operation and
  start time. Two calls of one operation that start at the same moment on one object cannot be told apart.
- **When it computed.** Between `startedAt` and the line's own time in the logs. `startedAt` is Cloudflare's and can be
  early: on the preview it was over a second before the call's code ran for 11 of 67 lines, by up to 44 seconds.
- **Calls that overlap.** One can be charged with the other's computing: twice on the preview two calls that started in
  the same millisecond gave one line with both calls' time, and none for the other. The total is right; which of the two
  was heavy is not certain.
- **What it misses.** An alarm names no step and a socket message no kind. Computing time is the whole call's: it does
  not say which part was heavy, or how many calls waited behind it.
- **Cost.** A Tail Worker is billed for its computing time, not its requests. It runs for every call to an object, so its
  own per-run logs stay off (`invocation_logs = false`). On the preview half its runs took about 0.1 ms or less.

To read them: `workspace_call_heavy` in the logs of `context-heavy-calls`. Tests:
`scripts/workspace-store-worker.test.mjs`.

## SDK database budgets

Each resident workspace object shares these initial burst limits across the
app and MCP. They refill continuously at the listed amount per minute.

| Operation | Attempts | Rows read | Rows written | Statements |
| --- | ---: | ---: | ---: | ---: |
| Folder query manifest | 600 | 150,000 | 5,000 | 20,000 |
| Folder query facts | 600 | 150,000 | 20,000 | 20,000 |
| Conditional property replacement | 240 | 100,000 | 30,000 | 50,000 |
| Workspace indexes, project discovery and lookup | 600 | 150,000 | 20,000 | 50,000 |
| Project counters, numbering merges and lifecycle passes | 240 | 100,000 | 30,000 | 50,000 |
| Ordinary whole-note replacement | 240 | 100,000 | 30,000 | 50,000 |
| Registered read action | 300 | 150,000 | 20,000 | 50,000 |
| Registered write action | 120 | 100,000 | 30,000 | 50,000 |
| All covered read operations combined | 900 | 240,000 | 40,000 | 60,000 |
| All covered write operations combined | 360 | 150,000 | 45,000 | 75,000 |

Admission consumes both the operation and the shared allowance. The host
selects the class from the registered action. App names and surfaces never
select a quota. One action reservation covers dispatch. Each subsequent
metered database operation consumes its own credits. The gateway separately
bounds store attempts per invocation (64 reads and 8 writes, or 512 and
128 for private management actions). Read-only actions cannot mutate notes
through those methods. These are trusted bundled handlers.

Lifecycle passes reserve 32 calls before discovery. Their separate file
copies consume that reservation, and the SQL meter measures discovery.
Number allocation and a numbering merge each require admission. Project
facts asks share limits across index and fallback work within one request,
including hidden rows. The object checks up to 20,000 live rows for
fallback scans and allows 2,000 repairs, 4,000 link rows and 16 MiB of
repair input. Incomplete repairs can return `retry_query` with derived
progress retained. A denied admission returns `query_budget_exceeded` and
the gateway does not repeat the ask.

Admission happens before each phase, with at most 16 active replacements.
A request can exceed its remaining credits. Completed work reduces the next
admission balance, with at most one minute of debt. This keeps a save atomic.
The object checkpoints one row in ws_sdk_pressure at half, quarter and
exhausted balances and again at half a minute of debt. Continuing pressure
refreshes the checkpoint at most once per 15 seconds per class between
threshold crossings. A cold start restores the latest checkpoint with
elapsed refill. Ordinary light traffic incurs no checkpoint writes. Work
since the last checkpoint can be lost on restart. Each synchronous SQL
section is charged before a save yields, including failed transactions.
These are operational defaults for the covered
operations. They do not cap all workspace traffic, guarantee a billing ceiling
or count gateway preflight, asynchronous follow-up jobs and unrelated legacy
routes. A large folder can also hit its per-request work limit even after waiting.

The object emits an `sdk` point to the existing call counts dataset. Its blobs
are category, phase, surface, admission, app and operation. Its doubles are
one, read rows, written rows, statements, maximum runs of one SQL string in a
synchronous section, and a repeat flag. Repeated queries match the immediately
cached authorized order, page and limit. Common statement shapes can be normal
batching. Investigate increases together with row totals. No filter, path,
statement text or SQL binding is sent. App names are allowlisted diagnostic
hints and never affect authorization or quotas. Missing labels are unknown.

The SDK table in `scripts/object-load.mjs` groups sampled points across workspaces.
It overlaps the existing object totals. Do not add the two tables together.
Use the query and save fixtures in `apps/mcp/test/savesTogether.workerd.test.mjs`
to check actual SQLite counters before changing limits.
