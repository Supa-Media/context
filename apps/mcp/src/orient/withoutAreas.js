/**
 * What `orient` says of areas when no Areas app is here, or its owner has it off (`apps/parts.js`): no area, and everything else a bot is told
 * as it was, its place in the organization, the other bots and the mail filed for them.
 */

import areaRoutines from "../../../../packages/shared/src/areaRoutines.cjs";
import { areasRootOf } from "../tools/notes/botCards.js";
import { toolError, toolText } from "../tools/results.js";
import { visibleEntries } from "./entries.js";
import { filedLines } from "./mailThreads.js";
import { botsState, otherBotsSection } from "./otherBots.js";
import { isVisibleTextFile } from "./survey.js";

const NO_MAP = "This workspace's map cannot be read just now; try again shortly.";

/** The Areas folder, only for the cards written inside it, as they first were. */
const rootHere = (store) => areasRootOf(store).catch(() => "areas");
const botEntries = (store, scope, rules, overrides, root, more = []) => visibleEntries(store, scope, rules, overrides, [root, areaRoutines.botsHome(root), ...more]);

export const WITHOUT_AREAS = {
  areaAnswer: async () => toolError("invalid: Areas is off here, so there are no areas to orient in. An owner can turn it on under Settings → Apps."),

  areaSeatsSection: async () => "",

  async holderAnswer(store, scope, rules, overrides, holder, { since, org }) {
    const root = await rootHere(store);
    const entries = await botEntries(store, scope, rules, overrides, root, org.folders);
    if (entries === null) return toolError(NO_MAP);
    const person = String(holder).trim().startsWith("@");
    const place = person ? "" : await org.guide(store, holder, { entries, since, scope, sees: (path) => isVisibleTextFile(path, scope, rules, overrides) });
    const bots = person ? "" : await otherBotsSection(store, entries, root, holder, new Map(), await botsState(store));
    return toolText([`# ${holder}\n\nAreas is off here, so nobody holds an area.`, place, bots].filter(Boolean).join("\n\n"));
  },

  async rosterAnswer(store, scope, rules, overrides, org) {
    const root = await rootHere(store);
    const entries = await botEntries(store, scope, rules, overrides, root);
    if (entries === null) return toolError(NO_MAP);
    const tex = await org.texSeatLine(store, scope, rules, overrides);
    const bots = await otherBotsSection(store, entries, root, null, new Map(), await botsState(store));
    return toolText([tex, (await filedLines(store)).join("\n"), bots].filter(Boolean).join("\n\n"));
  },
};
