/**
 * Shared with me's titles from the workspace object (`functions/sharedTitles.ts`): the list's own rules decide which
 * titles may be told, and the object says what each is now, read at the note's current text.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * Sabotage (temporary local edits, reverted): `sharedNoteTitle` naming a note in `asks` before `titleMayShow` → "a
 * note the recipient may no longer read is never asked about" fails: the object is asked, and its heading answered.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { nodeAt as treeNodeAt } from "../functions/lib/nodes/paths";
import { withObjectGrants } from "../functions/lib/shares/objectGrants";
import { parentRows } from "./nodes/treeRows.helpers";

/** What each workspace object holds, by workspace and path; a workspace absent here has no object reading. */
const objects = vi.hoisted(() => ({ props: new Map<string, Map<string, string | null>>(), asked: [] as string[], serves: true }));
vi.mock("../functions/lib/nodes/objectFacts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../functions/lib/nodes/objectFacts")>();
  return {
    ...real,
    objectFactRows: async (_ctx: unknown, workspaceId: string) => {
      const held = objects.props.get(workspaceId);
      if (held === undefined) return null;
      return async (request: { ask: string; paths?: string[] }) => {
        objects.asked.push(...(request.paths ?? []));
        if (!objects.serves) return { served: false };
        const paths = (request.paths ?? []).filter((path) => held.has(path));
        return { served: true, props: paths.map((path) => ({ path, version: "o", sealed: held.get(path) === null, props: held.get(path) })) };
      };
    },
  };
});

/** What each workspace's object answers through the door, by workspace and call; a call it lacks fails as a down object does. */
const door = vi.hoisted(() => ({ answers: new Map<string, Record<string, unknown>>(), calls: [] as { workspaceId: string; op: string; fields: Record<string, unknown> }[] }));
vi.mock("../functions/lib/rowWatch/objectDoor", async (importOriginal) => {
  const real = await importOriginal<typeof import("../functions/lib/rowWatch/objectDoor")>();
  return {
    ...real,
    objectDoor: (_ctx: unknown, workspaceId: string) => async (op: string, fields: Record<string, unknown>) => {
      door.calls.push({ workspaceId, op, fields });
      const answer = door.answers.get(workspaceId)?.[op];
      if (answer === undefined) throw new real.ObjectUnreachable(`${op}: 503`);
      return answer;
    },
  };
});

afterEach(() => {
  door.answers.clear();
  door.calls = [];
  objects.props.clear();
  objects.asked = [];
  objects.serves = true;
});

const heading = (text: string) => JSON.stringify({ properties: {}, heading: text });

async function world(t: TestConvex) {
  const ana = await createUser(t, "ana@example.invalid");
  const lk = await createUser(t, "lk@example.invalid");
  const anaOwn = await createWorkspace(t, ana, "ana");
  await createWorkspace(t, lk, "lk");
  for (const path of ["1-projects/plan.md", "2-areas/comp/review.md"]) {
    await asUser(t, ana).mutation(api.functions.shares.createShare, { workspaceId: anaOwn, path, recipient: "@lk" });
  }
  await t.run(async (ctx) => {
    for (const path of ["1-projects/plan.md", "2-areas/comp/review.md"]) {
      // The control plane's copy is stale: the object holds the newer heading.
      await ctx.db.insert("nodes", { kind: "file", observedAt: 1, workspaceId: anaOwn, path, name: path.split("/").pop()!, props: heading("Old heading") });
    }
    for (const folder of ["1-projects", "2-areas"]) {
      if ((await treeNodeAt(ctx.db, anaOwn, folder)) === null) await ctx.db.insert("nodes", { workspaceId: anaOwn, path: folder, name: folder, kind: "folder", observedAt: 1 });
    }
    await parentRows(ctx, anaOwn);
  });
  for (const [path, base] of [["1-projects", "team"], ["2-areas", "private"]] as const) {
    const answer = await t.mutation(internal.functions.nodesAccess.setAccess, { workspaceId: anaOwn, path, base, kind: "folder", actor: { userId: ana, role: "owner" } });
    if (!answer.ok) throw new Error(`setting ${path} was refused: ${answer.code}`);
  }
  objects.props.set(anaOwn, new Map([
    ["1-projects/plan.md", heading("Launch week plan")],
    ["2-areas/comp/review.md", heading("Pay review: LK, below band")],
  ]));
  return { ana, lk, anaOwn };
}

describe("Shared with me's titles from the workspace object", () => {
  test("a title the list may tell is read from the object, at the note's current text", async () => {
    const t = setupTest();
    const { lk, anaOwn } = await world(t);
    const titles = await asUser(t, lk).action(api.functions.sharedTitles.now, {});
    expect(titles).toEqual([{ workspaceId: anaOwn, entryPath: "1-projects/plan.md", title: "Launch week plan" }]);
    const combined = await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true });
    expect(combined).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({
      workspaceId: anaOwn, entryPath: "1-projects/plan.md", title: "Launch week plan",
    })]) });
    expect(JSON.stringify(combined)).not.toContain("Pay review");
  });

  test("a note the recipient may no longer read is never asked about", async () => {
    const t = setupTest();
    const { lk } = await world(t);
    const titles = await asUser(t, lk).action(api.functions.sharedTitles.now, {});
    expect(JSON.stringify(titles)).not.toContain("Pay review");
    expect(objects.asked).not.toContain("2-areas/comp/review.md");
  });

  test("an object that does not answer leaves the list's own titles: nothing is answered", async () => {
    const t = setupTest();
    const { lk } = await world(t);
    objects.serves = false;
    expect(await asUser(t, lk).action(api.functions.sharedTitles.now, {})).toEqual([]);
  });

  test("a workspace whose notes are not in its object is not asked", async () => {
    const t = setupTest();
    const { lk } = await world(t);
    objects.props.clear();
    expect(await asUser(t, lk).action(api.functions.sharedTitles.now, {})).toEqual([]);
  });

  test("nobody else is told a title, and signing in is required", async () => {
    const t = setupTest();
    await world(t);
    const stranger = await createUser(t, "stranger@example.invalid");
    expect(await asUser(t, stranger).action(api.functions.sharedTitles.now, {})).toEqual([]);
    await expect(t.action(api.functions.sharedTitles.now, {})).rejects.toThrow();
  });
});

/**
 * Sabotage (temporary local edits, reverted): `besideShares` answering `found` whole → "a share wins" fails;
 * `orElse` rethrowing → "a workspace that does not answer" fails; `known` skipped (every told id asked) → "an id naming
 * no workspace" fails; the note-id filter dropped → "a file with no note id" fails; `withObjectGrants` keeping every
 * listed grant → "replaces Convex's copy" fails.
 */
describe("Shared with me's grants from the workspace objects", () => {
  async function shared() {
    const t = setupTest();
    const ana = await createUser(t, "ana@example.invalid");
    const lk = await createUser(t, "lk@example.invalid");
    const anaOwn = await createWorkspace(t, ana, "ana");
    const club = await createWorkspace(t, ana, "club", { kind: "shared" });
    const lkOwn = await createWorkspace(t, lk, "lk");
    door.answers.set(lkOwn, { "person.shared.find": { workspaces: [
      { workspaceId: anaOwn, at: 50, grants: [{ token: "o_1", kind: "file" }] },
      { workspaceId: anaOwn, at: 40, grants: [{ token: "o_1", kind: "file" }, { token: "o_2", kind: "folder" }] },
      { workspaceId: club, at: 30, grants: [{ token: "o_9", kind: "file" }] },
      { workspaceId: "gone", at: 20, grants: [{ token: "o_3", kind: "file" }] },
    ] } });
    door.answers.set(anaOwn, { "ws.grants.list": { served: true, items: [
      { token: "o_1", kind: "file", path: "1-projects/new.md", noteId: "abc123", sharedBy: ana, sharedAt: 70 },
      { token: "o_2", kind: "folder", path: "1-projects/trip", noteId: null, sharedBy: null, sharedAt: null },
      { token: "o_4", kind: "file", path: "1-projects/unnamed.md", noteId: null, sharedBy: ana, sharedAt: 60 },
    ] } });
    objects.props.set(anaOwn, new Map([["1-projects/new.md", heading("Trip budget")]]));
    return { t, ana, lk, anaOwn, club, lkOwn };
  }
  type Answer = { items?: Record<string, unknown>[]; found?: Record<string, unknown>[] };

  test("what was shared since access moved is listed, newest first, with its title and who shared it", async () => {
    const { t, lk, ana, anaOwn } = await shared();
    const { items } = (await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true })) as Answer;
    expect(items).toEqual([
      { kind: "grant", workspaceId: anaOwn, slug: "ana", displayName: expect.any(String), workspaceKind: "personal", noteId: "abc123", entryPath: "1-projects/new.md", itemKind: "file", sharedBy: ana, sharedByHandle: "ana", sharedByName: null, title: "Trip budget", createdAt: 70 },
      expect.objectContaining({ noteId: "o_2", entryPath: "1-projects/trip", itemKind: "folder", sharedBy: null, title: "trip", createdAt: 50 }),
    ]);
    const { found } = (await asUser(t, lk).action(api.functions.sharedTitles.now, { hidden: true })) as Answer;
    expect(found).toEqual(items);
  });

  test("the objects are asked for the signed-in person, by their id and confirmed addresses, each row once", async () => {
    const { t, lk, anaOwn, lkOwn } = await shared();
    await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true });
    expect(door.calls.find((call) => call.op === "person.shared.find")).toEqual({ workspaceId: lkOwn, op: "person.shared.find", fields: { personalWorkspaceId: lkOwn, userId: lk, emails: ["lk@example.invalid"] } });
    expect(door.calls.filter((call) => call.workspaceId === anaOwn)).toEqual([{ workspaceId: anaOwn, op: "ws.grants.list", fields: { userId: lk, emails: ["lk@example.invalid"], rows: [{ token: "o_1", kind: "file" }, { token: "o_2", kind: "folder" }] } }]);
  });

  test("an id naming no workspace is never asked, so no object is made for it", async () => {
    const { t, lk } = await shared();
    await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true });
    expect(door.calls.map((call) => call.workspaceId)).not.toContain("gone");
  });

  test("a file with no note id, which no address opens, is left out", async () => {
    const { t, lk } = await shared();
    expect(JSON.stringify(await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true }))).not.toContain("unnamed");
  });

  test("a workspace that does not answer leaves the others; the person's own object down leaves the list as it was", async () => {
    const { t, lk, club, lkOwn } = await shared();
    const answered = (await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true })) as Answer;
    expect(door.calls.map((call) => call.workspaceId)).toContain(club);
    expect(answered.items).toHaveLength(2);
    door.answers.delete(lkOwn);
    expect(await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true })).toEqual({ items: [] });
  });

  test("a share wins over a grant on the same note, and the object's row replaces Convex's copy of a grant", async () => {
    const { t, lk, ana, anaOwn } = await shared();
    await asUser(t, ana).mutation(api.functions.shares.createShare, { workspaceId: anaOwn, path: "1-projects/new.md", recipient: "@lk" });
    const { items } = (await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true })) as Answer;
    expect(items?.map((item) => [item.kind, item.entryPath])).toEqual([["share", "1-projects/new.md"], ["grant", "1-projects/trip"]]);
    const old = { kind: "grant" as const, workspaceId: anaOwn as string, noteId: "abc123", entryPath: "1-projects/old-name.md", createdAt: 1 };
    const now = { kind: "grant" as const, workspaceId: anaOwn, noteId: "abc123", entryPath: "1-projects/new.md", createdAt: 70 };
    expect(withObjectGrants([old], [now as never])).toEqual([now]);
  });

  test("somebody the reader blocked is named to the object, and a person with no workspace of their own asks none", async () => {
    const { t, lk, ana, anaOwn } = await shared();
    await t.run(async (ctx) => { await ctx.db.insert("userBlocks", { blockerId: lk, blockedId: ana, createdAt: 1 }); });
    await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true });
    expect(door.calls.find((call) => call.workspaceId === anaOwn)?.fields.blocked).toEqual([ana]);
    door.calls = [];
    const nobody = await createUser(t, "nobody@example.invalid");
    expect(await asUser(t, nobody).action(api.functions.sharedTitles.now, { list: true })).toEqual({ items: [] });
    expect(door.calls).toEqual([]);
  });
});
