/**
 * The store options that send a console store's note texts to the workspace's object, where its notes live there
 * (`apps/mcp/src/store/workspaceRouting.js`), as the gateway's own stores do. Every store this deployment builds over
 * a workspace's notes takes them (`__tests__/consoleRouting.test.ts` holds every builder to it), so nothing written
 * here lands in the bucket alone once a workspace's home is its object.
 *
 * A bucket workspace gets nothing back, and its store is the bucket's as before.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { R2Store } from "../../../../mcp/src/store/r2.js";
import { texBucket } from "../../../../mcp/src/texStore/wire.js";
import { doorStub, callWithStub } from "./objectDoor";

type Home = "bucket" | "dual" | "object";

export type ConsoleWorkspaceRouting = {
  home: Home;
  /** Background projection alone. The workspace's index covers all visibility tiers. */
  indexKeys?: (paths: string[]) => Promise<unknown>;
  /** The fully copied object's own permission-checked rows, on the same door as its texts. */
  lookupRows?: (fields: Record<string, unknown>) => Promise<unknown>;
  /**
   * The binding with its workspace and home on it, as the factory reads them (`workspaceId`, `notesHome`,
   * `notesBackfilledAt`). The console's credential names no workspace of its own, and the factory routes nothing for
   * a binding without one: until 2026-11-02 every note the app made or saved in an object-home workspace went to the
   * bucket alone, where the gateway never reads it, so a new note opened read-only in the app.
   */
  credential: <C extends object>(credential: C) => C & { workspaceId?: string; notesHome?: Home; notesBackfilledAt?: number };
  /** The factory's `workspaceStore` option, or absent for a bucket workspace. */
  options: { workspaceStore?: (workspaceId: string) => { bodies: unknown; links?: Record<string, unknown>; collab?: { create?: (fields: Record<string, unknown>) => Promise<unknown>; createLinked?: (fields: Record<string, unknown>) => Promise<unknown>; replace?: (fields: Record<string, unknown>) => Promise<unknown> } } | null };
};

/** Where this workspace's note texts live now, and the store options that follow it. */
export async function consoleWorkspaceRouting(
  ctx: ActionCtx,
  workspaceId: Id<"workspaces">,
  { links = false, cell = false, ...options }: NonNullable<Parameters<typeof doorStub>[2]> & { links?: boolean; cell?: boolean } = {},
): Promise<ConsoleWorkspaceRouting> {
  const { home, backfilledAt } = (await ctx.runQuery(internal.functions.workspaceObjectsRows.notesOf, { workspaceId })) as {
    home: Home;
    backfilledAt: number | null;
  };
  if (home === "bucket") return { home, credential: (credential) => credential, options: {} };
  const stub = doorStub(ctx, workspaceId, options);
  // A workspace whose notes live in its object, built where the gateway cannot be reached, must not write the
  // bucket alone: refused rather than built.
  if (stub === null) throw new Error("this workspace's notes live in its object, and this deployment cannot reach it");
  const bodies = new R2Store(texBucket(stub));
  // Row lookups and linked note creation use the same door as the note bodies
  // (`apps/mcp/src/workspaceStore/linkedCreate.js`, SUPA-416). The same door answers the object's move log for the
  // one operation that follows links from it (`lib/nodes/movedLinks.ts`).
  const call = callWithStub(stub);
  const collab = {
    // A new note's bytes and row in one call, the same op the gateway's save reaches (`workspaceStore/createNote.js`):
    // it checks the object's own rows, so a create cannot adopt a second row at a name the object already holds.
    create: (fields: Record<string, unknown>) => call("ws.create", { ...fields, workspaceId }),
    createLinked: (fields: Record<string, unknown>) => call("ws.createLinked", { ...fields, workspaceId }),
    // A form still needs the console's response-file handling. Its cell edit
    // must use the same conditional replacement as the gateway.
    ...(cell ? { replace: (fields: Record<string, unknown>) => call("ws.collab.replace", fields) } : {}),
  };
  const linkCalls = links
    ? { links: Object.fromEntries(["waiting", "live", "settle", "save", "expire"].map((name) => [name, async (fields?: Record<string, unknown>) => await call(`ws.links.${name}`, fields)])) }
    : {};
  return {
    home,
    ...(home === "object" && backfilledAt !== null
      ? {
        lookupRows: (fields: Record<string, unknown>) => call("ws.rows.lookup", fields),
        indexKeys: (paths: string[]) => call("ws.rows.indexKeys", { paths }),
      }
      : {}),
    credential: (credential) => ({
      ...credential,
      workspaceId,
      notesHome: home,
      // Read as the gateway reads: once the object holds everything, a key it lacks is not fetched from the bucket.
      ...(backfilledAt === null ? {} : { notesBackfilledAt: backfilledAt }),
    }),
    options: { workspaceStore: (id: string) => (id === workspaceId ? { bodies, collab, ...linkCalls } : null) },
  };
}
