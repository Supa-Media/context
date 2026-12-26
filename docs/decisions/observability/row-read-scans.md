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
