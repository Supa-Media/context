/**
 * The access a new workspace's object opens with (`functions/lib/nodes/firstAccess.ts`): no setting anywhere, the chat
 * homes sealed, and rules the object itself renders from it, without which it would not let itself write access.
 *
 * Sabotage (temporary local edits, reverted): `withSealedChats` left out → "the object renders the same rules" fails;
 * `accounts` always true → "only the pinned workspace" fails.
 */

import { createRequire } from "node:module";
import { afterEach, expect, test, vi } from "vitest";
import { CHAT_HOMES_FOLDER, PINNED_CONTEXT_SLUG } from "@context/shared";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import type { FirstAccess } from "../../functions/lib/nodes/firstAccess";
import { SEALED } from "../../functions/lib/privacy";
import * as object from "../../../mcp/src/workspaceStore/accessRows.js";
import { workspaceRows } from "../../../mcp/src/workspaceStore/rows.js";
import { addMember, asUser, createUser, createWorkspace, setupTest, type TestConvex } from "../fixtures.helpers";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");

/** The object's SQL: `exec` runs a query and reads its rows back. */
function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query: string, ...binds: unknown[]) {
      const statement = db.prepare(query);
      if (!/^\s*SELECT/i.test(query)) statement.run(...(binds as never[]));
      const all = /^\s*SELECT/i.test(query) ? statement.all(...(binds as never[])) : [];
      return { toArray: () => all };
    },
  };
}

const firstOf = async (t: TestConvex, workspaceId: Id<"workspaces">) => (await t.query(internal.functions.nodesPrivacy.accessSet, { workspaceId })) as FirstAccess;

afterEach(() => vi.unstubAllEnvs());

test("the object renders the same rules: everything private and the chat homes sealed, for the pinned workspace and any other", async () => {
  // The pinned workspace is vouched for only by staff.
  vi.stubEnv("ADMIN_EMAILS", "staff@example.invalid");
  const t = setupTest();
  const staff = await createUser(t, "staff@example.invalid");
  for (const slug of [PINNED_CONTEXT_SLUG, "acme"]) {
    const { rules, access } = await firstOf(t, await createWorkspace(t, staff, slug, { kind: "shared" }));
    for (const audience of ["member", "guest"] as const) {
      expect(rules[audience]).toMatchObject({ folders: [{ prefix: CHAT_HOMES_FOLDER, visibility: SEALED }], notes: [], accessVersion: 0 });
    }
    const sql = durableSql();
    workspaceRows(sql);
    const held = object.workspaceAccess(sql);
    held.put(access as never);
    expect(held.check(access as never, rules as never)).toMatchObject({ audiences: { member: { equal: true }, guest: { equal: true } } });
    expect(access.accounts, "only the pinned workspace honours accounts").toBe(slug === PINNED_CONTEXT_SLUG);
  }
});

test("settings made before there was storage go along, so a note somebody closed stays closed", async () => {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "acme", { kind: "personal" });
  const [folder, note, friend] = [crypto.randomUUID(), crypto.randomUUID(), await createUser(t, "friend@example.invalid")];
  await addMember(t, workspaceId, friend, "member", owner);
  await t.run(async (ctx) => {
    const row = { workspaceId, observedAt: 1 };
    await ctx.db.insert("nodes", { ...row, path: "tex/shared", name: "shared", kind: "folder", noteId: folder, access: { base: "team" } } as never);
    const closed = await ctx.db.insert("nodes", { ...row, path: "tex/shared/mine.md", name: "mine.md", kind: "file", noteId: note, access: { base: "private" } } as never);
    await ctx.db.insert("nodeAccess", { workspaceId, nodeId: closed, granteeKind: "user", granteeUserId: friend, role: "view", grantedBy: owner, at: 1, source: "owner" } as never);
  });
  const { rules, access } = await firstOf(t, workspaceId);
  expect(rules.member.folders).toContainEqual({ prefix: "tex/shared", visibility: "team" });
  expect(rules.member.notes).toEqual([{ path: "tex/shared/mine.md", visibility: `@#${note}` }]);
  const sql = durableSql();
  workspaceRows(sql);
  const held = object.workspaceAccess(sql);
  held.put(access as never);
  expect(held.check(access as never, rules as never)).toMatchObject({ audiences: { member: { equal: true }, guest: { equal: true } } });
});

/** Sabotage: send `settingRowsOf`'s rows as they are, in `firstAccess`. */
test("a grant to somebody who is not a member any more does not go along, from the rows or their snapshot", async () => {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const workspaceId = await createWorkspace(t, owner, "acme", { kind: "shared" });
  const [friend, left] = [await createUser(t, "friend@example.invalid"), await createUser(t, "left@example.invalid")];
  for (const userId of [friend, left]) await addMember(t, workspaceId, userId, "member", owner);
  const [both, only, closed] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await t.run(async (ctx) => {
    const add = async (name: string, noteId: string, access: object | undefined, people: string[]) => {
      const nodeId = await ctx.db.insert("nodes", { workspaceId, observedAt: 1, path: name, name, kind: "file", noteId, access } as never);
      for (const granteeUserId of people) await ctx.db.insert("nodeAccess", { workspaceId, nodeId, granteeKind: "user", granteeUserId, role: "edit", grantedBy: owner, at: 1, source: "owner" } as never);
    };
    await add("both.md", both, undefined, [friend, left]);
    await add("only.md", only, undefined, [left]);
    await add("closed.md", closed, { base: "private" }, [left]);
  });
  await asUser(t, owner).mutation(api.functions.workspaces.removeMember, { workspaceId, userId: left });
  const judge = async () => {
    const { rules, access } = await firstOf(t, workspaceId);
    expect(JSON.stringify({ rules, access })).not.toContain(left);
    expect(access.rows.map((row) => [row.path, row.base ?? null, row.grantees.map((grantee) => grantee.id)])).toEqual([["both.md", null, [friend]], ["closed.md", "private", []], ["only.md", "private", []]]);
  };
  await judge();
  await t.run(async (ctx) => await ctx.db.insert("nodeAccessState", {
    workspaceId, version: 1, orphans: [], snapshotGranters: true, snapshotDates: true,
    snapshot: [
      { path: "both.md", noteId: both, kind: "file", grantees: [friend, left].map((id) => ({ kind: "user", id, role: "edit" })) },
      { path: "closed.md", noteId: closed, kind: "file", base: "private", grantees: [{ kind: "user", id: left, role: "edit" }] },
      { path: "only.md", noteId: only, kind: "file", grantees: [{ kind: "user", id: left, role: "edit" }] },
    ],
  } as never));
  await judge();
});

test("the object's chat homes folder is the control plane's", () => {
  expect(object.CHAT_HOMES_FOLDER).toBe(CHAT_HOMES_FOLDER);
});
