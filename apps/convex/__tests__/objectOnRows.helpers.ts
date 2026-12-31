/**
 * The object's `trash` and `move` (`functions/lib/nodes/objectMoves.ts`) as the test rows see them, with the object's own
 * version check, for a suite whose worlds have no workspace object. `nodes/objectMoves.test.ts` runs the same two calls
 * against a real one.
 *
 *     vi.mock("../functions/lib/nodes/objectMoves", async () => await import("./objectOnRows.helpers"));
 */

import type { Id } from "../_generated/dataModel";
import { FileOpError, notFound } from "../functions/lib/fileOps/errors";
import type { ObjectMoves } from "../functions/lib/fileOps/moving";
import { nodeAt } from "../functions/lib/nodes/paths";
import type { TestConvex } from "./fixtures.helpers";
import { moveRows, trashRows } from "./rowEdits.helpers";

let world: TestConvex | null = null;

/** Whose rows the moves are made on from here on. */
export const objectOnRowsOf = (t: TestConvex) => {
  world = t;
};

function onRows(t: TestConvex, workspaceId: Id<"workspaces">): ObjectMoves {
  const current = async (path: string, expectedEtag?: string) => {
    const row = await t.run((ctx) => nodeAt(ctx.db, workspaceId, path));
    if (row === null || row.goneAt !== undefined) throw notFound();
    if (expectedEtag !== undefined && row.etag !== expectedEtag) {
      throw new FileOpError("CONFLICT", "That note changed somewhere else after this was asked for.", row.etag);
    }
  };
  return {
    async trash({ path, expectedEtag }) {
      await current(path, expectedEtag);
      return { from: path, to: await trashRows(t, workspaceId, path), paths: [path] };
    },
    async move({ from, to, expectedEtag }) {
      await current(from, expectedEtag);
      await moveRows(t, workspaceId, from, to);
      return { from, to, paths: [to] };
    },
  };
}

export function attachObjectMoves(_ctx: unknown, args: { workspaceId: Id<"workspaces">; operation?: { kind: string }; actorUserId?: string }, store: object): void {
  if (world === null) throw new Error("objectOnRowsOf was not called");
  const t = world;
  const { workspaceId } = args;
  const landing = args.operation?.kind === "contextMoveImport";
  if (args.operation !== undefined && args.actorUserId === undefined) throw new Error("the real object shows nothing to nobody: name who asks");
  const keepPrivate = async (paths: string[]) => {
    // Loaded here: it reaches the module this one stands in for, and loading both at once would wait for ever.
    const { setAccessRow } = await import("../functions/lib/nodes/setAccess");
    for (const path of paths) {
      await t.run(async (ctx) => {
        if ((await nodeAt(ctx.db, workspaceId, path)) !== null) return;
        const answer = await setAccessRow(ctx, { workspaceId, path, base: "private", kind: "file", actor: { userId: (await ctx.db.get(workspaceId))!.createdBy, role: "owner" } });
        if (!answer.ok) throw new FileOpError("PRIVACY_MANIFEST_BUSY", "The notes could not be kept private where they are going, so nothing was moved. Try again.");
      });
    }
  };
  Object.defineProperty(store, landing ? "narrowArrivals" : "objectMoves", { value: landing ? keepPrivate : onRows(t, workspaceId), enumerable: false, configurable: true });
}
