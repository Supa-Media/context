/**
 * A look over every lifecycle sheet, for steps that reach others now than its last save asked (SUPA-542): a person's
 * delegate changed, or a bot's card, and nothing of the project was saved to show it. Such a sheet is handed over again
 * by the next sweep, which asks and lets go (`lifecycleAsks.js`). A few sheets a check-in until every one was looked at,
 * then not again for `AGAIN_MS`.
 *
 * The log counts sheets, and names nothing of them.
 */

import { PROJECT_META } from "./lifecycleAskSchema.js";
import { READER } from "./sheetsRead.js";

const LOOKED_AT = 10;
const AGAIN_MS = 60 * 60_000;
/** Kept in a table, as an object that restarts often would never get past the first few. */
const LOOK = "steps_look_6";
const NEW = Object.freeze({ after: "", notBefore: 0, sheets: 0, moved: 0, unsure: 0 });

/**
 * `steps` is `stepsNow.js`, whose reading of a sheet tells `lifecycleAsks.js` where it reaches others.
 * @param {{db: any, steps: any, enabled: () => boolean, now: () => number}} deps
 */
export function stepsLook({ db, steps, enabled, now }) {
  let look = null;
  function lookNow() {
    if (look !== null) return look;
    db.exec(PROJECT_META);
    const held = db.exec("SELECT v FROM ws_project_meta WHERE k = ?", LOOK).toArray()[0]?.v;
    return (look = held === undefined ? NEW : { ...NEW, ...JSON.parse(held) });
  }
  function keep(next) {
    look = next;
    db.exec("INSERT INTO ws_project_meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v", LOOK, JSON.stringify(next));
  }

  return function some() {
    if (!enabled()) return;
    try {
      const { notBefore, after, ...count } = lookNow();
      if (now() < notBefore) return;
      const sheets = db.lastRead().after(READER, after, LOOKED_AT);
      for (const { note_id: noteId } of sheets) {
        const found = steps.look(noteId);
        if (found === "gone") continue;
        count.sheets += 1;
        if (found === "moved") count.moved += 1;
        if (found === "unsure") count.unsure += 1;
      }
      if (sheets.length === LOOKED_AT) return keep({ ...count, after: sheets.at(-1).note_id, notBefore: 0 });
      keep({ ...NEW, notBefore: now() + AGAIN_MS });
      console.log(JSON.stringify({ event: "lifecycle_steps_looked", ...count }));
    } catch (error) {
      look = { ...NEW, notBefore: now() + AGAIN_MS };
      console.log(JSON.stringify({ event: "lifecycle_look_failed", error: String(error?.name ?? "Error") }));
    }
  };
}
