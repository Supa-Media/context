/**
 * MOVES INTO FOLDERS SHARED BY A LIST (`narrowRowsForMoves` in `functions/lib/nodes/setAccess.ts`,
 * `apps/mcp/src/privacy/landing.js`), through the app's move action, read from the rows and the workspace object. The
 * object's own move is held to the same table in `apps/mcp/test/moveIntoLists.test.mjs`. Every value is fake.
 */
import { ConvexError } from "convex/values";
import { api } from "../_generated/api";
import { afterEach, expect, test, vi } from "vitest";
import { type Person, sharedFolders } from "./sharedFolders.helpers";

vi.setConfig({ testTimeout: 90_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** What the moved note is, from, to, and who can open it there. */
const TABLE: [string, string, string, Person[]][] = [
  ["held by its folder", "held/plain.md", "outside/a.md", ["owner", "guest"]],
  ["one person's by its folder's list", "just/plain.md", "outside/b.md", ["owner", "guest"]],
  ["one list's, to another", "solo/plain.md", "pair/c.md", ["owner", "ann", "ben"]],
  ["one list's, to the team's", "pair/plain.md", "open/d.md", ["owner"]],
  ["its own list", "pair/for-ann.md", "solo/e.md", ["owner", "ann"]],
  ["to a list with nobody new on it", "pair/plain.md", "just/f.md", ["owner", "ann"]],
  ["within one list", "pair/plain.md", "pair/box/g.md", ["owner", "ann", "ben"]],
  ["held by its folder, to the team's", "held/plain.md", "open/j.md", ["owner"]],
  ["to the owners' folder", "pair/plain.md", "held/h.md", ["owner"]],
  ["the team's, to a list", "open/plain.md", "client/i.md", ["owner", "ann", "guest"]],
];

test("each note an owner moves opens to its new folder's people, and stays private to owners in the team's folder", async () => {
  // A note of its own for each row, beside the one the world has there.
  const own = (from: string, n: number) => (from === "pair/for-ann.md" ? from : from.replace("plain", `note-${n}`));
  const f = await sharedFolders(Object.fromEntries(TABLE.map(([, from], n) => [own(from, n), `# Note ${n}\n`])));
  const seen: typeof TABLE = [];
  for (const [n, [what, from, to]] of TABLE.entries()) {
    await f.move("owner", own(from, n), to);
    seen.push([what, from, to, await f.openers(to)]);
  }
  expect(seen).toEqual(TABLE);
});

test("a move into a folder shared by a list leaves the row's own access as it was", async () => {
  const f = await sharedFolders();
  const accessAt = async (path: string) =>
    await f.t.run(async (ctx) => {
      const rows = await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.workspaceId).eq("path", path)).collect();
      return rows.filter((row) => row.goneAt === undefined).map((row) => row.access?.base ?? "inherits").join();
    });
  await f.move("owner", "pair/plain.md", "pair/box/a.md");
  await f.move("owner", "pair/box", "just/box");
  await f.move("owner", "open/plain.md", "pair/b.md");
  await f.move("owner", "held/plain.md", "pair/c.md");
  expect([await accessAt("just/box/a.md"), await accessAt("just/box"), await accessAt("pair/b.md"), await accessAt("pair/c.md")]).toEqual(["inherits", "inherits", "inherits", "inherits"]);
});

test("a folder: every note and subfolder inside it", async () => {
  const f = await sharedFolders();
  await f.move("owner", "held/box", "pair/moved");
  expect(await f.openers("pair/moved/item.md")).toEqual(["owner", "ann", "ben"]);
  expect(await f.openers("pair/moved/sub/deep.md")).toEqual(["owner", "ann", "ben"]);
  // Its own list goes with it.
  expect(await f.openers("pair/moved/for-ann.md")).toEqual(["owner", "ann"]);
  await f.move("owner", "pair/bundle", "open/bundle");
  expect(await f.openers("open/bundle/plain.md")).toEqual(["owner"]);
  expect(await f.openers("open/bundle/for-ann.md")).toEqual(["owner", "ann"]);
});

/** The code a refused move answers with. */
const refusal = async (move: Promise<unknown>) =>
  await move.then(
    () => "moved",
    (error: unknown) => (error instanceof ConvexError ? (error.data as { code: string }).code : String(error)),
  );

test("a folder with mixed contents, moved by an owner: every item", async () => {
  const f = await sharedFolders({ "pair/bundle/open.md": "# Open to the team\n" });
  await f.share("pair/bundle/open.md", "team");
  await f.settle();
  await f.move("owner", "pair/bundle", "client/bundle");
  expect(await f.openers("client/bundle/plain.md")).toEqual(["owner", "ann", "guest"]);
  expect(await f.openers("client/bundle/for-ann.md")).toEqual(["owner", "ann"]);
  expect(await f.openers("client/bundle/open.md")).toEqual(["owner", "ann", "ben", "cal"]);
});

test("an editor's move into a folder shared by a list they are on follows that list, whoever else is on it", async () => {
  const f = await sharedFolders();
  await f.move("ann", "just/plain.md", "pair/a.md");
  expect(await f.openers("pair/a.md")).toEqual(["owner", "ann", "ben"]);
  await f.move("ann", "open/plain.md", "client/b.md");
  expect(await f.openers("client/b.md")).toEqual(["owner", "ann", "guest"]);
  await f.move("ann", "pair/box", "client/box");
  expect(await f.openers("client/box/item.md")).toEqual(["owner", "ann", "guest"]);
  // One they aren't on is not there.
  expect(await refusal(f.move("ann", "pair/plain.md", "solo/a.md"))).toBe("FILE_NOT_FOUND");
  expect(await refusal(f.move("ann", "pair/plain.md", "held/a.md"))).toBe("FILE_NOT_FOUND");
});

test("a folder's viewer: what a move or an archive answers", async () => {
  const f = await sharedFolders({ "viewed/plain.md": "# Viewed\n", "viewed/box/item.md": "# In its box\n", "viewed-too/plain.md": "# Viewed too\n", "4-archive/old.md": "# Old\n" });
  await f.share("viewed", "private", [], ["ben"]);
  await f.share("viewed-too", "private", ["ann"], ["ben"]);
  await f.share("4-archive", "private", ["ann", "ben"]);
  await f.settle();
  const said = async (work: Promise<unknown>) => await work.then(() => "moved", (error: ConvexError<{ code: string; message: string }>) => error.data);
  const refused = { code: "MOVE_VIEW_ONLY", message: "You can't move this, because you can only view the folder it's in." };
  expect(await said(f.move("ben", "viewed/plain.md", "viewed-too/a.md"))).toMatchObject(refused);
  expect(await said(f.move("ben", "viewed/box", "viewed-too/box"))).toMatchObject(refused);
  expect(await said(f.as("ben").action(api.functions.files.archiveEntry, { workspaceId: f.workspaceId, path: "viewed/plain.md" }))).toMatchObject({
    code: "MOVE_VIEW_ONLY",
    message: "You can't archive this, because you can only view the folder it's in.",
  });
  await f.settle();
  expect(await f.openers("viewed/plain.md")).toEqual(["owner", "ben"]);
  expect(await f.openers("viewed/box/item.md")).toEqual(["owner", "ben"]);
  expect(await f.filesUnder("viewed-too")).toEqual(["viewed-too/plain.md"]);
  // Nobody new: made. And with edit there, the same move is.
  await f.move("ben", "viewed/plain.md", "viewed/box/a.md");
  expect(await f.openers("viewed/box/a.md")).toEqual(["owner", "ben"]);
  await f.share("viewed", "private", ["ben"]);
  await f.settle();
  await f.move("ben", "viewed/box/a.md", "viewed-too/a.md");
  expect(await f.openers("viewed-too/a.md")).toEqual(["owner", "ann", "ben"]);
});

test("a plain member still moves nothing", async () => {
  const f = await sharedFolders();
  await f.t.run(async (ctx) => {
    const row = (await ctx.db.query("workspaceMembers").collect()).find((one) => one.userId === f.people.ann)!;
    await ctx.db.patch(row._id, { role: "member" });
  });
  expect(await refusal(f.move("ann", "just/plain.md", "pair/a.md"))).not.toBe("moved");
  expect(await f.filesUnder("just")).toEqual(["just/plain.md"]);
});

test("an editor's move that would take the note from its own mover is refused, and nothing changes", async () => {
  const f = await sharedFolders();
  for (const [from, to] of [["pair/plain.md", "open/a.md"], ["just/plain.md", "open/b.md"], ["pair/bundle", "open/bundle"]]) {
    expect(await refusal(f.move("ann", from, to))).toBe("MOVE_NOT_ALLOWED");
  }
  expect(await f.openers("pair/plain.md")).toEqual(["owner", "ann", "ben"]);
  expect(await f.openers("just/plain.md")).toEqual(["owner", "ann"]);
  expect(await f.openers("pair/bundle/plain.md")).toEqual(["owner", "ann", "ben"]);
  expect(await f.openers("pair/bundle/for-ann.md")).toEqual(["owner", "ann"]);
  expect(await f.filesUnder("open")).toEqual(["open/for-ann.md", "open/plain.md"]);
  // One that opens to nobody new is made as before.
  await f.move("ann", "pair/for-ann.md", "open/c.md");
  expect(await f.openers("open/c.md")).toEqual(["owner", "ann"]);
});

test("a folder holding something its mover cannot see answers like the same folder with nothing hidden", async () => {
  const f = await sharedFolders({ "pair/hides/plain.md": "# Plain\n", "pair/hides/owners.md": "# Owners\n", "open/hides/plain.md": "# Plain\n", "open/hides/owners.md": "# Owners\n" });
  await f.share("pair/hides/owners.md", "private");
  await f.share("open/hides/owners.md", "private");
  await f.settle();
  // The whole folder goes with its hidden item: a refusal at its destination passes only if the same folder with
  // nothing hidden would be refused too (`files.whole-folder-moves`).
  const answer = async (from: string, to: string) =>
    await f.move("ann", from, to).then(() => "moved", (error: unknown) => (error instanceof ConvexError ? error.data : String(error)));
  // pair/ is shared by a list Ann is on, so moving it to the team folder would take it from her: refused as a clean one is.
  const narrowed = await answer("pair/hides", "open/moved");
  expect(narrowed).toEqual({
    code: "MOVE_NOT_ALLOWED",
    message: "You can't move this here, because some people here can't open it.",
  });
  // open/hides is already the team's, so it moves, with the hidden note inside it staying hidden from Ann.
  expect(await answer("open/hides", "open/moved")).toBe("moved");
  expect(await f.openers("open/moved/owners.md")).toEqual(["owner"]);
  expect(await f.openers("open/moved/plain.md")).toEqual(["owner", "ann", "ben", "cal"]);
  await f.share("pair/hides/plain.md", "private", ["ben"]);
  await f.settle();
  expect(await answer("pair/hides", "open/moved-2")).toEqual(narrowed);
  await f.share("pair/hides/plain.md", "private", ["ann", "ben"]);
  await f.settle();
  expect(await f.openers("pair/hides/plain.md")).toEqual(["owner", "ann", "ben"]);
});

test("the copy switch changes no move: off and on give the same answers", async () => {
  const f = await sharedFolders({ "pair/one.md": "# One\n", "pair/two.md": "# Two\n" });
  // On is how it starts, with nothing recorded for it.
  for (const [note, off] of [["one", false], ["two", true]] as const) {
    if (off) await f.t.run(async (ctx) => await ctx.db.insert("featureFlags", { flagId: "files.copy-into-shared", mode: "off", updatedAt: 0, updatedBy: f.people.owner }));
    expect(await refusal(f.move("ann", `pair/${note}.md`, `open/${note}.md`))).toBe("MOVE_NOT_ALLOWED");
    await f.move("owner", `pair/${note}.md`, `client/${note}.md`);
    expect(await f.openers(`client/${note}.md`)).toEqual(["owner", "ann", "guest"]);
  }
});

test("an editor's archive of a folder carries hidden items, and a hidden name in Archive takes the number", async () => {
  const f = await sharedFolders({
    "open/pack/a.md": "# Pack\n",
    "open/pack/hidden.md": "# Hidden in the pack\n",
    "4-archive/open/pack/a.md": "# Already archived, hidden\n",
    "4-archive/old.md": "# Old\n",
  });
  await f.share("open/pack/hidden.md", "private");
  await f.share("4-archive", "team");
  await f.share("4-archive/open/pack/a.md", "private");
  await f.settle();
  const made = await f.as("ann").action(api.functions.files.archiveEntry, { workspaceId: f.workspaceId, path: "open/pack" });
  await f.settle();
  // The answer names and counts only what Ann could see.
  expect(made.paths).toEqual(["4-archive/open/pack/a.md"]);
  expect((made as { queued?: number }).queued).toBe(1);
  // The hidden note already in Archive takes the number; the visible one lands at the plain name.
  expect(await f.openers("4-archive/open/pack/a.md")).toEqual(["owner", "ann", "ben", "cal"]);
  expect(await f.openers("4-archive/open/pack/a (2).md")).toEqual(["owner"]);
  expect(await f.openers("4-archive/open/pack/hidden.md")).toEqual(["owner"]);
});

test("an editor's archive: refused where they would lose the note, and made as before where they would not", async () => {
  const f = await sharedFolders({ "4-archive/old.md": "# Old\n" });
  await f.share("4-archive", "team");
  await f.settle();
  const archive = async (who: Person, path: string) => {
    const made = await f.as(who).action(api.functions.files.archiveEntry, { workspaceId: f.workspaceId, path });
    await f.settle();
    return made.to;
  };
  const refused = await archive("ann", "pair/plain.md").catch((error: ConvexError<{ code: string; message: string }>) => error.data);
  expect(refused).toMatchObject({
    code: "MOVE_NOT_ALLOWED",
    message: "You can't archive this, because some people in the Archive can't open it. Ask an owner to archive it.",
  });
  expect(await f.openers("pair/plain.md")).toEqual(["owner", "ann", "ben"]);
  expect(await f.openers(await archive("ann", "pair/for-ann.md"))).toEqual(["owner", "ann"]);
  expect(await f.openers(await archive("owner", "pair/plain.md"))).toEqual(["owner"]);
});

test("a name the workspace's object keeps private is told to no editor by the app's own move", async () => {
  // Made and held back in the object since the workspace moved there, so Convex's rows never heard of it.
  const f = await sharedFolders();
  const at = Date.now() + 1;
  const held = f.stores.get(`workspace:${f.workspaceId}`)!;
  held.rows.put([{ id: "quiet", noteId: "0198f0aa-0000-7000-8000-0000000000aa", kind: "file", path: "open/Quiet Plan.md", storageKey: "notes/0198f0aa-0000-7000-8000-0000000000aa.md", etag: "e", size: 9, uploaded: at, at }]);
  const rules = held.rows.rules("member")!;
  held.rows.putRules({ ...rules, notes: [...rules.notes, { path: "open/Quiet Plan.md", visibility: "private" }] }, "member");
  const said = await f.move("ben", "open/plain.md", "open/quiet plan.md").then(
    (answer) => JSON.stringify(answer),
    (error: unknown) => `${String(error)} ${JSON.stringify((error as ConvexError<string>).data ?? null)}`,
  );
  expect(said).not.toContain("Quiet Plan");
});
