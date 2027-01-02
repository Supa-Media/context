// Which apps are on or off here, as the workspace's object was last told. The
// switch itself is a file in the bucket, which the object can't read, so the
// console tells it when a switch changes, and the gateway tells it again
// whenever it reads the file (`apps/tellOff.js`). That corrects a call that
// failed and covers a workspace switched before the object kept this. An app it
// was never told about is at its default: on, unless the app starts off.
import { startsOff } from "../apps/catalog.js";
import { chartAppId } from "../apps/chart.js";

/** The app whose switch pauses every bot here (`botsSwitch.js`). */
export const BOTS = "bots";
/** The app whose switch quiets mail's alerts here (`phoneAlertWatch.js`). Mail itself is kept either way. */
export const MAIL = "mail";
const NAME = /^[a-z][a-z0-9-]{0,63}$/;
const MAX_APPS = 100;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const named = (apps) => Array.isArray(apps) && apps.length <= MAX_APPS && apps.every((app) => typeof app === "string" && NAME.test(app));

export function appsOff(sql, { now = Date.now, offAtFirst = startsOff } = {}) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_app_switches (app TEXT PRIMARY KEY, is_off INTEGER NOT NULL, at INTEGER NOT NULL)");
  const row = (app) => all(sql.exec("SELECT is_off, at FROM ws_app_switches WHERE app = ?", app))[0];
  return {
    isOn: (app) => { const kept = row(app); return kept ? Number(kept.is_off) !== 1 : !offAtFirst(app); },
    /** When `app` was last turned on, or 0: work that fell due before then is not caught up on. */
    onSince: (app) => { const kept = row(app); return kept && Number(kept.is_off) !== 1 ? Number(kept.at) : 0; },
    /**
     * `off` names every app that is off, and `on` every app that is on; a teller from before `on` leaves it out, and any
     * other app this knows is on. The apps whose switch changed, or null for lists that are none.
     */
    told(off, on) {
      if (!named(off) || (on !== undefined && (!named(on) || on.some((app) => off.includes(app))))) return null;
      // full-scan-ok: one row for each app this was told about.
      const known = new Map(all(sql.exec("SELECT app, is_off FROM ws_app_switches")).map((each) => [each.app, Number(each.is_off) === 1]));
      const keep = (app, isOff, at) => sql.exec("INSERT INTO ws_app_switches (app, is_off, at) VALUES (?, ?, ?) ON CONFLICT(app) DO UPDATE SET is_off = excluded.is_off, at = excluded.at", app, isOff ? 1 : 0, at);
      const changed = [];
      const say = (app, isOff) => {
        if (known.get(app) === isOff) return;
        const wasOff = known.get(app) ?? offAtFirst(app);
        // An app that was on all along was never turned on, so nothing it owes is passed over.
        keep(app, isOff, isOff !== wasOff ? now() : 0);
        if (isOff !== wasOff) changed.push(app);
      };
      for (const app of new Set(off)) say(app, true);
      for (const app of new Set(on ?? [...known.keys()].filter((each) => !off.includes(each)))) say(app, false);
      return changed;
    },
  };
}

/** `ws.facts` `{ask: "appsOff", off, on}`: the switches as whoever read the file found them, and timed work asked again when one changed. */
export function tellAppsOff(store, { off, on }) {
  const changed = appsOff(store.sql).told(off, on);
  if (changed?.length) {
    // First: an app back on finds its rows waiting to be read again.
    store.sheets?.switched(changed);
    store.apps?.switched();
    if (changed.includes(chartAppId())) store.obligationsDue?.switched();
    if (changed.includes(BOTS)) store.botsSwitch?.switched();
    store.areaRoutines?.switched();
  }
  return { served: changed !== null };
}
