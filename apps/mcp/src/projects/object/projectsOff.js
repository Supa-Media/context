// When Projects was last turned off here, and the last number given out by then: what tells a copy made since from the
// project it was copied from (`packages/projects/repeats.js`). Kept beside the counter, and after Projects is on again.
import { atomicCounters } from "../../workspaceStore/atomicCounters.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export function projectsOff(sql, { now = Date.now } = {}) {
  const value = (k) => { const v = all(sql.exec("SELECT v FROM ws_project_ids WHERE k = ?", k))[0]?.v; return v === undefined ? null : Number(v); };
  const keep = (k, v) => sql.exec("INSERT INTO ws_project_ids (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", k, v);
  return {
    /** Some app was switched, and Projects is on or off now. Another app's switch while it is off changes nothing here. */
    switched(isOn) {
      const counters = atomicCounters(sql);
      const wasOff = value("off_now") === 1;
      if (isOn === !wasOff) return;
      keep("off_now", isOn ? 0 : 1);
      if (isOn) return;
      keep("off_at", now());
      keep("off_last", counters.current("last"));
    },
    /** `{at, last}`, or null when it was never seen turned off. One read, and no write: a preview asks it too. */
    last() {
      const kept = new Map(all(sql.exec("SELECT k, v FROM ws_project_ids WHERE k IN ('off_at', 'off_last')")).map(({ k, v }) => [k, Number(v)]));
      return kept.has("off_at") ? { at: kept.get("off_at"), last: kept.get("off_last") ?? 0 } : null;
    },
  };
}
