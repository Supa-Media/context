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
  const take = () => {
    let read = 0;
    let written = 0;
    // By the statement's own text first (the code's few strings), so the shape is worked out once a statement, not once a run.
    const byQuery = new Map();
    for (const { cursor, query } of cursors) {
      const r = Number(cursor?.rowsRead);
      const w = Number(cursor?.rowsWritten);
      if (Number.isFinite(r)) {
        read += r;
        if (r > 0) byQuery.set(query, (byQuery.get(query) ?? 0) + r);
      }
      if (Number.isFinite(w)) written += w;
    }
    cursors = [];
    const byShape = new Map();
    for (const [query, rows] of byQuery) {
      const shape = statementShape(query);
      byShape.set(shape, (byShape.get(shape) ?? 0) + rows);
    }
    const heavy = [...byShape].filter(([, rows]) => rows >= HEAVY_ROWS).sort((a, b) => b[1] - a[1]).slice(0, HEAVY_KEPT).map(([shape, rows]) => ({ shape, rows }));
    return { read, written, heavy };
  };
  return { sql: metered, take };
}

/** A statement shape reading at least this many rows in one take, over all its runs, is named in `take().heavy`, so a scan is found by its SQL, whatever call ran it. */
export const HEAVY_ROWS = 5_000;
/** At most this many statement shapes a take names, the heaviest first. */
const HEAVY_KEPT = 3;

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
