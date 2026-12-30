/**
 * COPY AND DUPLICATE IN FOLDERS SHARED BY A LIST (`functions/lib/fileOps/copyAccess.ts`).
 *
 * Each case is run through the app's own action, and who can open the result is asked of the control plane's rows and
 * of the workspace object, which must agree (`sharedFolders.helpers.ts`). Every value is fake.
 */
import { afterEach, describe, expect, test, vi } from "vitest";
import { errorCode } from "./fixtures.helpers";
import { type Person, sharedFolders } from "./sharedFolders.helpers";

vi.setConfig({ testTimeout: 90_000 });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const refusal = async (work: Promise<unknown>) =>
  await work.then(
    () => "made",
    (error) => errorCode(error) ?? String(error),
  );

describe("an owner's copy", () => {
  const TABLE: [string, string, Person[]][] = [
    ["pair/for-ann.md", "pair/a.md", ["owner", "ann", "ben"]],
    ["pair/owners.md", "pair/b.md", ["owner", "ann", "ben"]],
    ["pair/for-ann.md", "solo/c.md", ["owner", "ben"]],
    ["held/plain.md", "pair/e.md", ["owner", "ann", "ben"]],
    ["held/plain.md", "outside/f.md", ["owner", "guest"]],
    ["pair/for-ann.md", "open/g.md", ["owner"]],
    ["held/plain.md", "open/l.md", ["owner"]],
    ["pair/plain.md", "open/m.md", ["owner"]],
    ["pair/for-ann.md", "held/h.md", ["owner"]],
    ["pair/plain.md", "pair/i.md", ["owner", "ann", "ben"]],
    ["open/plain.md", "client/j.md", ["owner", "ann", "guest"]],
    ["open/plain.md", "open/k.md", ["owner", "ann", "ben", "cal"]],
  ];
  test("opens to its new folder's people, stays private to owners in the team's folder, and the original is as it was", async () => {
    const f = await sharedFolders();
    const sources = [...new Set(TABLE.map(([from]) => from))];
    const before = Object.fromEntries(await Promise.all(sources.map(async (path) => [path, await f.openers(path)])));
    const seen: typeof TABLE = [];
    for (const [from, to] of TABLE) {
      await f.copy("owner", from, to);
      seen.push([from, to, await f.openers(to)]);
    }
    expect(seen).toEqual(TABLE);
    expect(Object.fromEntries(await Promise.all(sources.map(async (path) => [path, await f.openers(path)])))).toEqual(before);
  });

  test("a folder in the team's folder: each note and subfolder is judged on its own", async () => {
    const f = await sharedFolders({ "open/set/plain.md": "# Plain\n", "open/set/for-ann.md": "# For Ann\n", "open/set/in/deep.md": "# Deep\n" });
    await f.share("open/set/for-ann.md", "private", ["ann"]);
    await f.share("open/set/in", "private", ["ann"]);
    await f.settle();
    await f.copy("owner", "open/set", "open/set-2");
    expect(await f.openers("open/set-2/plain.md")).toEqual(["owner", "ann", "ben", "cal"]);
    expect(await f.openers("open/set-2/for-ann.md")).toEqual(["owner"]);
    expect(await f.openers("open/set-2/in/deep.md")).toEqual(["owner"]);
    // The folder itself, so its name is not shown either.
    const rules = await f.t.run(async (ctx) => await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.workspaceId).eq("path", "open/set-2/in")).first());
    expect(rules?.access?.base).toBe("private");
  });
});

describe("somebody on a folder's list who isn't an owner", () => {
  test("copies and duplicates there, and the copy has the folder's list", async () => {
    const f = await sharedFolders();
    await f.copy("ann", "pair/plain.md", "pair/a.md");
    const made = await f.duplicate("ann", "pair/plain.md");
    await f.copy("ann", "open/plain.md", "client/b.md");
    expect(await f.openers("pair/a.md")).toEqual(["owner", "ann", "ben"]);
    expect(await f.openers(made.to)).toEqual(["owner", "ann", "ben"]);
    expect(await f.openers("client/b.md")).toEqual(["owner", "ann", "guest"]);
  });

  test("copies a note open to fewer people into a folder on whose list they are, and it has that folder's list", async () => {
    const f = await sharedFolders();
    await f.copy("ann", "pair/for-ann.md", "pair/a.md");
    expect(await f.openers("pair/a.md")).toEqual(["owner", "ann", "ben"]);
    expect(await f.openers((await f.duplicate("ann", "pair/for-ann.md")).to)).toEqual(["owner", "ann", "ben"]);
    await f.copy("ann", "pair/bundle", "client/bundle");
    expect(await f.openers("client/bundle/plain.md")).toEqual(["owner", "ann", "guest"]);
    expect(await f.openers("client/bundle/for-ann.md")).toEqual(["owner", "ann", "guest"]);
    expect(await f.openers("pair/for-ann.md")).toEqual(["owner", "ann"]);
  });

  test("is refused, with nothing made, where the copy would have to be private to owners", async () => {
    const f = await sharedFolders();
    const before = [await f.filesUnder("pair"), await f.filesUnder("open"), await f.filesUnder("client")];
    expect(await refusal(f.copy("ann", "pair/plain.md", "open/a.md"))).toBe("COPY_NOT_ALLOWED");
    expect(await refusal(f.duplicate("ann", "open/for-ann.md"))).toBe("COPY_NOT_ALLOWED");
    // One note in the folder is refused, so none of it is copied.
    expect(await refusal(f.copy("ann", "pair/bundle", "open/bundle"))).toBe("COPY_NOT_ALLOWED");
    expect([await f.filesUnder("pair"), await f.filesUnder("open"), await f.filesUnder("client")]).toEqual(before);
  });

  test("is told a folder they can't open is not there", async () => {
    const f = await sharedFolders();
    expect(await refusal(f.copy("ann", "open/plain.md", "solo/a.md"))).toBe("FILE_NOT_FOUND");
    expect(await refusal(f.copy("cal", "open/plain.md", "pair/a.md"))).toBe("FILE_NOT_FOUND");
    expect(await refusal(f.copy("cal", "pair/plain.md", "open/a.md"))).toBe("FILE_NOT_FOUND");
  });

  test("gets the same answer and audit line for a folder with and without something they can't open", async () => {
    const f = await sharedFolders({ "pair/twin/plain.md": "# Bundle\n" });
    const lines = async () => await f.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "file.copy").map(({ paths, details }) => ({ paths, details })));
    const same = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll("twin", "bundle"));
    const withHidden = await f.copy("ben", "pair/bundle", "pair/bundle-2");
    const without = await f.copy("ben", "pair/twin", "pair/twin-2");
    expect(same(without)).toEqual(withHidden);
    const [first, second] = await lines();
    expect(same(second)).toEqual(first);
    expect(JSON.stringify([withHidden, first])).not.toContain("for-ann");
    expect(await f.filesUnder("pair/bundle-2")).toEqual(["pair/bundle-2/plain.md"]);
  });

  test("with the switch off cannot copy into a listed folder, and an owner's copy is made as with it on", async () => {
    const f = await sharedFolders();
    await f.t.run(async (ctx) => await ctx.db.insert("featureFlags", { flagId: "files.copy-into-shared", mode: "off", updatedAt: 0, updatedBy: f.people.owner }));
    expect(await refusal(f.copy("ann", "pair/plain.md", "pair/a.md"))).toBe("FILE_NOT_FOUND");
    expect((await f.copy("ann", "open/plain.md", "open/a.md")).to).toBe("open/a.md");
    expect(await refusal(f.copy("ann", "pair/plain.md", "open/b.md"))).toBe("COPY_NOT_ALLOWED");
    await f.copy("owner", "pair/for-ann.md", "open/c.md");
    expect(await f.openers("open/c.md")).toEqual(["owner"]);
  });
});

test("a people-only rollout enables the named member and leaves the other member out", async () => {
  const f = await sharedFolders();
  const flagId = "files.copy-into-shared";
  await f.t.run(async (ctx) => {
    await ctx.db.insert("featureFlags", { flagId, mode: "people", updatedAt: 0, updatedBy: f.people.owner });
    await ctx.db.insert("featureFlagPeople", { flagId, userId: f.people.ann, addedAt: 1, addedBy: f.people.owner });
  });
  expect(await refusal(f.copy("ben", "pair/plain.md", "pair/b.md"))).toBe("FILE_NOT_FOUND");
  await f.copy("ann", "pair/plain.md", "pair/a.md");
  expect(await f.openers("pair/a.md")).toEqual(["owner", "ann", "ben"]);
});
