// One row per workspace. Save only at pressure thresholds, never one row per
// caller or one write per query. Cold starts recover the last checkpoint,
// not an exact bill. DO eviction can lose the intervening fraction.
import { hasTable } from "./hasTable.js";

export function budgetPressure(sql) {
  let ready = false;
  const levels = new Map();
  function levelOf(credits, limits) {
    const remaining = Math.min(...Object.keys(limits).map(k => credits[k] / limits[k]));
    return remaining <= -0.5 ? 4 : remaining <= 0 ? 3 : remaining <= 0.25 ? 2 : remaining <= 0.5 ? 1 : 0;
  }
  function load(limits) {
    ready = hasTable(sql, "ws_sdk_pressure");
    if (!ready) return {};
    const row = sql.exec("SELECT snapshot FROM ws_sdk_pressure WHERE id = 1").toArray()[0];
    if (!row) return {};
    const snapshot = JSON.parse(row.snapshot);
    for (const [key, credits] of Object.entries(snapshot)) {
      if (!Object.hasOwn(limits, key)) continue;
      levels.set(key, { level: levelOf(credits, limits[key]), at: credits.at });
    }
    return snapshot;
  }

  function save(buckets, limits, time) {
    let due = false;
    const changed = [];
    const snapshot = {};
    for (const [key, bucket] of buckets) {
      const { active, ...credits } = bucket;
      snapshot[key] = credits;
      const level = levelOf(credits, limits[key]);
      const last = levels.get(key);
      // A caller hovering at a threshold must not force repeated writes.
      if (level > (last?.level ?? 0) || (level && last && bucket.at - last.at >= 15000)) due = true;
      if (!last || level > last.level || bucket.at - last.at >= 15000) changed.push([key, { level, at: time }]);
    }
    if (due) {
      if (!ready) {
        sql.exec("CREATE TABLE IF NOT EXISTS ws_sdk_pressure (id INTEGER PRIMARY KEY, snapshot TEXT NOT NULL)");
        ready = true;
      }
      sql.exec("INSERT INTO ws_sdk_pressure (id, snapshot) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET snapshot = excluded.snapshot", JSON.stringify(snapshot));
    }
    for (const [key, value] of changed) levels.set(key, value);
  }
  return { load, save };
}
