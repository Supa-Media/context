/**
 * Who gave each grant and when, across both halves (SUPA-93, `docs/decisions/storage-and-credentials/
 * privacy-from-the-object.md`, the Shared with me entry, point 10): Convex's access set into a workspace object's own
 * rows (`accessRows.js`), a list change decided there (`accessWrite.js`), and its record back into Convex
 * (`objectAccessMirror.access`). Both sides must hold the same giver and date for every grant.
 *
 * Sabotage, confirmed to fail here: the object's record sent bare, `given` not taken by the mirror, and
 * `writeRowAccess` giving every grant this change's giver and date.
 */

import { createRequire } from "node:module";
import { expect, test } from "vitest";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { refreshSnapshot } from "../functions/lib/nodes/accessBackfill";
import type { ObjectAccessSet } from "../functions/lib/nodes/accessSet";
import { workspaceRows } from "../../mcp/src/workspaceStore/rows.js";
import { workspaceAccess } from "../../mcp/src/workspaceStore/accessRows.js";
import { writeAccess } from "../../mcp/src/workspaceStore/accessWrite.js";
import { PLAN, grantsOn, rowIdOf, world } from "./objectAccessMirror.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...(binds as never[]));
        return { toArray: () => all };
      }
      statement.run(...(binds as never[]));
      return { toArray: () => [] };
    },
  };
}

test("a list change made in the object leaves both sides with the same giver and date for every grant", async () => {
  const w = await world();
  const rowId = await rowIdOf(w.t, w.ws, PLAN);
  const second = await w.t.run(async (ctx) => {
    const id = (await ctx.db.insert("users", { email: "second@example.test", emailVerificationTime: 1 } as never)) as Id<"users">;
    const grant = { workspaceId: w.ws, nodeId: rowId as Id<"nodes">, granteeKind: "email" as const, role: "view" as const, grantedBy: w.owner, source: "owner" as const };
    await ctx.db.insert("nodeAccess", { ...grant, granteeEmail: "kept@example.test", at: 11 });
    await ctx.db.insert("nodeAccess", { ...grant, granteeEmail: "raised@example.test", at: 12 });
    await refreshSnapshot(ctx, w.ws);
    return id;
  });
  const setNow = async () => (await w.t.query(internal.functions.nodesPrivacy.accessSet, { workspaceId: w.ws })) as ObjectAccessSet;

  const sql = durableSql();
  const rows = workspaceRows(sql as never);
  const access = workspaceAccess(sql as never);
  rows.put([{ id: rowId, path: PLAN, kind: "file", at: 1 }] as never);
  const sent = await setNow();
  expect(sent.dated).toBe(true);
  expect(access.put(sent as never)).toMatchObject({ kept: true });
  // Judged by its own set, as after a push whose rules it rendered equal.
  access.mint(sent.version);

  const now = 5_000;
  const wrote = writeAccess({ rows, access, now } as never, {
    path: PLAN,
    mode: "add",
    grantees: [
      { kind: "email", id: "raised@example.test", role: "edit" },
      { kind: "email", id: "added@example.test", role: "view" },
    ],
    actor: { role: "owner", userId: second },
    workspaceKind: "shared",
  } as never) as unknown as { answer: unknown; change: { record: never; objectAt: number } };
  expect(wrote.answer).toMatchObject({ ok: true });
  const answer = await w.t.mutation(internal.functions.objectAccessMirror.access, { workspaceId: w.ws, objectAt: wrote.change.objectAt, record: wrote.change.record });
  expect(answer).toEqual({ applied: true });

  const inConvex = (await grantsOn(w.t, w.ws, PLAN)).map((grant) => [grant.granteeEmail, grant.role, grant.grantedBy, grant.at]).sort();
  const inObject = (access.set() as unknown as ObjectAccessSet).rows[0].grantees.map((grantee) => [grantee.id, grantee.role, grantee.grantedBy, grantee.grantedAt]).sort();
  expect(inConvex).toEqual([
    ["added@example.test", "view", second, now],
    ["kept@example.test", "view", w.owner, 11],
    ["raised@example.test", "edit", second, now],
  ]);
  expect(inObject).toEqual(inConvex);

  // And the set Convex would send next says the same, at the version the object minted.
  const next = await setNow();
  expect(next.version).toBe(access.version());
  expect(next.rows[0].grantees.map((grantee) => [grantee.id, grantee.role, grantee.grantedBy, grantee.grantedAt]).sort()).toEqual(inObject);
});
