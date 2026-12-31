/**
 * What Organization adds to orienting in an area, handed to `area.js` so it imports none of it: a seat's delegate, a bot's
 * place in the chart, the rules in effect and where Tex sits. With nothing handed in (`WITHOUT_ORG`) an area still names
 * its owner, its modes, its metric and its work (`docs/decisions/app-and-console/areas-apart.md`).
 */

import { POLICIES_ROOTS } from "../organization/policyPaths.js";
import { seatNames } from "../tools/notes/personSeat.js";
import { folderEntries, objectLists } from "../tree/level.js";
import { authorityPreview } from "./authorityPreview.js";
import { visibleEntries } from "./entries.js";
import { botsNamed, orgGuideSection } from "./orgGuide.js";
import { isVisibleTextFile } from "./survey.js";
import { texSeatLine } from "./texSeat.js";

export const AREA_ORG = {
  /** The folders its answer reads beside the areas': the policies. */
  folders: POLICIES_ROOTS,
  /** Each person owner's delegate seat, by handle (`personSeat.js`). */
  seatNames,
  /** The approval rules in effect for an area, or null. */
  authorityPreview,
  /** A bot's place in the published org chart and the house rules, read now (`orgGuide.js`); "" with no chart. */
  guide: async (store, holder, { entries, since, scope, sees }) => await orgGuideSection(store, { bots: await botsNamed(store, holder), who: holder, entries, since, scope, sees }),
  /** Where Tex sits. */
  texSeatLine,
};

/**
 * The policy notes this reader sees, for a check-in to name one changed since: each folder is its own small ask of the
 * workspace's object, with no flag, because `orient` over MCP is handed no session flags and so never has
 * `treeEntriesUnder` there. Null where only the whole tree could answer, which a check-in never reads.
 */
export function policyReader(store, scope, rules, overrides) {
  if (objectLists(store)) {
    return async () => (await Promise.all(POLICIES_ROOTS.map((root) => folderEntries(store, root)))).flat().filter(({ key }) => isVisibleTextFile(key, scope, rules, overrides));
  }
  return typeof store?.treeEntriesUnder === "function" ? () => visibleEntries(store, scope, rules, overrides, POLICIES_ROOTS) : null;
}
