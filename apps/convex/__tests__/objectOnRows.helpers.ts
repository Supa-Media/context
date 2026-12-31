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

export function attachObjectMoves(_ctx: unknown, args: { workspaceId: Id<"workspaces"> }, store: object): void {
  if (world === null) throw new Error("objectOnRowsOf was not called");
  Object.defineProperty(store, "objectMoves", { value: onRows(world, args.workspaceId), enumerable: false, configurable: true });
}
