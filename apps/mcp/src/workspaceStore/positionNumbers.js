/**
 * Permanent position numbers (`pos-N`, SUPA-281), handed out by the workspace's own object: two asks at once are
 * answered one after the other, with no await between a read and its write. The counter is the `pos` row of
 * `ws_project_ids`, a table named before it held more than project ids; it stays there so no number is lost.
 */

import { positionNumber } from "../organization/positionIds.js";
import { POSITIONS_ROOT, positionSlugOf } from "../organization/positionPaths.js";
import { atomicCounters } from "./atomicCounters.js";
import { notePropertiesOf } from "./noteProperties.js";

// Only the notes under these two folders, by the index on the folded path (`rows.js`): never every note, and an archive
// in any letter case, as `held` reads it.
const UNDER = "AND ((lower(r.path) > ? AND lower(r.path) < ?) OR (lower(r.path) > ? AND lower(r.path) < ?))";
const RANGES = [POSITIONS_ROOT, `archive/${POSITIONS_ROOT}`].flatMap((root) => [`${root}/`, `${root}0`]);

/** @param {{sql: object, notes: Function, stale: Function, parsed: Function, read: Function}} facts `facts.js`'s own helpers. */
export function positionNumberAsks({ sql, notes, stale, parsed, read }) {
  const counters = atomicCounters(sql);
  const propertiesOf = notePropertiesOf({ sql, stale, parsed, read });

  /** Every position note, live or archived (a retired position keeps its number), with the `pos-N` it holds. */
  function* held() {
    for (const [path, note] of notes(UNDER, ...RANGES)) {
      if (!positionSlugOf(path.replace(/^archive\//i, ""))) continue;
      const id = positionNumber(propertiesOf(note)?.pos);
      if (id !== null) yield [path, id];
    }
  }

  return {
    /** `{ask: "positionNext"}` → `{n}`: the next position number, above every one written and every one handed out before. */
    positionNext() {
      let top = 0;
      for (const [, id] of held()) top = Math.max(top, Number(id.slice(4)));
      return { served: true, n: counters.next("pos", top) };
    },

    /** `{ask: "positionHeld", id, path}` → `{held}`: whether a position note other than `path` holds `id`. */
    positionHeld({ id, path } = {}) {
      const asked = positionNumber(id);
      if (asked === null) return { served: true, held: false };
      const n = Number(asked.slice(4));
      let own = false;
      for (const [other, number] of held()) {
        if (number !== asked) continue;
        if (other !== path) return { served: true, held: true };
        own = true;
      }
      if (own) return { served: true, held: false };
      // Taken when the counter already handed it out (a stamp in flight); otherwise reserved on the spot (the counter
      // moves up to it), so a hand-typed number and a counter ask racing for one number never both get it. No await
      // between the statements: atomic in the object.
      return { served: true, held: !counters.claim("pos", n) };
    },
  };
}
