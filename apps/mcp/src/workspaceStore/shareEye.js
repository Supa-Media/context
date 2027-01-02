/** What a link's reader may see, by the rules this workspace's object holds (`shareLinkOpens.js`). */

import { canSee, isPlumbing } from "../privacy/engine.js";
import { folderVisibleAtScope } from "./listing.js";
import { parsedRules } from "./parsedRules.js";

/**
 * `sees(row)` at `clearance` (`{scope, names}`), or null while no rules are held. A folder is seen where anything in it
 * is, as a listing shows it (`listing.js`): a private folder with a team note inside is the way to that note.
 */
export function eyeFor(rows, clearance) {
  const held = rows.rules("member");
  if (held === null) return null;
  const { rules, overrides } = parsedRules(held);
  return ({ path, kind }) => !isPlumbing(path) && (kind === "folder" ? folderVisibleAtScope(path, clearance, rules, overrides) : canSee(path, clearance.scope, rules, overrides, clearance.names));
}

/** What the team sees with no granted names: all a link for anyone may open. */
export const teamEye = (rows) => eyeFor(rows, { scope: "team", names: new Set() });
