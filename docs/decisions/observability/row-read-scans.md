# Durable Object row reads are guarded by their query plans, not a 15-minute alert

SUPA-245, 2026-12-19. On 2026-12-16 unindexed and unbounded queries drove
about 468 to 800 million SQLite rows read an hour on the busiest workspace
object. The 15-minute `ROW_READ_ALERT` cron added for it stayed off in
production, and even on it could only say that an object read too many rows,
never which statement. It is removed, with `src/observability/rowReadAlert.js`.

- **Before merge: the plan.** `scripts/check-do-sqlite-scans.mjs` (Fast Guards,
  so `pnpm precheck` too) builds every schema in `apps/mcp/src` in memory with
  the built-in `node:sqlite` and runs `EXPLAIN QUERY PLAN` on every statement
  literal. A new `SCAN <table>` or `SCAN <table> USING [COVERING] INDEX` fails
  with file, line and function. The scans already on main are counted per file
  in `apps/mcp/do-sqlite-scans-baseline.json`, which only shrinks. A deliberate
  scan carries `// full-scan-ok: <reason>`. A walk of a partial index is not
  counted, since its `WHERE` is the bound its author chose, but `--list` shows
  it.
- **Before merge: what a whole request reads** (2026-12-26). The plan check
  finds a new scan, not an old one run more often. On 2026-12-25 one scan of
  the access rows, already in the baseline, was run once a project and then
  once a bot, and a bot's check-in went from about 22,000 rows to a million
  with every check green. `apps/mcp/test/requestRows.workerd.test.mjs` runs
  the common requests on the Workers runtime in a made-up workspace the size
  of a busy real one, counts the rows each reads, and fails, naming the
  statements, when one is over its limit. The merge check runs it for any
  change the workspace object is built from (`scripts/precheck-tests.mjs`
  `GATEWAY_ROWS`), whatever the cap. A higher limit is a line in the pull
  request, with its reason. It does not cover text search, saves, alarms or
  open sockets.
- **After every production deploy: an alarm that names the query** (Dev2,
  2026-12-26). `deploy-production.yml` starts `row-read-alarm.yml`, which waits
  20 minutes and compares each op's last 15 minutes with its own usual, the
  median hour of the 7 days before (`scripts/row-read-alarm.mjs`). At 3 times
  the usual and 20 million rows over it, it opens an issue labelled
  `row-read-alarm` with the op, its calls, its rows a call, and the statements
  with their file and function; the next clean check closes it. Replayed over
  Dec 22 to 26 those limits fire on the Dec 25 night and on nothing else. It
  sees what the check before merge cannot: a real workspace's size, and a
  request made far more often. It runs per deploy, not on a clock, and a failed
  read fails the run. A `workflow_run` trigger does not work here: production
  is started with GITHUB_TOKEN, whose runs start no other workflow, so the
  after-deploy half of `MCP Speed Budgets` runs only when a person starts the
  deploy (4 times by Dec 26).
- **After merge: once a day, the top readers.** `scripts/mcp-row-reads.mjs` runs
  in the existing `MCP Speed Budgets` workflow with its existing secrets, and
  lists the ops (`cost` points) and statement shapes (`stmt` points) in
  `context_calls` that read the most rows, each shape traced to the file and
  function that writes it. It is a report and never goes red. No new cron, no
  new secret.

What the guard cannot see: SQL built at runtime from values other than
same-file constants (counted as "built at runtime" in its summary), and plans
that change with table statistics. The daily report covers both.

Reversing it (deleting the guard, or raising the baseline) lets a full scan
merge unseen again. `node scripts/check-do-sqlite-scans.mjs --self-test` replays
the three scans #1008 fixed and fails if any of them would pass.

## Event logs an open page counts are held between asks

The bots page asks every minute while it is open. Each ask read a month of `ws_bot_events` and a week of
`ws_obligation_events`, about 44,000 rows in production (2026-12-26). The scorecards stopped at 20,000 and kept
the oldest, so the newest asks and answers were missing. `recentEvents.js` reads the window once after the object
starts, then only the rows written since. It holds at most 75,000 events a log, and what a reader may see is still
judged on every ask. It fits only a log whose rows are added and pruned, never changed.
