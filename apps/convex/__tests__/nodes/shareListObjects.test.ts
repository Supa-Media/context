/**
 * The share dialog's list read from the workspace object (`functions/nodesAccessObjects.ts`, behind
 * `files.share-cards-in-objects`). The object's answer is composed exactly as `nodesAccess.shareList` composes Convex's
 * rows, so with the flag on the same workspace gives the same list; with the flag off the object is never asked.
 *
 * The object is stood in for by `objectTreeClient`, so these tests need no gateway: each case says what the object
 * answers, and the list the owner is given is compared with the live query's on the equivalent Convex rows.
 *
 * Sabotage (run by hand, each must fail a case here): ignore the flag in `shareListFrame` (`on` forced true) → "flag
 * off" fails; drop the `behind` check in `shareListNow` → "behind" fails; pick the folder's setting over the row's own
 * in `governingOfObject` → "own setting" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import schema from "../../schema";
import { convexTest } from "convex-test";
import { modules } from "../../test.setup";
import { asUser, addMember, createWorkspace } from "../fixtures.helpers";
import { turnOnFlagFor } from "../featureFlags.helpers";
import { putOnObject, stopTreeCopy } from "../treeCopyStop.helpers";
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

const FLAG = "files.share-cards-in-objects";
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

/** Puts a setting on a row, and its grants as Convex holds them (`nodeAccess`, source `owner`). */
async function setRow(w: World, path: string, base: "private" | "team" | null, grants: Array<Partial<Doc<"nodeAccess">>>) {
  await w.t.run(async (ctx) => {
    const row = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", w.ws).eq("path", path)).unique())!;
    await ctx.db.patch(row._id, base === null ? {} : ({ access: { base } } as never));
    for (const grant of grants) {
      await ctx.db.insert("nodeAccess", {
        workspaceId: w.ws,
        nodeId: row._id,
        role: "view",
        at: 1,
        source: "owner",
        ...grant,
      } as never);
    }
  });
}

function list(w: World, who: Id<"users">, path: string) {
  return asUser(w.t, who).query(api.functions.nodesAccess.shareList, { workspaceId: w.ws, path });
}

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
  test("an object owner cannot fall back to revoked grantees in a stopped copy", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    await setRow(w, PLAN, "private", [{ granteeKind: "user", granteeUserId: w.kola, role: "edit" }]);
    expect((await list(w, w.owner, PLAN))?.grantees).toHaveLength(1);
    await putOnObject(w.t, w.ws);
    await stopTreeCopy(w.t);
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
    expect(await list(w, w.owner, PLAN)).toBeNull();
  });

  test("flag off: the answer is not served, and the object is never asked", async () => {
    const w = await world();
    await w.t.run((ctx) => ctx.db.insert("featureFlags", { flagId: FLAG, mode: "off", updatedAt: 0, updatedBy: w.owner }));
    objectState.client = clientAnswering({ served: true, row: { kind: "file" }, own: null, inherited: null });
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
    expect(objectState.asks).toBe(0);
  });

  test("flag on, own setting: the same list as the live query gives for the equivalent Convex rows", async () => {
    const w = await world();
    await setRow(w, PLAN, "private", [
      { granteeKind: "group", granteeGroupId: w.leads, role: "edit" },
      { granteeKind: "user", granteeUserId: w.kola, role: "view" },
      { granteeKind: "email", granteeEmail: w.email, role: "view" },
      { granteeKind: "members", role: "view" },
    ]);
    const live = await list(w, w.owner, PLAN);
    expect(live?.grantees.map((entry) => entry.kind)).toEqual(["group", "user", "email", "members"]);

    await turnOnFlagFor(w.t, FLAG, w.owner);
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
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: true, list: live });
    expect(objectState.asks).toBe(1);
  });

  test("flag on, a note that follows its folder: from is the folder, and the list is the folder's", async () => {
    const w = await world();
    await setRow(w, FOLDER, "team", [{ granteeKind: "user", granteeUserId: w.kola, role: "edit" }]);
    const live = await list(w, w.owner, DEEP);
    expect(live).toMatchObject({ base: null, tier: "team", from: FOLDER });

    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({
      served: true,
      row: { kind: "file" },
      own: null,
      inherited: { path: FOLDER, base: "team", grantees: [{ kind: "user", id: w.kola, role: "edit" }] },
    });
    const answer = await askNow(w, w.owner, DEEP);
    expect(answer).toEqual({ served: true, list: live });
    expect(answer.list?.from).toBe(FOLDER);
  });

  test("flag on, a folder's list with no base: the list alone is private and names the folder", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({
      served: true,
      row: { kind: "file" },
      own: null,
      inherited: { path: FOLDER, base: null, grantees: [] },
    });
    expect((await askNow(w, w.owner, PLAN)).list).toMatchObject({ base: null, tier: "private", from: FOLDER, grantees: [] });
  });

  test("flag on, nothing set above: private, from null, no grantees", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({ served: true, row: { kind: "file" }, own: null, inherited: null });
    expect((await askNow(w, w.owner, PLAN)).list).toMatchObject({ kind: "file", base: null, tier: "private", from: null, grantees: [] });
  });

  test("flag on, a non-owner: no list, and the object is not asked", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.member);
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({ served: true, row: { kind: "file" }, own: null, inherited: null });
    expect(await askNow(w, w.member, PLAN)).toEqual({ served: true, list: null });
    expect(objectState.asks).toBe(0);
  });

  test("flag on, the object does not serve: not served, so the app keeps the live query", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({ served: false });
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("flag on, the object is behind: not served", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({ served: true, behind: true, row: null });
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("flag on, the object is not reachable: not served", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = null;
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("flag on, the ask throws: not served", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = {
      shares: {
        list: async () => {
          throw new Error("down");
        },
      },
    };
    expect(await askNow(w, w.owner, PLAN)).toEqual({ served: false, list: null });
  });

  test("flag on, the row is not in the object: served, and no list", async () => {
    const w = await world();
    await turnOnFlagFor(w.t, FLAG, w.owner);
    objectState.client = clientAnswering({ served: true, row: null });
    expect(await askNow(w, w.owner, "9-none/none.md")).toEqual({ served: true, list: null });
  });
});
