/**
 * The two parts of laying a first layout that belong to a workspace on its object (`../../workspaceObjectsMove.ts`):
 * waiting until a new workspace's object answers for it, and the access its first folders start with, which the object
 * keeps. `../../nodesPrivacy.ts` `scaffoldFolderDefaults` does the second on a deployment with no gateway.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { accessRowFingerprint } from "@context/shared/src/accessRowFingerprint.cjs";
import { objectFirstHooks } from "../../../../mcp/src/store/objectLookup.js";
import type { ConsoleIdLayoutHooks } from "../noteIds/consoleLayer";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { INDEX_KEY } from "./store";

const TRIES = 40;
const WAIT_MS = 400;
/** No new look starts after this long, however slow each one was. */
const WAIT_MAX_MS = 20_000;
/** The try at which this stops waiting for the run `storage.applyBinding` scheduled and starts one. */
const START_OWN = 6;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Whether `workspaceId`'s notes live in its object, once that object answers for them. Throws when it does not come to. */
export async function onItsObject(ctx: ActionCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  if ((await ctx.runQuery(internal.functions.workspaceObjectsRows.homeOf, { workspaceId })) !== "object") return false;
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "scaffold" });
  const giveUpAt = Date.now() + WAIT_MAX_MS;
  for (let attempt = 0; client !== null && attempt < TRIES && Date.now() < giveUpAt; attempt += 1) {
    if (attempt > 0) await pause(WAIT_MS);
    if (attempt === START_OWN) await ctx.runAction(internal.functions.workspaceObjectsMove.advance, { workspaceId });
    try {
      if (((await client.state()) as { home?: string }).home === "object") return true;
    } catch {
      // Not reached this time: asked again.
    }
  }
  throw new ObjectNotOpen();
}

/** A new workspace whose object does not answer for it yet. The layout is laid once it does (`../../provisioning.ts`). */
export class ObjectNotOpen extends Error {
  constructor() {
    super("This workspace is still being set up. Try again in a moment.");
  }
}

/**
 * The id layer's hooks for a layout laid in the object: a name is found and kept there, and Convex holds no row of it.
 * A note starts private; `firstAccessInObject` opens what a shared workspace shares. `behind`, the control plane's own,
 * takes only what the object leaves to it: a gateway not yet updated beside this one takes no first folder.
 */
export function objectLayoutHooks(ctx: ActionCtx, workspaceId: Id<"workspaces">, kind: "personal" | "shared", behind: ConsoleIdLayoutHooks): ConsoleIdLayoutHooks {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "scaffold" });
  const reader = { client, home: "object", scope: "private", names: [], workspaceId, workspaceKind: kind };
  const hooks = objectFirstHooks(behind, reader) as ConsoleIdLayoutHooks;
  return {
    ...hooks,
    adopt: async (note) => {
      const answer = (await client?.write.adopt({ ...note, tier: "private", workspaceKind: kind, firstLayout: true })) as { adopted?: boolean; reason?: string } | undefined;
      if (answer?.adopted === true) return { adopted: true, taken: null };
      // Another run of the same layout made it first: this one finds it on its next look.
      if (answer?.reason === "taken") return { adopted: false, taken: null };
      console.warn(JSON.stringify({ event: "scaffold_adopt_deferred", workspaceId, reason: answer?.reason ?? null }));
      return await behind.adopt(note);
    },
  };
}

export interface FirstAccess {
  kind: "personal" | "shared";
  folders: string[];
  /** Whether the front page is a new one too. */
  index: boolean;
  fresh: boolean;
}

/**
 * Gives a new layout's folders their first access in the object: `team` in a shared workspace, with its front page, and
 * `private` in a personal one. A folder somebody has already decided is left alone. `fresh`: the meetings folder a new
 * personal workspace starts with is made too.
 */
export async function firstAccessInObject(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  options: FirstAccess,
): Promise<void> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "scaffold" });
  if (client === null) throw new Error("the workspace object cannot be reached");
  const base = options.kind === "shared" ? "team" : "private";
  // Whoever settled a row first is kept: written only while the row still carries nothing.
  const untouched = accessRowFingerprint(null, []);
  const settle = async (path: string, kind: "file" | "folder") => {
    const answer = (await client.write.access({ path, kind, base, expectedRow: untouched, workspaceKind: options.kind, actor: { role: "owner" } })) as { ok?: boolean; code?: string };
    if (answer.ok !== true && answer.code !== "CONFLICT") throw new Error(`first access: ${answer.code ?? "refused"}`);
  };
  for (const folder of options.folders) await settle(folder, "folder");
  // The front page is the first thing a member's client reads, and no folder's access reaches it.
  if (options.kind === "shared" && options.index) await settle(INDEX_KEY, "file");
  if (options.fresh && (await ctx.runMutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, meetings(workspaceId, true)))?.ok === true) {
    const made = (await client.write.meetingMonths({ dryRun: false, configured: false })) as { ok?: boolean };
    if (made.ok === true) await ctx.runMutation(internal.functions.nodesPrivacy.scaffoldFolderDefaults, meetings(workspaceId, false));
  }
}

/** `first`: whether this is the layout that makes the meetings folder; after it, the folder is the workspace's. */
const meetings = (workspaceId: Id<"workspaces">, first: boolean) => ({
  workspaceId,
  kind: "personal" as const,
  folders: [],
  attempt: 0,
  meetingMonths: { dryRun: false, publish: !first, ...(first ? { first } : {}) },
});
