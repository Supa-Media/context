/**
 * A Durable Object's SQL, counted: every cursor its `exec` hands out is kept until `take()`, which sums the rows they
 * read and wrote and lets them go. The object takes once per call it answers (`countObjectCost` in
 * `callCounts.js`), so a minute's sum names what read the rows. Nothing about a statement or a row is kept.
 */
export function meteredSql(sql) {
  let cursors = [];
  const metered = new Proxy(sql, {
    get(target, key) {
      if (key === "exec") {
        return (...args) => {
          const cursor = target.exec(...args);
          // A cursor holds a few counters; a call that never ends its take is capped, never a leak.
          if (cursors.length < 100_000) cursors.push(cursor);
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
    for (const cursor of cursors) {
      const r = Number(cursor?.rowsRead);
      const w = Number(cursor?.rowsWritten);
      if (Number.isFinite(r)) read += r;
      if (Number.isFinite(w)) written += w;
    }
    cursors = [];
    return { read, written };
  };
  return { sql: metered, take };
}
