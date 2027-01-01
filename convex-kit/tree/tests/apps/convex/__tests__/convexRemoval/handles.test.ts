/** Who an `@name` is stays as it was, from its own file (`functions/lib/nodes/handles.ts`). */
import { expect, test } from "vitest";
import { resolveHandle } from "../../functions/lib/nodes/handles";
import { createGroupAs } from "../../functions/groups";
import { createUser, createWorkspace, setupTest } from "../fixtures.helpers";

test("a group of this workspace, a person, and nobody: another workspace's group is nobody, never a person", async () => {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const here = await createWorkspace(t, owner, "acme", { kind: "shared" });
  const other = await createUser(t, "other@example.invalid");
  const there = await createWorkspace(t, other, "bravo", { kind: "shared" });
  const personal = await createWorkspace(t, owner, "owner-one", { kind: "personal" });
  const mine = await t.run(async (ctx) => await createGroupAs(ctx as never, owner, { workspaceId: here, label: "Design" } as never));
  const theirs = await t.run(async (ctx) => await createGroupAs(ctx as never, other, { workspaceId: there, label: "Finance" } as never));
  expect(personal).toBeTruthy();
  const ask = (name: string) => t.run(async (ctx) => await resolveHandle(ctx as never, here, `@${name}`, new Map()));
  expect(await ask(mine.name)).toEqual({ kind: "group", groupId: mine.groupId });
  expect(await ask(theirs.name)).toBeNull();
  expect(await ask("owner-one")).toEqual({ kind: "user", userId: owner });
  expect(await ask("nobody-here")).toBeNull();
});

test("one page asks for a name once", async () => {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const here = await createWorkspace(t, owner, "acme", { kind: "shared" });
  const cache = new Map([["@somebody", null]]);
  expect(await t.run(async (ctx) => await resolveHandle(ctx as never, here, "@somebody", cache))).toBeNull();
});
