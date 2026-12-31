/**
 * The share dialog's list read from the workspace object (`functions/nodesAccessObjects.ts`). The object's answer is
 * the only source of the list.
 *
 * The object is stood in for by `objectTreeClient`, so these tests need no gateway: each case says what the object
 * answers, and the list the owner is given is checked against it.
 *
 * Sabotage (run by hand, each must fail a case here): drop the `behind` check in `shareListNow` → "behind" fails; pick
 * the folder's setting over the row's own in `governingOfObject` → "own setting" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { convexTest } from "convex-test";
import { modules } from "../../test.setup";
import { asUser, addMember, createWorkspace } from "../fixtures.helpers";
import { parentRows } from "./treeRows.helpers";

const objectState = vi.hoisted(() => ({
  client: null as null | { shares: { list: (args: { path: string }) => Promise<unknown> } },
  asks: 0,
}));

vi.mock("../../functions/lib/nodes/objectTreeStore", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../functions/lib/nodes/objectTreeStore")>();
  return {
    ...real,
    objectTreeClient: async () => {
      objectState.asks += 1;
      return objectState.client;
    },
  };
});

const makeTest = () => convexTest(schema, modules);
type T = ReturnType<typeof makeTest>;

async function person(t: T, email: string, name?: string): Promise<Id<"users">> {
  return await t.run(async (ctx) => await ctx.db.insert("users", { email, name, emailVerificationTime: Date.now() } as never));
}

const FOLDER = "1-projects";
const PLAN = "1-projects/plan.md";
const DEEP = "1-projects/launch/budget.md";

async function world() {
  const t = makeTest();
  const owner = await person(t, "owner@example.test", "Owner");
  const member = await person(t, "member@example.test", "Mel");
  const kola = await person(t, "kola@example.test", "Kola");
  const stranger = await person(t, "stranger@example.test", "Stranger");
  const ownerB = await person(t, "ownerb@example.test");
  const ws = await createWorkspace(t, owner, "acme", { kind: "shared", displayName: "Acme" });
  await addMember(t, ws, member, "member", owner);
  await addMember(t, ws, kola, "member", owner);
  await createWorkspace(t, ownerB, "globex", { kind: "shared", displayName: "Globex" });
  const leads = (await asUser(t, owner).mutation(api.functions.groups.createGroup, { workspaceId: ws, label: "leads" })).groupId;
  await asUser(t, owner).mutation(api.functions.groups.addGroupMember, { workspaceId: ws, groupId: leads, userId: member });
  await t.run(async (ctx) => {
    await ctx.db.insert("nodeMigration", { paused: false, accessSource: "rows", updatedAt: 1 });
    for (const path of [FOLDER, PLAN, "1-projects/launch", DEEP]) {
      await ctx.db.insert("nodes", {
        workspaceId: ws,
        path,
        name: path.slice(path.lastIndexOf("/") + 1),
        kind: path.endsWith(".md") ? "file" : "folder",
        observedAt: 1,
      });
    }
    await parentRows(ctx, ws);
  });
  return { t, ws, owner, member, kola, stranger, ownerB, leads, email: "pat@example.test" };
}
type World = Awaited<ReturnType<typeof world>>;

function askNow(w: World, who: Id<"users">, path: string) {
  return asUser(w.t, who).action(api.functions.nodesAccessObjects.shareListNow, { workspaceId: w.ws, path });
}

function clientAnswering(answer: unknown) {
  return { shares: { list: async () => answer } };
}

afterEach(() => {
  objectState.client = null;
  objectState.asks = 0;
});

describe("the share list from the workspace object", () => {

  test("own setting: the list, with who each entry is", async () => {
    const w = await world();
    objectState.client = clientAnswering({
      served: true,
      row: { kind: "file" },
      own: {
        base: "private",
        grantees: [
          { kind: "group", id: w.leads, role: "edit" },
          { kind: "user", id: w.kola, role: "view" },
          { kind: "email", id: w.email, role: "view" },
          { kind: "members", id: "members", role: "view" },
        ],
      },
      inherited: null,
    });
    expect(await askNow(w, w.owner, PLAN)).toMatchObject({
      served: true,
      list: {
        kind: "file",
        base: "private",
        tier: "private",
        from: null,
        grantees: [
          { kind: "group", groupId: w.leads, name: "acme-leads", label: "leads", count: 1, role: "edit" },
          { kind: "user", userId: w.kola, label: "Kola", detail: "kola@example.test", member: true, role: "view" },
          { kind: "email", email: w.email, role: "view" },
          { kind: "members", count: 3, role: "view" },
        ],
      },
    });
    expect(objectState.asks).toBe(1);
  });

  test("a note that follows its folder: from is the folder, and the list is the folder's", async () => {
    const w = await world();
    objectState.client = clientAnswering({
      served: true,
      row: { kind: "file" },
      own: null,
      inherited: { path: FOLDER, base: "team", grantees: [{ kind: "user", id: w.kola, role: "edit" }] },
    });
    const answer = await askNow(w, w.owner, DEEP);
    expect(answer).toMatchObject({
      served: true,
      list: { base: null, tier: "team", from: FOLDER, grantees: [{ kind: "user", userId: w.kola, member: true, role: "edit" }] },
    });
  });

  test("a folder's list with no base: the list alone is private and names the folder", async () => {
    const w = await world();
    objectState.client = clientAnswering({
      served: true,
      row: { kind: "file" },
      own: null,
      inherited: { path: FOLDER, base: null, grantees: [] },
    });
    expect((await askNow(w, w.owner, PLAN)).list).toMatchObject({ base: null, tier: "private", from: FOLDER, grantees: [] });
  });

  test("nothing set above: private, from null, no grantees", async () => {
    const w = await world();
    objectState.client = clientAnswering({ served: true, row: { kind: "file" }, own: null, inherited: null });
    expect((await askNow(w, w.owner, PLAN)).list).toMatchObject({ kind: "file", base: null, tier: "private", from: null, grantees: [] });
  });

  test("someone outside is shown by their name, or by the @handle they hold, never by their address", async () => {
    const w = await world();
    objectState.client = clientAnswering({
      served: true,
      row: { kind: "file" },
      own: { base: "private", grantees: [{ kind: "user", id: w.stranger, role: "view" }] },
      inherited: null,
    });
    expect((await askNow(w, w.owner, PLAN)).list?.grantees).toEqual([{ kind: "user", userId: w.stranger, label: "Stranger", member: false, role: "view" }]);
    await createWorkspace(w.t, w.stranger, "stran", { kind: "personal" });
    expect((await askNow(w, w.owner, PLAN)).list?.grantees).toEqual([{ kind: "user", userId: w.stranger, label: "@stran", member: false, role: "view" }]);
  });

  test("the domains that let people join are listed, switched-off ones are not", async () => {
    const w = await world();
    await w.t.run(async (ctx) => {
      await ctx.db.insert("workspaceDomains", { workspaceId: w.ws, domain: "acme.example", role: "member", enabled: true, addedBy: w.owner, addedAt: 1 } as never);
      await ctx.db.insert("workspaceDomains", { workspaceId: w.ws, domain: "old.example", role: "member", enabled: false, addedBy: w.owner, addedAt: 1 } as never);
    });
    objectState.client = clientAnswering({ served: true, row: { kind: "file" }, own: null, inherited: null });
    expect((await askNow(w, w.owner, PLAN)).list?.domains).toEqual(["acme.example"]);
  });

  test("a non-owner, another workspace's owner included: no list, and the object is not asked", async () => {
    const w = await world();
    objectState.client = clientAnswering({ served: true, row: { kind: "file" }, own: null, inherited: null });
    expect(await askNow(w, w.member, PLAN)).toEqual({ served: true, list: null });
    expect(await askNow(w, w.ownerB, PLAN)).toEqual({ served: true, list: null });
    expect(objectState.asks).toBe(0);
  });

  test("the object does not serve: not served", async () => {
    const w = await world();
    objectState.client = clientAnswering({ served: false });
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("the object is behind: not served", async () => {
    const w = await world();
    objectState.client = clientAnswering({ served: true, behind: true, row: null });
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("the object is not reachable: not served", async () => {
    const w = await world();
    objectState.client = null;
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("the ask throws: not served", async () => {
    const w = await world();
    objectState.client = {
      shares: {
        list: async () => {
          throw new Error("down");
        },
      },
    };
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("the row is not in the object: served, and no list", async () => {
    const w = await world();
    objectState.client = clientAnswering({ served: true, row: null });
    expect(await askNow(w, w.owner, "9-none/none.md")).toEqual({ served: true, list: null });
  });
});
