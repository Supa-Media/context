/**
 * Sends the pinned workspace's object its access set now, so it holds every chat home's key by its words
 * (`lib/nodes/accessSet.ts` `chatHomeKeys`) without waiting for the next access change (2026-11-20, Dev2: no note
 * save needs Convex). The object places a new note in a home from that map (`apps/mcp/src/workspaceStore/
 * lookupMiss.js` `texHomeOwner`). Run after each deploy (`deploy-convex.yml`); a new home's own access row pushes
 * the set with its words in the same mutation (`lib/textGroupHome.ts` `makeChatHome`), so nothing else needs it.
 *
 * With `workspaceId`, queues the same access push for that workspace instead: the access parity run's `resync`
 * (`workspaceObjectAccessParity.ts`), for an object that holds no access set or an older one (SUPA-93 step 1). With
 * `above` as well, Convex's access set is first taken again at one version up (`refreshSnapshot`): for an object
 * holding a set at a version it minted itself that renders other rules, which it never replaces at that version
 * (`accessRows.js` `put`; the mirror now goes above in that case, `objectAccessMirror.ts` `settleVersion`).
 *
 * Answers only whether a push was queued: no words, keys or ids leave.
 */

import { v } from "convex/values";
import { internalMutation, flushRowChanges } from "./lib/rowWatch/mutations";
import type { WorkspaceChange } from "./lib/rowWatch/watch";
import { sealedPin } from "./lib/textGroupHome";
import { refreshSnapshot } from "./lib/nodes/accessBackfill";

export const push = internalMutation({
  args: { workspaceId: v.optional(v.id("workspaces")), above: v.optional(v.boolean()) },
  returns: v.object({ queued: v.boolean() }),
  handler: async (ctx, { workspaceId, above }) => {
    const pinned = workspaceId ?? (await sealedPin(ctx));
    if (pinned === null) return { queued: false };
    if (workspaceId !== undefined && above === true) await refreshSnapshot(ctx, workspaceId);
    const change: WorkspaceChange = { nodeIds: new Set(), access: true, narrows: false, binding: false, born: new Set(), bornPaths: new Set(), goneObjectIds: new Set() };
    await flushRowChanges(ctx, new Map([[pinned, change]]), workspaceId === undefined ? "chatHomesPush" : "workspaceObjectAccessParity");
    return { queued: true };
  },
});
