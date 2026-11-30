/**
 * TEX'S CHATS EVER, AS COUNTS (Dev2, 2026-11-28: "staff chat counts"; tex_dev `tex_stats`). The text counts reach back
 * only as far as Analytics Engine keeps them, so the totals come from the control plane's own rows:
 *
 * - `groups`: every group chat Tex has been in (`textGroups`, one row per chat, kept after it goes quiet);
 * - `linkedPeople`: the accounts with a number on the list that may text Tex 1:1 (`phoneLinks`), the closest thing
 *   to "1:1 chats ever" the rows hold: a person who linked a number may not have texted yet.
 *
 * Counts only, never an id, a hash or a number. Read by the gateway route after its developer check
 * (the Lab, now in the Tex repository).
 */

import { v } from "convex/values";
import { internalQuery } from "./lib/rowWatch/mutations";

export const totals = internalQuery({
  args: {},
  returns: v.object({ groups: v.number(), linkedPeople: v.number() }),
  handler: async (ctx) => {
    let groups = 0;
    for await (const _row of ctx.db.query("textGroups")) groups += 1;
    const people = new Set<string>();
    for await (const row of ctx.db.query("phoneLinks")) people.add(row.userId);
    return { groups, linkedPeople: people.size };
  },
});
