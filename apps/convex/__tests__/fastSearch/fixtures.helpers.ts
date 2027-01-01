/** Rows naming a workspace's old search database, for the tests beside this file. */

import type { Doc, Id } from "../../_generated/dataModel";
import {
  createUser,
  createWorkspace,
  type TestConvex,
} from "../fixtures.helpers";
import { FAST_SEARCH_GENERATION } from "../../functions/lib/fastSearch";

export async function context(t: TestConvex, slug: string) {
  const owner = await createUser(t, `${slug}-owner@example.com`);
  const workspaceId = await createWorkspace(t, owner, slug);
  return { owner, workspaceId };
}

export async function bindingRow(
  t: TestConvex,
  workspaceId: Id<"workspaces">,
): Promise<Doc<"searchIndexes"> | null> {
  return await t.run(
    async (ctx) =>
      await ctx.db
        .query("searchIndexes")
        .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
        .unique(),
  );
}

/** A workspace document, for the pure-function checks. */
export function workspaceDoc(kind: "personal" | "shared" = "personal") {
  return { kind } as Doc<"workspaces">;
}

export function bindingDoc(
  fields: Partial<Doc<"searchIndexes">>,
): Doc<"searchIndexes"> {
  return {
    generation: FAST_SEARCH_GENERATION,
    optedIn: true,
    status: "ready",
    ...fields,
  } as Doc<"searchIndexes">;
}



/** A row whose database exists, as the old setup left it. */
export async function seedRow(t: TestConvex, workspaceId: Id<"workspaces">, fields: Partial<Doc<"searchIndexes">> = {}) {
  await t.run(async (ctx) => {
    await ctx.db.insert("searchIndexes", {
      workspaceId,
      generation: FAST_SEARCH_GENERATION,
      optedIn: true,
      optedInAt: 1,
      status: "ready",
      databaseId: "db-storage",
      createdAt: 1,
      updatedAt: 1,
      ...fields,
    });
  });
}
