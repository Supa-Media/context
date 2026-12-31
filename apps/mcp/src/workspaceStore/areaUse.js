/**
 * `{ask: "areaUse"}`: how much of Areas this workspace uses, in numbers and nothing else, so it can be decided which
 * workspaces keep the app on (SUPA-553, `scripts/area-use-census.mjs`, the only caller). Having an Areas folder is not
 * using the app, so what was done with it is counted. No path, name or word of a note is answered. Goes with the count.
 */

import areaLines from "../../../../packages/shared/src/areaLines.cjs";
import { hasTable } from "./hasTable.js";

const { list } = areaLines;
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const says = (value) => list(value).length > 0;

/** @param {{sql: any, notesUnder: Function, propertiesOf: Function, areasRoot: () => string | null, now?: () => number}} parts */
export function areaUseAsk({ sql, notesUnder, propertiesOf, areasRoot, now = Date.now }) {
  return {
    /**
     * `{served, folder, areas, owned, measured, routines, sent, unread}`: whether there is an Areas folder; the folders in
     * it with an `about.md`, how many of those name an owner, and how many a goal or a metric; its routines, and how many
     * of them last went to a bot in the last 30 days; and the `about.md`s that couldn't be read.
     */
    areaUse() {
      const root = areasRoot();
      const found = { served: true, folder: root !== null, areas: 0, owned: 0, measured: 0, routines: 0, sent: 0, unread: 0 };
      if (root === null) return found;
      for (const [path, note] of notesUnder([root])) {
        // The folder's own note is the page, not an area; the cards of bots and people are no areas either.
        if (!path.endsWith("/about.md") || path === `${root}/about.md` || /^(?:bots|people)\//.test(path.slice(root.length + 1))) continue;
        found.areas += 1;
        const props = propertiesOf(note);
        if (props === null) found.unread += 1;
        else {
          if (says(props.owner)) found.owned += 1;
          if (says(props.metric) || says(props.metrics) || says(props.target)) found.measured += 1;
        }
      }
      if (hasTable(sql, "ws_area_routines")) {
        const row = sql.exec(
          "SELECT COUNT(*) AS routines, COALESCE(SUM(last_outcome = 'sent' AND last_at >= ?), 0) AS sent FROM ws_area_routines WHERE path >= ? AND path < ?",
          now() - WINDOW_MS, `${root}/`, `${root}0`,
        ).toArray()[0];
        found.routines = Number(row.routines);
        found.sent = Number(row.sent);
      }
      return found;
    },
  };
}
