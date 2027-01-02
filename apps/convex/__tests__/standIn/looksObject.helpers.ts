/**
 * The icons and emoji names a workspace's object owns, for the many test worlds with no object: the gateway's own rows
 * (`apps/mcp/src/workspaceStore/looksRows.js`) over their own SQLite, a fresh set for each backend a test opens
 * (`convexTest.testing.ts`), since workspace ids repeat from one backend to the next.
 */

import { createRequire } from "node:module";
import { workspaceLooks } from "../../../mcp/src/workspaceStore/looksRows.js";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
type Held = ReturnType<typeof workspaceLooks>;
const kept = (): Map<string, Held> => ((globalThis as { __looksObjects?: Map<string, Held> }).__looksObjects ??= new Map());

function memorySql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const rows = statement.all(...(binds as never[]));
        return { toArray: () => rows };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

/** What stands for one workspace's object. A test may look at it, or set an icon past the actions. */
export function looksObject(workspaceId: string): Held {
  const held = kept();
  if (!held.has(workspaceId)) held.set(workspaceId, workspaceLooks(memorySql()));
  return held.get(workspaceId)!;
}

/** The client's shape over it. */
export const looksStandIn = (workspaceId: string) => {
  const held = looksObject(workspaceId);
  return { looks: { get: async () => held.get(), carry: async (rows: never) => held.carry(rows), change: async (change: never) => held.change(change), filed: async (at: never) => held.filed(at) } };
};
