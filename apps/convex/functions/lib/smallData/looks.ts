/**
 * A workspace's folder icons and emoji names, asked of its object, which owns them
 * (`apps/mcp/src/workspaceStore/looksRows.js`; `docs/decisions/app-and-console/looks-in-objects.md`).
 *
 * The rows Convex held until 2027-01-02 (`folderIcons`, `customEmoji`) are carried there the first time anything asks,
 * and by the cron for a workspace nobody opens. After that no caller reads them, and nothing here writes them but the
 * import that ends before a carry (`importing.ts`).
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { consoleWorkspaceClient, type WorkspaceObjectClient } from "../workspaceObjects/door";

type Ctx = Pick<ActionCtx, "runQuery" | "runMutation" | "runAction">;
export type Looks = { icons: Record<string, string>; emoji: Record<string, string> };
type Held = { carried: false } | ({ carried: true; version: number; filed: number } & Looks);
type Changed = { carried: boolean; owed?: boolean };
export type LooksChange =
  | { kind: "icon"; path: string; icon: string | null }
  | { kind: "moved"; moves: Array<{ from: string; to: string }> }
  | { kind: "dropped"; path: string }
  | { kind: "emoji"; name: string; leaf: string | null };

const NONE: Looks = { icons: {}, emoji: {} };

/** The object, as the looks' caller. Null where this deployment cannot reach the gateway. */
export const looksClient = (ctx: Ctx, workspaceId: Id<"workspaces">): WorkspaceObjectClient | null =>
  consoleWorkspaceClient(ctx as ActionCtx, workspaceId, { caller: "looks" });

/** What Convex still holds for a workspace whose object has not been given it. */
const rowsOf = async (ctx: Ctx, workspaceId: Id<"workspaces">) => (await ctx.runQuery(internal.functions.smallData.snapshot, { workspaceId })).looks;

/**
 * Bring Convex's rows to the object. The bucket's own files are imported first where they never were, so a carry holds
 * everything there is. Answers whether the object has them now: a workspace with no storage yet has nowhere to bring them from or to,
 * and one whose bucket could not be read is asked again next time.
 */
export async function carryLooks(ctx: Ctx, workspaceId: Id<"workspaces">, client: WorkspaceObjectClient): Promise<boolean> {
  let rows = await rowsOf(ctx, workspaceId);
  if (!rows.imported) {
    await ctx.runAction(internal.functions.files.runFileOperation, { workspaceId, scope: "private", operation: { kind: "nodesSmallData" } }).catch(() => {});
    rows = await rowsOf(ctx, workspaceId);
    if (!rows.imported) return false;
  }
  const answer = (await client.looks.carry({
    icons: Object.fromEntries(rows.icons.map(({ path, icon }) => [path, icon])),
    emoji: Object.fromEntries(rows.emoji.map(({ name, leaf }) => [name, leaf])),
  })) as { carried: boolean };
  if (answer.carried) await ctx.runMutation(internal.functions.smallData.request, { workspaceId, looksCarried: true });
  return answer.carried;
}

/** Every icon and emoji name. Unfiltered: an icon's path may name a folder the reader cannot see. */
export async function looksOf(ctx: Ctx, workspaceId: Id<"workspaces">): Promise<Looks> {
  const client = looksClient(ctx, workspaceId);
  if (client === null) return NONE;
  let held = (await client.looks.get()) as Held;
  if (!held.carried && (await carryLooks(ctx, workspaceId, client))) held = (await client.looks.get()) as Held;
  return held.carried ? { icons: held.icons, emoji: held.emoji } : NONE;
}

/**
 * One change, and the icons' file in the bucket written behind it by the one place that opens the bucket
 * (`sync.ts`). Throws where the object could not keep it, so nobody is told it was saved.
 */
export async function changeLooks(ctx: Ctx & Pick<ActionCtx, "scheduler">, workspaceId: Id<"workspaces">, change: LooksChange): Promise<void> {
  const client = looksClient(ctx, workspaceId);
  if (client === null) throw new Error("the workspace's object cannot be reached");
  let answer = (await client.looks.change(change)) as Changed;
  if (!answer.carried && (await carryLooks(ctx, workspaceId, client))) answer = (await client.looks.change(change)) as Changed;
  if (!answer.carried) throw new Error("the workspace's object holds no looks yet");
  if (answer.owed !== true) return;
  await ctx.scheduler.runAfter(0, internal.functions.files.runFileOperation, { workspaceId, scope: "private", operation: { kind: "nodesSmallData" } });
}
