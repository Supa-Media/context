import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { FOLDER_ICONS_KEY, parseFolderIcons, serializeFolderIcons } from "@context/shared/src/folderIcons.cjs";
import { FORWARDING_PATH, parseForwarding, serializeForwarding } from "../../../mcp/src/forwarding.js";
import { asUser, captureError } from "../fixtures.helpers";
import { looksObject } from "../standIn/looksObject.helpers";
import { type Fixture, danglingWorkspaceId, errorShape, fixture, share } from "./fixtures.helpers";

/**
 * A workspace's small data end to end, through the real actions and a bucket
 * that speaks S3: folder icons and the names of its own emoji, which its
 * object owns (`lib/smallData/looks.ts`), and the forwarding ledger, which is
 * rows in Convex (`functions/smallData.ts`).
 *
 * What is proved:
 *  - listing or setting an icon, and listing an emoji, never reads
 *    `.context/folder-icons.json` or the image store;
 *  - the files are still written, in the same format, behind every change;
 *  - Convex's rows go to the object once, on the first read, change or sync,
 *    and an icon removed since does not come back with them;
 *  - the one-time import brings in what the bucket held, and never over a
 *    value Convex already held;
 *  - a stranger is answered exactly as for a workspace that does not exist,
 *    and one workspace's icons never answer for another;
 *  - deleting the workspace's tree purges the rows; a storage move keeps the
 *    icons, emoji names and ledger and writes the new bucket's files.
 *
 * Sabotage (temporary local edits, reverted):
 *  - the import inserting a file icon over an existing row: "a value Convex
 *    held before the import wins" fails;
 *  - `purgeSmallDataBatch` skipping the ledger: "deleting the tree purges
 *    the rows" fails;
 *  - a storage move owing the new bucket nothing, or `fileIcons` without
 *    `always`: "a storage move" and "a new bucket's icons file" fail;
 *  - asking every move twice: "a change is asked again" fails;
 *  - answering none where the rows could not be carried: "where they can't be
 *    carried yet" fails.
 *
 * Every value is obviously fake; this repository is public.
 */

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 3, 3]);

/** Let every scheduled sync start and finish (`runAfter(0)` runs on real timers here). */
async function settle(f: Fixture): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await f.t.finishInProgressScheduledFunctions();
  }
}

async function sync(f: Fixture, workspaceId: Id<"workspaces"> = f.workspaceId): Promise<void> {
  await f.t.action(internal.functions.files.runFileOperation, {
    workspaceId,
    scope: "private",
    operation: { kind: "nodesSmallData" },
  });
  await settle(f);
}

function fileText(f: Fixture, key: string): string | undefined {
  const text = f.backend.snapshot()[key];
  return typeof text === "string" ? text : undefined;
}

/**
 * GETs of `key` past the storage layer looking once at what each write is
 * about to replace (`logicalDelete.js` reads the current object before an
 * unconditional put, to keep a deletion marker; the bytes go nowhere). Two
 * writes may overlap, so they are counted, never paired by order.
 */
function reads(f: Fixture, key: string): number {
  const onKey = f.backend.requests.filter((request) => request.key === key);
  const count = (method: string) => onKey.filter((request) => request.method === method).length;
  return Math.max(0, count("GET") - count("PUT"));
}

function imageReads(f: Fixture): number {
  const keys = new Set(f.backend.requests.map((request) => request.key).filter((key) => key.startsWith(".context/assets/images/")));
  return [...keys].reduce((sum, key) => sum + reads(f, key), 0);
}

const held = (f: Fixture) => looksObject(f.workspaceId).get() as { icons: Record<string, string>; emoji: Record<string, string> };
/** What the workspace's object holds. */
const iconsOf = (f: Fixture) => held(f).icons;
const emojiOf = (f: Fixture) => Object.entries(held(f).emoji).map(([name, leaf]) => ({ name, leaf }));

describe("icons and emoji answer from the workspace's object", () => {
  test("listing and setting never read the bucket's files, and the files are written behind", async () => {
    const f = await fixture();
    await share(f);
    await sync(f);
    f.backend.requests.length = 0;

    const owner = asUser(f.t, f.owner);
    await owner.action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await owner.action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "2-areas", icon: "🌲" });
    await asUser(f.t, f.editor).action(api.functions.emoji.add, { workspaceId: f.workspaceId, name: "ship", bytes: PNG.buffer });
    const forOwner = await owner.action(api.functions.folderIcons.list, { workspaceId: f.workspaceId });
    const forReader = await asUser(f.t, f.reader).action(api.functions.folderIcons.list, { workspaceId: f.workspaceId });
    const emoji = await asUser(f.t, f.reader).action(api.functions.emoji.list, { workspaceId: f.workspaceId });
    await settle(f);

    expect(forOwner).toEqual([
      { path: "1-projects", icon: "🚀" },
      { path: "2-areas", icon: "🌲" },
    ]);
    // `2-areas` is private: a member is not told its icon, nor that it has one.
    expect(forReader).toEqual([{ path: "1-projects", icon: "🚀" }]);
    expect(emoji).toEqual([{ name: "ship", leaf: "emoji-ship.png" }]);
    expect(reads(f, FOLDER_ICONS_KEY)).toBe(0);
    expect(reads(f, FORWARDING_PATH)).toBe(0);
    expect(f.backend.requests.some((request) => request.method === "LIST" || request.key === "")).toBe(false);
    expect(imageReads(f)).toBe(0);
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual({ "1-projects": "🚀", "2-areas": "🌲" });
    // A share, a sync and a settle of real work: about five seconds on a busy
    // runner, so the default timeout cut it off and its writes landed in the
    // next test.
  }, 15_000);

  test("a stranger is answered as for a workspace that does not exist", async () => {
    const f = await fixture();
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    const dangling = await danglingWorkspaceId(f.t);
    const as = asUser(f.t, f.stranger);
    const calls = [
      (workspaceId: Id<"workspaces">) => as.action(api.functions.folderIcons.list, { workspaceId }),
      (workspaceId: Id<"workspaces">) => as.action(api.functions.folderIcons.set, { workspaceId, path: "1-projects", icon: "🌲" }),
      (workspaceId: Id<"workspaces">) => as.action(api.functions.emoji.list, { workspaceId }),
    ];
    for (const call of calls) {
      expect(errorShape(await captureError(() => call(f.workspaceId)))).toBe(errorShape(await captureError(() => call(dangling))));
    }
    // The icon's file is written behind, on real timers: let it land here, not in the next test's bucket.
    await settle(f);
  });

  test("one workspace's rows never answer for another", async () => {
    const f = await fixture();
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await f.t.mutation(internal.functions.smallData.recordForwarding, {
      workspaceId: f.workspaceId,
      moves: [{ from: "1-projects/a.md", to: "1-projects/b.md", kind: "note" }],
      now: 1_000,
    });
    await asUser(f.t, f.owner).action(api.functions.emoji.add, { workspaceId: f.workspaceId, name: "ship", bytes: PNG.buffer });
    const theirs = await f.t.run(async (ctx) =>
      (await ctx.db.query("workspaces").collect()).find((row) => row._id !== f.workspaceId)!._id,
    );
    const as = asUser(f.t, f.stranger);
    expect(await as.action(api.functions.folderIcons.list, { workspaceId: theirs })).toEqual([]);
    expect(await f.t.query(internal.functions.smallData.ledger, { workspaceId: theirs })).toEqual([]);
    expect(await as.action(api.functions.emoji.list, { workspaceId: theirs })).toEqual([]);
    expect(await f.t.query(internal.functions.smallData.forward, { workspaceId: theirs, paths: ["1-projects/a.md"], since: 0 })).toEqual([
      "1-projects/a.md",
    ]);
    await settle(f);
  });
});

describe("the one-time import", () => {
  async function bucketWithFiles(): Promise<Fixture> {
    const f = await fixture();
    f.backend.seed(FOLDER_ICONS_KEY, serializeFolderIcons({ "1-projects": "🗂️", "2-areas": "🌲", "1-projects/old": "📦" }));
    f.backend.seed(
      FORWARDING_PATH,
      serializeForwarding({ version: 1, entries: [{ from: "1-projects/a.md", to: "1-projects/b.md", kind: "note", at: 1 }] }),
    );
    f.backend.seed(".context/assets/images/emoji-wave.png", PNG);
    return f;
  }

  test("brings in what the bucket held", async () => {
    const f = await bucketWithFiles();
    await sync(f);
    expect(iconsOf(f)).toEqual({ "1-projects": "🗂️", "2-areas": "🌲", "1-projects/old": "📦" });
    expect(emojiOf(f)).toEqual([
      { name: "wave", leaf: "emoji-wave.png" },
    ]);
    expect(await f.t.query(internal.functions.smallData.forward, { workspaceId: f.workspaceId, paths: ["1-projects/a.md"], since: 0 })).toEqual([
      "1-projects/b.md",
    ]);
  });

  test("a value Convex held before the import wins, and a move carries the file's icons", async () => {
    const f = await bucketWithFiles();
    await f.t.run(async (ctx) => {
      const workspaceId = f.workspaceId;
      await ctx.db.insert("folderIcons", { workspaceId, path: "1-projects", icon: "📌" });
      // Removed before the import: the file's icon must not come back.
      await ctx.db.insert("folderIcons", { workspaceId, path: "2-areas", icon: null });
      await ctx.db.insert("forwardingEntries", { workspaceId, seq: 1, from: "1-projects/b.md", to: "1-projects/c.md", kind: "note", at: 5 });
      await ctx.db.insert("forwardingEntries", { workspaceId, seq: 2, from: "1-projects/old", to: "4-archive/old", kind: "folder", at: 6 });
      await ctx.db.insert("customEmoji", { workspaceId, name: "wave", leaf: "emoji-wave.gif" });
      await ctx.db.insert("smallDataState", { workspaceId, forwardingVersion: 1, forwardingExported: 0, iconsVersion: 1, iconsExported: 0 });
    });
    await sync(f);

    const icons = iconsOf(f);
    expect(icons).toEqual({ "1-projects": "📌", "4-archive/old": "📦" });
    expect(emojiOf(f)).toEqual([
      { name: "wave", leaf: "emoji-wave.gif" },
    ]);
    // The file's a → b and Convex's b → c: a lands on c.
    expect(
      await f.t.query(internal.functions.smallData.forward, { workspaceId: f.workspaceId, paths: ["1-projects/a.md", "1-projects/b.md"], since: 0 }),
    ).toEqual(["1-projects/c.md", "1-projects/c.md"]);
    // The merged rows are written back, in the file's own format.
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual(icons);
    const ledger = parseForwarding(fileText(f, FORWARDING_PATH)!);
    expect(ledger.entries.map(({ from, to }: { from: string; to: string }) => [from, to])).toEqual(
      expect.arrayContaining([
        ["1-projects/a.md", "1-projects/c.md"],
        ["1-projects/b.md", "1-projects/c.md"],
      ]),
    );
    // No removal markers are left once the import has done with them.
    const tombstones = await f.t.run(async (ctx) =>
      (await ctx.db.query("folderIcons").collect()).filter((row) => row.icon === null),
    );
    expect(tombstones).toEqual([]);
  });

  test("runs once: a later sync reads nothing back", async () => {
    const f = await bucketWithFiles();
    await sync(f);
    f.backend.requests.length = 0;
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await settle(f);
    expect(reads(f, FOLDER_ICONS_KEY)).toBe(0);
    expect(reads(f, FORWARDING_PATH)).toBe(0);
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))["1-projects"]).toBe("🚀");
  });
});

describe("the rows leave with the workspace", () => {
  async function rowsLeft(f: Fixture): Promise<Record<string, number>> {
    return await f.t.run(async (ctx) => {
      const count = async (table: "folderIcons" | "customEmoji" | "forwardingEntries" | "smallDataState") =>
        (await ctx.db.query(table).collect()).filter((row) => row.workspaceId === f.workspaceId).length;
      return {
        icons: await count("folderIcons"),
        emoji: await count("customEmoji"),
        ledger: await count("forwardingEntries"),
        state: await count("smallDataState"),
      };
    });
  }

  async function populated(): Promise<Fixture> {
    const f = await fixture();
    await sync(f);
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await asUser(f.t, f.owner).action(api.functions.emoji.add, { workspaceId: f.workspaceId, name: "ship", bytes: PNG.buffer });
    await f.t.mutation(internal.functions.smallData.recordForwarding, {
      workspaceId: f.workspaceId,
      moves: [{ from: "1-projects/a.md", to: "1-projects/b.md", kind: "note" }],
      now: 1_000,
    });
    await settle(f);
    expect(await rowsLeft(f)).toEqual({ icons: 0, emoji: 0, ledger: 1, state: 1 });
    return f;
  }

  test("deleting the tree purges the rows, those from before the object owned the icons included", async () => {
    const f = await populated();
    await f.t.run(async (ctx) => {
      await ctx.db.insert("folderIcons", { workspaceId: f.workspaceId, path: "1-projects", icon: "📌" });
      await ctx.db.insert("customEmoji", { workspaceId: f.workspaceId, name: "old", leaf: "emoji-old.png" });
    });
    await f.t.run(async (ctx) => {
      const { forgetWorkspaceTree } = await import("../../functions/nodesPurge");
      await forgetWorkspaceTree(ctx, f.workspaceId);
    });
    await settle(f);
    expect(await rowsLeft(f)).toEqual({ icons: 0, emoji: 0, ledger: 0, state: 0 });
  });

  test("a storage move keeps the icons, emoji names and ledger, and writes the new bucket's files from them", async () => {
    const f = await populated();
    // The same fake bucket stands for the new one, holding somebody's older files.
    f.backend.seed(FOLDER_ICONS_KEY, serializeFolderIcons({ "9-stray": "👻" }));
    f.backend.seed(".context/assets/images/emoji-stray.png", PNG);
    await f.t.run(async (ctx) => {
      const { keepKeyedTreeForStorage } = await import("../../functions/nodesPurge");
      await keepKeyedTreeForStorage(ctx, f.workspaceId);
    });
    await settle(f);
    await sync(f);
    expect(await rowsLeft(f)).toEqual({ icons: 0, emoji: 0, ledger: 1, state: 1 });
    expect(iconsOf(f)).toEqual({ "1-projects": "🚀" });
    expect(emojiOf(f)).toEqual([{ name: "ship", leaf: "emoji-ship.png" }]);
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual({ "1-projects": "🚀" });
  });
});

describe("an object that misses one call", () => {
  const down = (): never => {
    throw new Error("the object restarted");
  };

  test("a new bucket's icons file is still written when the first try fails", async () => {
    const f = await fixture();
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await sync(f);
    f.backend.seed(FOLDER_ICONS_KEY, serializeFolderIcons({ "9-stray": "👻" }));
    const missed = vi.spyOn(looksObject(f.workspaceId), "get").mockImplementationOnce(down);
    await f.t.run(async (ctx) => {
      const { keepKeyedTreeForStorage } = await import("../../functions/nodesPurge");
      await keepKeyedTreeForStorage(ctx, f.workspaceId);
    });
    await settle(f);
    expect(missed).toHaveBeenCalled();
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual({ "9-stray": "👻" });
    await sync(f);
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual({ "1-projects": "🚀" });
  });

  test("the write behind an icon leaves the ledger's file to the sync that holds the lease", async () => {
    const f = await fixture();
    await sync(f);
    await f.t.run(async (ctx) => {
      // A move recorded, its file owed, and another sync that holds the lease and has not written yet.
      await ctx.db.insert("forwardingEntries", { workspaceId: f.workspaceId, seq: 1, from: "a.md", to: "b.md", kind: "note", at: 1 });
      const state = (await ctx.db.query("smallDataState").collect()).find((row) => row.workspaceId === f.workspaceId)!;
      await ctx.db.patch(state._id, { forwardingVersion: state.forwardingVersion + 1, syncAt: Date.now() });
    });
    const before = fileText(f, FORWARDING_PATH);
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await settle(f);
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual({ "1-projects": "🚀" });
    const state = await f.t.run(async (ctx) => (await ctx.db.query("smallDataState").collect()).find((row) => row.workspaceId === f.workspaceId)!);
    expect(fileText(f, FORWARDING_PATH)).toBe(before);
    expect(state.syncAt).toBeTypeOf("number");
    expect(state.forwardingExported).toBeLessThan(state.forwardingVersion);
  });

  test("a change is asked again, and moves that feed one another are not", async () => {
    const f = await fixture();
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    const change = async (moves: Array<{ from: string; to: string }>) =>
      await f.t.run(async () => {
        const { changeLooks } = await import("../../functions/lib/smallData/looks");
        await changeLooks({ scheduler: { runAfter: async () => null } } as never, f.workspaceId, { kind: "moved", moves });
      });
    const asked = vi.spyOn(looksObject(f.workspaceId), "change");
    asked.mockImplementationOnce(down);
    await change([{ from: "1-projects", to: "7-work" }]);
    expect(iconsOf(f)).toEqual({ "7-work": "🚀" });
    asked.mockImplementationOnce(down);
    await expect(change([{ from: "7-work", to: "8-done" }, { from: "1-projects", to: "7-work" }])).rejects.toThrow("restarted");
    expect(iconsOf(f)).toEqual({ "7-work": "🚀" });
  });

  test("a renamed or replaced emoji keeps its old picture until the name has moved", async () => {
    const f = await fixture();
    const as = asUser(f.t, f.owner);
    await as.action(api.functions.emoji.add, { workspaceId: f.workspaceId, name: "ship", bytes: PNG.buffer });
    const asked = vi.spyOn(looksObject(f.workspaceId), "change").mockImplementation(down);
    await expect(as.action(api.functions.emoji.rename, { workspaceId: f.workspaceId, from: "ship", to: "boat" })).rejects.toThrow();
    asked.mockRestore();
    expect((await as.action(api.functions.emoji.read, { workspaceId: f.workspaceId, name: "ship" })).contentType).toBe("image/png");
    await as.action(api.functions.emoji.rename, { workspaceId: f.workspaceId, from: "ship", to: "boat" });
    expect(fileText(f, ".context/assets/images/emoji-ship.png")).toMatch(/^context\.logical-delete/);
    const gif = new TextEncoder().encode("GIF89a-animated-bytes");
    await as.action(api.functions.emoji.add, { workspaceId: f.workspaceId, name: "boat", bytes: gif.buffer as ArrayBuffer, replace: true });
    expect(fileText(f, ".context/assets/images/emoji-boat.png")).toMatch(/^context\.logical-delete/);
    expect((await as.action(api.functions.emoji.read, { workspaceId: f.workspaceId, name: "boat" })).contentType).toBe("image/gif");
  });
});

describe("Convex's rows go to the workspace's object once", () => {
  /** A workspace from before: its files imported, its icons and emoji still rows, and nothing in its object. */
  async function before(): Promise<Fixture> {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      const workspaceId = f.workspaceId;
      await ctx.db.insert("folderIcons", { workspaceId, path: "1-projects", icon: "📌" });
      await ctx.db.insert("folderIcons", { workspaceId, path: "2-areas", icon: "🌲" });
      await ctx.db.insert("customEmoji", { workspaceId, name: "ship", leaf: "emoji-ship.png" });
      await ctx.db.insert("smallDataState", { workspaceId, importedAt: 1, forwardingVersion: 0, forwardingExported: 0, iconsVersion: 2, iconsExported: 2 });
    });
    return f;
  }
  const list = async (f: Fixture) => await asUser(f.t, f.owner).action(api.functions.folderIcons.list, { workspaceId: f.workspaceId });
  const carriedAt = async (f: Fixture) => await f.t.run(async (ctx) => (await ctx.db.query("smallDataState").collect()).find((row) => row.workspaceId === f.workspaceId)?.looksCarriedAt);

  test("the first read brings them, and an icon taken off since never comes back", async () => {
    const f = await before();
    expect(await list(f)).toEqual([{ path: "1-projects", icon: "📌" }, { path: "2-areas", icon: "🌲" }]);
    expect(await asUser(f.t, f.reader).action(api.functions.emoji.list, { workspaceId: f.workspaceId })).toEqual([{ name: "ship", leaf: "emoji-ship.png" }]);
    expect(await carriedAt(f)).toBeTypeOf("number");
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "2-areas", icon: null });
    await sync(f);
    expect(await list(f)).toEqual([{ path: "1-projects", icon: "📌" }]);
  });

  test("where they can't be carried yet, Convex's rows still answer", async () => {
    const f = await before();
    vi.spyOn(looksObject(f.workspaceId), "get").mockReturnValue({ carried: false });
    vi.spyOn(looksObject(f.workspaceId), "carry").mockReturnValue({ carried: false } as never);
    expect(await list(f)).toEqual([{ path: "1-projects", icon: "📌" }, { path: "2-areas", icon: "🌲" }]);
    expect(await carriedAt(f)).toBeFalsy();
  });

  test("the first change brings them before it is made", async () => {
    const f = await before();
    await asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" });
    await settle(f);
    expect(iconsOf(f)).toEqual({ "1-projects": "🚀", "2-areas": "🌲" });
    expect(parseFolderIcons(fileText(f, FOLDER_ICONS_KEY))).toEqual(iconsOf(f));
  });

  test("a sync brings them for a workspace nobody opens", async () => {
    const f = await before();
    await sync(f);
    expect(iconsOf(f)).toEqual({ "1-projects": "📌", "2-areas": "🌲" });
    expect(await carriedAt(f)).toBeTypeOf("number");
  });

  test("an object that fails is an error, never an empty list or a lost change said to be saved", async () => {
    const f = await before();
    vi.stubEnv("NO_OBJECTS", "1");
    vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.test");
    vi.stubEnv("GATEWAY_SECRET", "fake-gateway-secret");
    const bucket = f.backend.fetchImpl;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) =>
      String(url).startsWith("https://gateway.example.test/") ? new Response("down", { status: 503 }) : await bucket(url, init));
    await expect(list(f)).rejects.toThrow();
    await expect(asUser(f.t, f.owner).action(api.functions.folderIcons.set, { workspaceId: f.workspaceId, path: "1-projects", icon: "🚀" })).rejects.toThrow();
    expect(await carriedAt(f)).toBeFalsy();
  });
});
