/**
 * Shared with me's titles from the workspace object (`functions/sharedTitles.ts`): the shares
 * say which notes may be titled, each by its id, and the object says what each is now, read at the note's current text.
 *
 * Every value here is obviously fake. This repository is public.
 *
 * Sabotage (temporary local edits, reverted): `titlesIn` keeping a title by its path alone → "a note that later took a
 * shared note's path" fails; `neverOpens` as `isPlumbing` → "a group chat's sealed home" fails; `grantReported`
 * answering what was named → "reported by ids" fails.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import { asUser, createUser, createWorkspace, setupTest, type TestConvex } from "./fixtures.helpers";
import { besideShares } from "../functions/lib/shares/objectGrants";

/** What each workspace object holds, by workspace and path; a workspace absent here has no object reading. */
const objects = vi.hoisted(() => ({ props: new Map<string, Map<string, string | null>>(), asked: [] as string[], serves: true, ids: new Map<string, string>(), places: new Map<string, string>() }));
const idOf = (path: string) => objects.ids.get(path) ?? `id:${path}`;
vi.mock("../functions/lib/nodes/objectFacts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../functions/lib/nodes/objectFacts")>();
  return {
    ...real,
    objectPathOf: async (_ctx: unknown, _workspaceId: string, noteId: string) => objects.places.get(noteId) ?? null,
    objectFactRows: async (_ctx: unknown, workspaceId: string) => {
      const held = objects.props.get(workspaceId);
      if (held === undefined) return null;
      return async (request: { ask: string; paths?: string[] }) => {
        objects.asked.push(...(request.paths ?? []));
        if (!objects.serves) return { served: false };
        const paths = (request.paths ?? []).filter((path) => held.has(path));
        return { served: true, props: paths.map((path) => ({ path, version: "o", sealed: held.get(path) === null, noteId: idOf(path), props: held.get(path) })) };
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
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  door.answers.clear();
  door.calls = [];
  objects.props.clear();
  objects.ids.clear();
  objects.places.clear();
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
    for (const share of await ctx.db.query("noteShares").collect()) await ctx.db.patch(share._id, { entryNoteId: `id:${share.entryPath}` });
  });
  objects.props.set(anaOwn, new Map([
    ["1-projects/plan.md", heading("Launch week plan")],
    ["2-areas/comp/review.md", heading("Pay review")],
  ]));
  return { ana, lk, anaOwn };
}

describe("Shared with me's titles from the workspace object", () => {
  test("each shared note's title is read from the object, at the note's current text", async () => {
    const t = setupTest();
    const { lk, anaOwn } = await world(t);
    const titles = await asUser(t, lk).action(api.functions.sharedTitles.now, {});
    expect(titles).toHaveLength(2);
    expect(titles).toEqual(expect.arrayContaining([
      { workspaceId: anaOwn, entryPath: "1-projects/plan.md", title: "Launch week plan" },
      { workspaceId: anaOwn, entryPath: "2-areas/comp/review.md", title: "Pay review" },
    ]));
    const combined = await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true });
    expect(combined).toMatchObject({ items: expect.arrayContaining([expect.objectContaining({
      workspaceId: anaOwn, entryPath: "1-projects/plan.md", title: "Launch week plan",
    })]) });
  });

  test("a note that moved since it was shared is titled where it is now, under the path its share lists", async () => {
    const t = setupTest();
    const { lk, anaOwn } = await world(t);
    objects.props.set(anaOwn, new Map([["1-projects/moved.md", heading("Moved plan")]]));
    objects.ids.set("1-projects/moved.md", "id:1-projects/plan.md");
    objects.places.set("id:1-projects/plan.md", "1-projects/moved.md");
    expect(await asUser(t, lk).action(api.functions.sharedTitles.now, {})).toEqual([{ workspaceId: anaOwn, entryPath: "1-projects/plan.md", title: "Moved plan" }]);
  });

  test("a note that later took a shared note's path is never titled: nobody shared it", async () => {
    const t = setupTest();
    const { lk } = await world(t);
    objects.ids.set("2-areas/comp/review.md", "somebody-elses-note");
    const titles = await asUser(t, lk).action(api.functions.sharedTitles.now, {});
    expect(JSON.stringify(titles)).not.toContain("Pay review");
    expect(JSON.stringify(await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true }))).not.toContain("Pay review");
  });

  test("a shared note in a group chat's sealed home is never titled, by its listed path or the one it moved to", async () => {
    const t = setupTest();
    const { lk, anaOwn } = await world(t);
    objects.props.set(anaOwn, new Map([["tex/groups/playbook.md", heading("Sealed words")], ["1-projects/plan.md", null]]));
    objects.places.set("id:1-projects/plan.md", "tex/groups/playbook.md");
    objects.ids.set("tex/groups/playbook.md", "id:1-projects/plan.md");
    objects.ids.set("1-projects/plan.md", "another");
    expect(await asUser(t, lk).action(api.functions.sharedTitles.now, {})).toEqual([]);
    await t.run(async (ctx) => {
      for (const share of await ctx.db.query("noteShares").collect()) await ctx.db.patch(share._id, { entryPath: "tex/groups/playbook.md", entryNoteId: "id:1-projects/plan.md" });
    });
    expect(await asUser(t, lk).action(api.functions.sharedTitles.now, {})).toEqual([]);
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
 * no workspace" fails; the note-id filter dropped → "a file with no note id" fails.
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

  test("a share wins over a grant on the same note", async () => {
    const { t, lk, ana, anaOwn } = await shared();
    await asUser(t, ana).mutation(api.functions.shares.createShare, { workspaceId: anaOwn, path: "1-projects/new.md", recipient: "@lk" });
    const { items } = (await asUser(t, lk).action(api.functions.sharedTitles.now, { list: true })) as Answer;
    expect(items?.map((item) => [item.kind, item.entryPath])).toEqual([["share", "1-projects/new.md"], ["grant", "1-projects/trip"]]);
    // By the note's id too, when the share still lists the path it had.
    const held = (items ?? []).map((item) => ({ ...item, kind: "grant", noteId: "abc123", entryPath: "1-projects/new.md" })) as never;
    expect(besideShares(held, [], [{ workspaceId: anaOwn, noteId: "abc123" }])).toEqual([]);
  });

  test("a grant the objects say the reader holds is reported by ids and its giver blocked; any other is not", async () => {
    const { t, lk, ana, anaOwn, club } = await shared();
    vi.stubEnv("FEEDBACK_SENTRY_DSN", "https://0123456789abcdef0123456789abcdef@o1.ingest.example.invalid/42");
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: { body: Uint8Array }) => { sent.push(new TextDecoder().decode(new Uint8Array(init.body))); return new Response("{}", { status: 200 }); });
    const report = (workspaceId: string, noteId: string, n: number) => asUser(t, lk).action(api.functions.reports.submitReport, { clientReportId: n.toString(16).padStart(24, "0"), target: { kind: "grant", workspaceId, noteId }, reason: "harassment", alsoBlock: true });
    const blocks = () => t.run(async (ctx) => (await ctx.db.query("userBlocks").collect()).map((row) => row.blockedId));
    // Not listed for the reader, another workspace's, and no workspace at all.
    for (const [n, [workspaceId, noteId]] of [[anaOwn, "o_4"], [club, "abc123"], ["nowhere", "abc123"]].entries()) await report(workspaceId, noteId, n);
    for (const body of sent) expect(body).toContain('"resolved":"no"');
    expect(await blocks()).toEqual([]);
    await report(anaOwn, "abc123", 9);
    expect(sent[3]).toContain('"resolved":"yes"');
    expect(sent[3]).toContain(`"personId":"${ana}"`);
    expect(sent[3]).not.toContain("1-projects/new.md");
    expect(sent[3]).not.toContain("Trip budget");
    expect(await blocks()).toEqual([ana]);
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
