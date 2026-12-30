// Which apps are off here, as the workspace's object was last told. The switch
// itself is a file in the bucket, which the object can't read, so the console
// tells it when a switch changes, and the gateway tells it again whenever it
// reads the file (`apps/tellOff.js`). That corrects a call that failed and
// covers a workspace switched off before the object kept this. Not told means on.
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_APPS = 100;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export function appsOff(sql, { now = Date.now } = {}) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_app_switches (app TEXT PRIMARY KEY, is_off INTEGER NOT NULL, at INTEGER NOT NULL)");
  const row = (app) => all(sql.exec("SELECT is_off, at FROM ws_app_switches WHERE app = ?", app))[0];
  return {
    isOn: (app) => Number(row(app)?.is_off ?? 0) !== 1,
    /** When `app` was last turned back on, or 0: work that fell due before then is not caught up on. */
    onSince: (app) => { const kept = row(app); return kept && Number(kept.is_off) !== 1 ? Number(kept.at) : 0; },
    /** `off` names every app that is off; any other this knows is on. Whether anything changed, or null for a list that is none. */
    told(off) {
      if (!Array.isArray(off) || off.length > MAX_APPS || !off.every((app) => typeof app === "string" && NAME.test(app))) return null;
      // full-scan-ok: one row for each app ever turned off here.
      const known = new Map(all(sql.exec("SELECT app, is_off FROM ws_app_switches")).map((each) => [each.app, Number(each.is_off) === 1]));
      const keep = (app, isOff) => sql.exec("INSERT INTO ws_app_switches (app, is_off, at) VALUES (?, ?, ?) ON CONFLICT(app) DO UPDATE SET is_off = excluded.is_off, at = excluded.at", app, isOff ? 1 : 0, now());
      const went = [...new Set(off)].filter((app) => known.get(app) !== true);
      const back = [...known].filter(([app, wasOff]) => wasOff && !off.includes(app)).map(([app]) => app);
      for (const app of went) keep(app, true);
      for (const app of back) keep(app, false);
      return went.length + back.length > 0;
    },
  };
}

/** `ws.facts` `{ask: "appsOff", off}`: the switches as whoever read the file found them, and timed work asked again when one changed. */
export function tellAppsOff(store, { off }) {
  const changed = appsOff(store.sql).told(off);
  if (changed) store.projectStalls?.switched();
  return { served: changed !== null };
}
