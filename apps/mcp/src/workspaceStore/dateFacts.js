/**
 * What a note's date properties are filled from (`notes/dateStamp.js`, Dev2 2026-11-10;
 * `docs/decisions/app-and-console/date-properties.md`), answered by the workspace object from its own rows and facts:
 * when the note was first saved (its row's `created`), when its text last changed (`uploaded`, else the row's clock),
 * and the date format the workspace's notes already use, by name only (`linter`, `iso`, …), never a value.
 *
 * Two asks, both judged by the reader's `sees` like every facts ask (`serve.js` `answerFacts`):
 *  - `{ask: "dates", path, clocksOnly?}` → `{dates: {created, saved, style}}`; `clocksOnly` skips the format. A note the reader may not see answers what a note
 *    that is not there does: no clocks, and the format alone (a new note's first save copies it too).
 *  - `{ask: "dateGaps", after?, limit?}` → `{gaps: [{path, created, saved}], next, style}`: the notes that have a date
 *    key with an empty value, in path order, for the one backfill pass (`fill_dates`). `next` is where the following
 *    page starts, null at the end. With `missing: true` (`CONTEXT_NOTE_DATES`, `notes/addedDates.js`), also every plain
 *    note with no `created` or no `modified` key at all, which the pass adds.
 */

import { commonStyle, roleOfKey } from "../notes/dateProperties.js";
import { addsDatesAt } from "../notes/addedDates.js";
import { TIME_ZONE_TTL_MS } from "../controlPlane/timeZone.js";

/** Notes one gaps page names. */
export const DATE_GAPS_PAGE = 100;
/** Notes with date values the workspace's format is read from. */
const STYLE_SAMPLE = 400;
/** Notes one `dates` ask reads again first, so the format is not read from facts long out of date. */
const STYLE_CATCH_UP = 50;
const PATH_LENGTH = 4096;
const NOT_SERVED = Object.freeze({ served: false });
/** The same shape `/gateway/time-zone` keeps (`controlPlane/timeZone.js`). */
const ZONE = /^[A-Za-z0-9_+\-/]{1,64}$/;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const finite = (value) => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));
/** A props value Context reads as empty: `key:` alone parses as an empty list (`lists/properties.js`). */
const isEmpty = (value) => value === "" || (Array.isArray(value) && value.length === 0);

/** Each date key's value in a note's props JSON: `[{role, value}]`. */
function datesIn(json) {
  if (typeof json !== "string") return [];
  let props;
  try {
    props = JSON.parse(json);
  } catch {
    return [];
  }
  const properties = props?.properties;
  if (!properties || typeof properties !== "object") return [];
  const found = [];
  for (const [key, value] of Object.entries(properties)) {
    const role = roleOfKey(key);
    if (role !== null) found.push({ role, value });
  }
  return found;
}

/** Whether a note's props say created later than modified (`addedDates.js` `createdNotAfterModified` mends it). */
function createdLater(dates) {
  const at = (role) => Date.parse(String(dates.find((date) => date.role === role && typeof date.value === "string")?.value ?? ""));
  const created = at("created");
  const modified = at("modified");
  return Number.isFinite(created) && Number.isFinite(modified) && created > modified;
}

/** A cheap first cut in SQL before each note's props are read: any props naming a date key's word. */
const MENTIONS = "(f.props LIKE '%created%' OR f.props LIKE '%modified%' OR f.props LIKE '%updated%')";

/**
 * @param {{sql: object, key: string, notes: Function, current: Function, catchUp: Function, parsed: Function, stale: Function, read: Function}} facts
 *   `facts.js`'s own helpers over the same object, and its SQL for a row's note key.
 */
export function dateFactAsks({ sql, key, notes, current, catchUp, parsed, stale, read }) {
  sql.exec("CREATE TABLE IF NOT EXISTS ws_date_zone (id INTEGER PRIMARY KEY CHECK (id = 1), zone TEXT NOT NULL, at INTEGER NOT NULL)");
  /** Whether any note's facts have been built. A save does not rebuild them (`dates`). */
  const factsBuilt = () => all(sql.exec("SELECT 1 AS n FROM ws_facts LIMIT 1")).length > 0;
  /** The owner's zone, kept here so a save does not ask the control plane again for ten minutes. */
  function rememberedZone(now = Date.now()) {
    const row = all(sql.exec("SELECT zone, at FROM ws_date_zone WHERE id = 1"))[0];
    if (!row || typeof row.zone !== "string" || !Number.isFinite(Number(row.at))) return null;
    if (now - Number(row.at) > TIME_ZONE_TTL_MS || now - Number(row.at) < -60_000) return null;
    return row.zone;
  }
  /** The workspace's date format by name, from notes the reader may see; null when none has a readable date. */
  function styleFor(sees) {
    const rows = all(
      sql.exec(
        `SELECT r.path AS path, f.props AS props FROM ws_facts f JOIN ws_rows r ON ${key} = f.key
         WHERE r.gone = 0 AND r.kind = 'file' AND ${MENTIONS} ORDER BY r.at DESC LIMIT ?`,
        STYLE_SAMPLE,
      ),
    );
    const values = [];
    for (const row of rows) {
      if (!sees(row.path)) continue;
      for (const { value } of datesIn(row.props)) if (typeof value === "string" && value !== "") values.push(value);
    }
    return commonStyle(values);
  }

  /** A live note row's clocks: `{created, saved}`. */
  function clocks(path) {
    const row = all(sql.exec("SELECT created, uploaded, at FROM ws_rows WHERE path = ? AND gone = 0 AND kind = 'file' ORDER BY id LIMIT 1", path))[0];
    if (!row) return null;
    return { created: finite(row.created), saved: finite(row.uploaded) ?? finite(row.at) };
  }

  return {
    dates({ path, clocksOnly = false }, sees) {
      if (typeof path !== "string" || path === "" || path.length > PATH_LENGTH) return { served: true, dates: { created: null, saved: null, style: null } };
      // A read's header lines (`notes/addedDates.js` `dateHeaderLines`): the note's clocks alone, no format scan.
      if (clocksOnly === true) {
        const own = sees(path) ? clocks(path) : null;
        return { served: true, dates: { created: own?.created ?? null, saved: own?.saved ?? null, style: null } };
      }
      // Facts already built: the format is read from them. Catching up every stale note, and deleting orphan facts,
      // scanned the whole tree on every save (production, 2026-11-17: `obj:ws.facts` median 237 ms). A workspace
      // whose facts have never been built still catches up once, so the format is learned.
      if (!factsBuilt()) catchUp(notes(), STYLE_CATCH_UP);
      const style = styleFor(sees);
      // Judged before the row is read, so a path the reader may not see answers what a missing one does.
      const own = sees(path) ? clocks(path) : null;
      const zone = rememberedZone();
      return { served: true, dates: { created: own?.created ?? null, saved: own?.saved ?? null, style, ...(zone === null ? {} : { zone }) } };
    },

    /** Remember the owner's zone (`notes/dateStamp.js`), so the next save reads it here. */
    rememberZone({ zone }) {
      if (typeof zone !== "string" || !ZONE.test(zone)) return { served: true };
      sql.exec(
        "INSERT INTO ws_date_zone (id, zone, at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET zone = excluded.zone, at = excluded.at",
        zone,
        Date.now(),
      );
      return { served: true };
    },

    dateGaps({ after = null, limit = DATE_GAPS_PAGE, missing = false }, sees) {
      const start = typeof after === "string" && after.length <= PATH_LENGTH ? after : "";
      const size = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, DATE_GAPS_PAGE) : DATE_GAPS_PAGE;
      const byPath = current();
      if (byPath === null) return NOT_SERVED;
      const paths = [...byPath.keys()].filter((path) => path > start).sort();
      const gaps = [];
      let next = null;
      for (const path of paths) {
        if (gaps.length === size) {
          next = gaps.at(-1).path;
          break;
        }
        const note = byPath.get(path);
        if (stale(note)) read(note);
        if (!parsed(note) || !sees(path)) continue;
        const row = all(sql.exec("SELECT props FROM ws_facts WHERE key = ?", note.key))[0];
        const dates = datesIn(row?.props);
        const lacking = missing === true && addsDatesAt(path) && (!["created", "modified"].every((role) => dates.some((date) => date.role === role)) || createdLater(dates));
        if (!lacking && !dates.some(({ value }) => isEmpty(value))) continue;
        gaps.push({ path, ...clocks(path) });
      }
      return { served: true, gaps, next, style: styleFor(sees) };
    },
  };
}
