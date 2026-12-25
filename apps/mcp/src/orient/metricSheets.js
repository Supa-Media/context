/**
 * What an ask for metric readings needs before its first sheet: the metric notes, the sheets their sources link, and
 * every sheet's path. Worked out by one function in two places: the workspace's object, which answers all of it in one
 * call (`workspaceStore/metricsLookup.js`), and the gateway (`live/metricsRoute.js`), which judges it again.
 */

import { factProps } from "../tree/facts.js";
import { canSee } from "../privacy/engine.js";
import { keptSheetOf, metricInputs } from "./areaMetrics.js";

/** A metric's own note: `<data>/metrics/<name>.md`. */
const METRIC_NOTE = /^(.+)\/metrics\/[^/]+\.md$/;

/**
 * For the metric notes among `paths` this reader may see: `notes` (`{note: {path, properties}, dataFolder}`),
 * `metricInputs`' `links`, `sheets` and `columns`, and `named`, each path a sheet may be read from, seen ones only.
 * `null` where the store does not serve the notes' props; a read that failed is thrown.
 */
export async function metricSheets(store, scope, rules, overrides, paths, groups) {
  const sees = (path) => canSee(path, scope, rules, overrides, groups);
  const seen = paths.filter((path) => METRIC_NOTE.test(path) && sees(path));
  const props = seen.length === 0 ? new Map() : await factProps(store, seen, { throws: true });
  if (props === null) return null;
  const notes = [];
  for (const path of seen) {
    const properties = props.get(path)?.props?.properties;
    if (properties && typeof properties === "object") notes.push({ note: { path, properties }, dataFolder: METRIC_NOTE.exec(path)[1] });
  }
  const inputs = await metricInputs(store, scope, rules, overrides, notes, { groups });
  const named = [...new Set([...inputs.sheets.values()].flat().concat(notes.map(({ note }) => keptSheetOf(note.path))))].filter(sees);
  return { notes, ...inputs, named };
}
