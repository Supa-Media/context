/**
 * A Durable Object's SQL, counted: every cursor its `exec` hands out is kept until `take()`, which sums the rows they
 * read and wrote and lets them go. The object takes once per call it answers (`countObjectCost` in
 * `callCounts.js`), so a minute's sum names what read the rows. A call's rows include those of any call that ran while
 * it awaited, so `heavy` also names the statements that read most, by their code shape (`statementShape`), never a value.
 */
export function meteredSql(sql) {
  let cursors = [];
  const metered = new Proxy(sql, {
    get(target, key) {
      if (key === "exec") {
        return (...args) => {
          const cursor = target.exec(...args);
          // A cursor holds a few counters; a call that never ends its take is capped, never a leak.
          if (cursors.length < 100_000) cursors.push({ cursor, query: args[0] });
          return cursor;
        };
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  /** With `all`, `lookups` also names every statement shape that read `LOOKUP_ROWS` or more, with how often it ran. */
  const take = ({ all = false } = {}) => {
    let read = 0;
    let written = 0;
    // By the statement's own text first (the code's few strings), so the shape is worked out once a statement, not once a run.
    const byQuery = new Map();
    for (const { cursor, query } of cursors) {
      const r = Number(cursor?.rowsRead);
      const w = Number(cursor?.rowsWritten);
      if (Number.isFinite(r)) {
        read += r;
        const kept = byQuery.get(query) ?? { rows: 0, runs: 0 };
        byQuery.set(query, { rows: kept.rows + r, runs: kept.runs + 1 });
      }
      if (Number.isFinite(w)) written += w;
    }
    cursors = [];
    const byShape = new Map();
    for (const [query, { rows, runs }] of byQuery) {
      if (rows === 0) continue;
      const shape = statementShape(query);
      const kept = byShape.get(shape) ?? { rows: 0, runs: 0 };
      byShape.set(shape, { rows: kept.rows + rows, runs: kept.runs + runs });
    }
    const most = [...byShape].map(([shape, { rows, runs }]) => ({ shape, rows, runs })).sort((a, b) => b.rows - a.rows);
    const heavy = most.filter(({ rows }) => rows >= HEAVY_ROWS).slice(0, HEAVY_KEPT).map(({ shape, rows }) => ({ shape, rows }));
    return { read, written, heavy, ...(all ? { lookups: most.filter(({ rows }) => rows >= LOOKUP_ROWS).slice(0, LOOKUPS_KEPT) } : {}) };
  };
  // A synchronous section cannot interleave with another request in this
  // object. Leave the cursors in place for the existing whole-object totals.
  function measure(cost, work) {
    const start = cursors.length;
    try {
      return work();
    } finally {
      const runs = new Map();
      for (let i = start; i < cursors.length; i++) {
        const { cursor, query } = cursors[i];
        cost.statements++;
        // Track possible N+1 calls without serializing SQL or its bindings.
        const count = (runs.get(query) ?? 0) + 1;
        runs.set(query, count);
        cost.peakRuns = Math.max(cost.peakRuns, count);
        try {
          const read = cursor?.rowsRead;
          const written = cursor?.rowsWritten;
          if (Number.isFinite(read)) cost.read += read;
          if (Number.isFinite(written)) cost.written += written;
        } catch {
          // Unavailable counters cannot change a committed receipt.
        }
      }
    }
  }
  return { sql: metered, take, measure };
}

/** A statement shape reading at least this many rows in one take, over all its runs, is named in `take().heavy`, so a scan is found by its SQL, whatever call ran it. */
export const HEAVY_ROWS = 5_000;
/** At most this many statement shapes a take names, the heaviest first. */
const HEAVY_KEPT = 3;
/** The least a shape reads to be one of a take's `lookups`, and the most of them it names. */
export const LOOKUP_ROWS = 100;
const LOOKUPS_KEPT = 25;

/**
 * A statement as code wrote it, never a value: quoted strings and numbers become `?`, whitespace one space, cut to 160
 * characters. The object binds values as parameters, so this is the code's own SQL; the literals go anyway, in case.
 */
export function statementShape(query) {
  if (typeof query !== "string") return "unknown";
  return query
    .replace(/'(?:[^']|'')*'/g, "?")
    .replace(/\b\d+\b/g, "?")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}
