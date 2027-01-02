/**
 * A person's grants pile up (nothing sweeps a revoked row), so a mint reads one client's live rows by index and never
 * the whole pile. That read was the largest named line of Context's database charge on 2027-01-01.
 *
 * Sabotage record (temporary local edit, reverted): `liveGrantsForClient` put back on `by_workspace_user` fails the
 * first; the texting mint put back on its own read fails the second.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";

import schema from "../schema";
import { liveGrantsForClient } from "../functions/lib/grants/liveForClient";

const modules = import.meta.glob("../**/*.*s");

describe("one client's live grants", () => {
  test("come without the revoked ones, another client's or another person's, oldest first", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert("users", {});
      const other = await ctx.db.insert("users", {});
      const workspaceId = await ctx.db.insert("workspaces", { kind: "personal", displayName: "A", slug: "a", structureTemplate: "para", createdBy: userId, createdAt: 1, updatedAt: 1 } as never);
      const grant = async (fields: object) =>
        await ctx.db.insert("oauthGrants", { workspaceId, userId, clientId: "context_texts", scopes: [], status: "active", hashedRefreshToken: "h", createdAt: 1, ...fields } as never);
      const first = await grant({});
      await grant({ status: "revoked" });
      await grant({ clientId: "someone_else" });
      await grant({ userId: other });
      const second = await grant({});
      const found = await liveGrantsForClient(ctx as never, { workspaceId, userId, clientId: "context_texts" });
      expect(found.map((row) => row._id)).toEqual([first, second]);
    });
  });

  test("are how every mint looks: only a connections list walks a person's whole pile", () => {
    const root = join(import.meta.dirname, "../functions");
    const walkers = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts"))
      .filter((file) => /query\("oauthGrants"\)\s*\.withIndex\("by_workspace_user",|grants\.withIndex\("by_workspace_user",/.test(readFileSync(join(root, file), "utf8")));
    expect(walkers).toEqual(["lib/grants/newestFirst.ts"]);
  });
});
