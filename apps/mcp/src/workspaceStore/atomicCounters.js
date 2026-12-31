// Keep the original physical table and keys. Recreating a sequence during
// upgrade could give a number to two notes. Only trusted bindings choose keys.
// One synchronous DO turn contains the read and single conditional write.
export function atomicCounters(sql) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_project_ids (k TEXT PRIMARY KEY, v INTEGER NOT NULL)");
  function current(key) {
    if (typeof key !== "string" || !/^[a-z][a-z0-9_.-]{0,63}$/.test(key)) throw new TypeError("Invalid sequence");
    const row = sql.exec("SELECT v FROM ws_project_ids WHERE k = ?", key).toArray()[0];
    const n = row ? Number(row.v) : 0;
    if (!Number.isSafeInteger(n) || n < 0) throw new RangeError("Invalid counter");
    return n;
  }
  function raise(key, n) {
    if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Counter exhausted");
    sql.exec("INSERT INTO ws_project_ids (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v WHERE v < excluded.v", key, n);
    return n;
  }
  return Object.freeze({
    current,
    next(key, floor = 0) {
      if (!Number.isSafeInteger(floor) || floor < 0) throw new RangeError("Invalid floor");
      return raise(key, Math.max(current(key), floor) + 1);
    },
    claim(key, n) {
      if (current(key) >= n) return false;
      raise(key, n);
      return true;
    },
  });
}

/**
 * Whole numbers an app keeps beside its counters under names of its own, such as when something was last looked at.
 * Reads and writes only, so a preview may ask; `atomicCounters` makes the table.
 */
export function counterMarks(sql) {
  return Object.freeze({
    /** The marks named, as a Map with those that are kept. */
    marks: (keys) => new Map(sql.exec(`SELECT k, v FROM ws_project_ids WHERE k IN (${keys.map(() => "?").join(", ")})`, ...keys).toArray().map(({ k, v }) => [k, Number(v)])),
    /** The names kept under `prefix`, which ends in `:`. */
    marksUnder: (prefix) => sql.exec("SELECT k FROM ws_project_ids WHERE k >= ? AND k < ?", prefix, `${prefix.slice(0, -1)};`).toArray().map(({ k }) => String(k)),
    mark: (key, value) => void sql.exec("INSERT INTO ws_project_ids (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", key, value),
    markOnce: (key) => void sql.exec("INSERT OR IGNORE INTO ws_project_ids (k, v) VALUES (?, 1)", key),
  });
}
