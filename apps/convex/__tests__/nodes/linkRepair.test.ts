/**
 * Links follow a move in the background (`functions/linkRepairs.ts`, `lib/nodes/linkRepair.ts`;
 * `paths-on-read.md`): a keyed move queues the files it carried and answers, and a pass rewrites the links
 * to them, never pointing a link at a name narrower than its own note.
 *
 * Sabotage, each run as a temporary local edit and reverted, and each failing here:
 *  - drop `queueLinkRepair` from `settleRowMove`: the move queues nothing;
 *  - drop `reachableRenames` from `fileOps/references.ts`: the team note names the private folder;
 *  - rewrite a collaborative note's Markdown rather than its document's text: the edit not yet rendered is lost;
 *  - let `claim` take an entry while another is leased: two passes hold one workspace;
 *  - drop the attempts check from `claim`: an entry that never succeeds is retried for ever;
 *  - drop a `failed.push(key)` from `fileOps/references.ts`: the unsaved note's entry is finished, never retried;
 *  - ignore `only` there: the second pass breaks the links of a moved note the first one rewrote;
 *  - drop `isPlumbing(from)` from `queueFolderLinks`: a restored folder queues its links;
 *  - drop `inbound` from `claim`'s answer, from `repairWorkspace`'s operation or from the barrier's call: a moved
 *    note's `./about.md` names the other folder's;
 *  - drop `queued` on its way from `claim` to `repairLinks`, or stop `queuedPaths` early: a note moved back before the
 *    pass has its links changed, or a still note's link stops following;
 *  - drop `withAreaLine` from `fileOps/references.ts`: a project keeps naming its area's old folder.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { readDocument, replaceText } from "@context/collaboration";
import { pathObjectsOf, seedTreeRows } from "../fixtures.helpers";
import { expandFolder, queueFileLinks, queueFolderLinks } from "../../functions/lib/nodes/folderLinks";
import { repairLinks } from "../../functions/lib/nodes/linkRepair";
import { QUEUED_PATHS, REPAIR_ATTEMPTS, REPAIR_LEASE_MS, REPAIR_PAIRS } from "../../functions/linkRepairs";
import { OWNER, fixture, start, type Fixture } from "./moveFixture.helpers";
import { keyedFixture } from "./keyedFixture.helpers";
import { migrate, pinnedWorld } from "../pinnedReaders.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function queued(f: Fixture) {
  return await f.t.run(async (ctx) =>
    await ctx.db.query("linkRepairs").withIndex("by_workspace", (q) => q.eq("workspaceId", f.ws)).collect(),
  );
}

/** A move as the bucket sees it after the rows moved: the object at its new name, none at the old. */
async function moveObject(f: Fixture, from: string, to: string) {
  // A bare `brief.md` resolves by name wherever it lives, so the link here is a path.
  f.store.seed("1-projects/launch/plan.md", "# Plan\n\nSee [the brief](./brief.md).\n");
  const text = await (await f.store.get(from))!.text();
  f.store.seed(to, text);
  await f.store.delete(from);
}

describe("a move's links follow behind it", () => {
  test("a keyed move queues the files it carried, and answers without rewriting a note", async () => {
    const f = await keyedFixture();
    const before = f.store.snapshot();

    await start(f, "1-projects/launch", "3-resources/launch");

    const entries = await queued(f);
    expect(entries).toHaveLength(1);
    expect(entries[0].pairs).toContainEqual({ from: "1-projects/launch/plan.md", to: "3-resources/launch/plan.md" });
    expect(entries[0].pairs).toHaveLength(4);
    // The note bodies are what they were: the move rewrote no link.
    const notes = (snapshot: Record<string, string>) => Object.entries(snapshot).filter(([key]) => key.startsWith("notes/"));
    expect(notes(f.store.snapshot())).toEqual(notes(before));
  });

  test("a folder entry's files inherit when its folder move was queued", async () => {
    const f = await fixture();
    const root = (await f.t.run(async (ctx) => (await ctx.db.query("nodes").collect()).find((row) => row.workspaceId === f.ws && row.kind === "folder" && row.path === "1-projects/launch")))!;
    expect(root).toBeDefined();
    const expanded = await f.t.run(async (ctx) => {
      await queueFolderLinks(ctx, f.ws, root._id, "old/launch", 123_456);
      const entry = (await ctx.db.query("linkRepairs").collect()).find((row) => row.folder !== undefined)!;
      return await expandFolder(ctx, entry, 999_999);
    });
    expect(expanded).not.toBeNull();
    expect(expanded!.createdAt).toBe(123_456);
    expect(expanded!.pairs).toContainEqual({ from: "old/launch/plan.md", to: "1-projects/launch/plan.md" });
  });

  test("a big move is queued a page to an entry", async () => {
    const f = await fixture();
    const pairs = Array.from({ length: REPAIR_PAIRS + 1 }, (_, n) => ({ from: `a/${n}.md`, to: `b/${n}.md` }));
    await f.t.mutation(internal.functions.linkRepairs.enqueue, { workspaceId: f.ws, pairs, now: 1 });
    expect((await queued(f)).map((entry) => entry.pairs.length)).toEqual([REPAIR_PAIRS, 1]);
  });

  test("a pass points a link at where its note went", async () => {
    const f = await fixture();
    await moveObject(f, "1-projects/launch/brief.md", "3-resources/brief.md");

    const done = await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: "1-projects/launch/brief.md", to: "3-resources/brief.md" }]);

    expect(done).toMatchObject({ kind: "linksRepaired", notes: 1, links: 1, capped: false });
    expect(await (await f.store.get("1-projects/launch/plan.md"))!.text()).toContain("[the brief](../../3-resources/brief.md)");
  });

  // A project's `area:` line names its area's folder, which no link fact points at; the pass follows it when
  // the area's front note moved with its name (`apps/mcp/src/moves/areaLines.js`).
  test("a pass points a project's area line at where its area's folder went", async () => {
    const f = await fixture();
    f.store.seed("1-projects/keep.md", "---\nstatus: In progress\narea: 1-projects/launch\n---\n\n# Keep\n");
    f.store.seed("3-resources/launch/about.md", "# Launch\n");

    const done = await repairLinks(f.ctx, f.ws, f.store, OWNER, [
      { from: "1-projects/launch/about.md", to: "3-resources/launch/about.md" },
      { from: "1-projects/launch/brief.md", to: "3-resources/launch/brief.md" },
    ]);

    expect(done.capped).toBe(false);
    expect(await (await f.store.get("1-projects/keep.md"))!.text()).toContain("area: 3-resources/launch\n");
  });

  test("a note with editing history is rewritten on its own text, so an edit not yet in its Markdown is kept", async () => {
    const f = await fixture();
    await moveObject(f, "1-projects/launch/brief.md", "3-resources/brief.md");
    const plan = "1-projects/launch/plan.md";
    const opened = await readDocument(f.store as never, plan);
    const typed = "# Plan\n\nSee [the brief](./brief.md).\n\nTyped just now.\n";
    await replaceText(f.store as never, plan, { documentId: opened.documentId, expectedEtag: opened.etag, text: typed });

    // The rewrite's own two reads of the Markdown find it rendered behind the document, as it stood before the edit.
    const markdown = { text: async () => "# Plan\n\nSee [the brief](./brief.md).\n", etag: "stale" };
    const get = f.store.get.bind(f.store);
    let stale = 2;
    f.store.get = (async (key: string, ...rest: unknown[]) => {
      if (key === plan && stale > 0) {
        stale -= 1;
        return markdown;
      }
      return await (get as (...a: unknown[]) => unknown)(key, ...rest);
    }) as never;
    await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: "1-projects/launch/brief.md", to: "3-resources/brief.md" }]);
    f.store.get = get;

    const after = (await readDocument(f.store as never, plan)).text;
    expect(after).toContain("[the brief](../../3-resources/brief.md)");
    expect(after).toContain("Typed just now.");
  });

  test("a link is never pointed at a name narrower than its own note", async () => {
    const f = await fixture();
    // `1-projects/launch` is team; `1-projects/secret` is private.
    await moveObject(f, "1-projects/launch/brief.md", "1-projects/secret/brief.md");

    const done = await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: "1-projects/launch/brief.md", to: "1-projects/secret/brief.md" }]);

    expect(done.notes).toBe(0);
    const plan = await (await f.store.get("1-projects/launch/plan.md"))!.text();
    expect(plan).toContain("[the brief](./brief.md)");
    expect(plan).not.toContain("secret");
  });
});

describe("the links to files an AI client moved, more moves landing before the pass", () => {
  const A = "1-projects/launch";
  const B = "3-resources";
  const text = async (f: Fixture, key: string) => await (await f.store.get(key))!.text();

  type Pair = { from: string; to: string };

  /** Queue each move as the tree mirror does, an entry of its own, then work the queue as `repairWorkspace` does. */
  async function movedThenRepaired(f: Fixture, moves: (Pair | Pair[])[]) {
    for (const move of moves) await f.t.run(async (ctx) => await queueFileLinks(ctx, f.ws, [move].flat(), 1, true));
    let passes = 0;
    for (;;) {
      const entry = await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 1 });
      if (entry === null) return passes;
      const done = await repairLinks(f.ctx, f.ws, f.store, OWNER, entry.pairs, entry.only, entry.inbound, entry.queued);
      expect(done).toMatchObject({ capped: false, failed: [] });
      await f.t.mutation(internal.functions.linkRepairs.finish, { id: entry.id });
      passes += 1;
    }
  }

  test("a note moved there and back keeps its own links, though both folders hold an about.md", async () => {
    const f = await fixture();
    const own = "[about](./about.md) [[./about]] [up](../keep.md)\n";
    f.store.seed(`${A}/x.md`, own);
    f.store.seed(`${A}/about.md`, "A\n");
    f.store.seed(`${B}/about.md`, "B\n");
    expect(await movedThenRepaired(f, [{ from: `${A}/x.md`, to: `${B}/x.md` }, { from: `${B}/x.md`, to: `${A}/x.md` }])).toBe(2);
    expect(await text(f, `${A}/x.md`)).toBe(own);
  });

  test("a note moved on to a third folder keeps its own links too", async () => {
    const f = await fixture();
    f.store.seed("1-projects/x.md", "[about](./about.md)\n");
    f.store.seed(`${A}/about.md`, "A\n");
    f.store.seed(`${B}/about.md`, "B\n");
    await movedThenRepaired(f, [{ from: `${A}/x.md`, to: `${B}/x.md` }, { from: `${B}/x.md`, to: "1-projects/x.md" }]);
    expect(await text(f, "1-projects/x.md")).toBe("[about](./about.md)\n");
  });

  test.each([["one", "two"], ["two", "one"]])("linked siblings moved one by one still reach each other (%s first)", async (first, second) => {
    const f = await fixture();
    f.store.seed(`${B}/one.md`, "See [two](./two.md).\n");
    f.store.seed(`${B}/two.md`, "See [one](./one.md).\n");
    await movedThenRepaired(f, [first, second].map((name) => ({ from: `${A}/${name}.md`, to: `${B}/${name}.md` })));
    expect(await text(f, `${B}/one.md`)).toBe("See [two](./two.md).\n");
    expect(await text(f, `${B}/two.md`)).toBe("See [one](./one.md).\n");
  });

  test("a link to the note follows, from the body and from front matter", async () => {
    const f = await fixture();
    await moveObject(f, `${A}/brief.md`, `${B}/brief.md`);
    f.store.seed(`${A}/plan.md`, `---\nactor: "[[${A}/brief]]"\n---\nSee [the brief](./brief.md).\n`);
    await movedThenRepaired(f, [{ from: `${A}/brief.md`, to: `${B}/brief.md` }]);
    expect(await text(f, `${A}/plan.md`)).toBe(`---\nactor: "[[${B}/brief]]"\n---\nSee [the brief](3-resources/brief.md).\n`);
  });

  test("six folders moved there and back, one after another, keep the links between their own notes", async () => {
    const f = await fixture();
    const own = "[about](./about.md) [[./about]]\n";
    const names = [1, 2, 3, 4, 5, 6].map((n) => `f${n}`);
    for (const name of names) {
      f.store.seed(`${A}/${name}/s.md`, own);
      f.store.seed(`${A}/${name}/about.md`, "own\n");
    }
    // In the tree, as they stand once every move has landed: a pass visits them at the names they came back to.
    await seedTreeRows(f.t, f.ws, pathObjectsOf(f.store));
    const moved = names.flatMap((name) => [[A, B], [B, A]].map(([from, to]) => ["s.md", "about.md"].map((note) => ({ from: `${from}/${name}/${note}`, to: `${to}/${name}/${note}` }))));
    expect(await movedThenRepaired(f, moved)).toBe(12);
    for (const name of names) expect(await text(f, `${A}/${name}/s.md`)).toBe(own);
  });

  test("two linked notes moved out and back one by one keep their links, before any forwarding is recorded", async () => {
    const f = await fixture();
    f.store.seed(`${A}/x.md`, "[y](./y.md)\n");
    f.store.seed(`${A}/y.md`, "[x](./x.md)\n");
    await seedTreeRows(f.t, f.ws, pathObjectsOf(f.store));
    await movedThenRepaired(f, [[A, B], [B, A]].flatMap(([from, to]) => ["x.md", "y.md"].map((note) => ({ from: `${from}/${note}`, to: `${to}/${note}` }))));
    expect(await text(f, `${A}/x.md`)).toBe("[y](./y.md)\n");
    expect(await text(f, `${A}/y.md`)).toBe("[x](./x.md)\n");
  });

  test("an entry is told both ends of every move waiting, a big folder's too, and of none past the limit", async () => {
    const f = await fixture();
    const root = (await f.t.run(async (ctx) => (await ctx.db.query("nodes").collect()).find((row) => row.workspaceId === f.ws && row.kind === "folder")))!;
    const claim = async (now: number) => (await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now }))!;
    await f.t.run(async (ctx) => {
      for (let n = 0; n < 60; n += 1) await queueFileLinks(ctx, f.ws, [{ from: `a/${n}.md`, to: `b/${n}.md` }], 1, true);
      await queueFolderLinks(ctx, f.ws, root._id, "old/place", 1);
    });
    const { queued: paths } = await claim(1);
    expect(paths).toHaveLength(122);
    expect(paths).toEqual(expect.arrayContaining(["a/59.md", "b/59.md", "old/place"]));
    await f.t.run(async (ctx) => await queueFileLinks(ctx, f.ws, [...Array(QUEUED_PATHS / 2).keys()].map((n) => ({ from: `c/${n}.md`, to: `d/${n}.md` })), 1, true));
    expect(await claim(2 + REPAIR_LEASE_MS)).toMatchObject({ inbound: true });
    expect((await claim(3 + 2 * REPAIR_LEASE_MS)).queued).toBeUndefined();
  });

  test("a note whose own move waits far down the queue counts as moved", async () => {
    const f = await fixture();
    f.store.seed(`${A}/y.md`, "[x](./x.md)\n");
    await seedTreeRows(f.t, f.ws, pathObjectsOf(f.store));
    const waiting = [...Array(60).keys()].map((n) => ({ from: `a/${n}.md`, to: `b/${n}.md` }));
    const first = { from: `${A}/x.md`, to: `${B}/x.md` };
    for (const move of [first, ...waiting, { from: `${B}/y.md`, to: `${A}/y.md` }]) await f.t.run(async (ctx) => await queueFileLinks(ctx, f.ws, [move], 1, true));
    const entry = (await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 1 }))!;
    expect(entry.pairs).toEqual([first]);
    await repairLinks(f.ctx, f.ws, f.store, OWNER, entry.pairs, entry.only, entry.inbound, entry.queued);
    expect(await text(f, `${A}/y.md`)).toBe("[x](./x.md)\n");
  });

  test("the real pass, through the file operation, leaves a moved note's own links as written and follows a still one's", async () => {
    const w = await pinnedWorld();
    await migrate(w);
    const operate = async (operation: Record<string, unknown>) =>
      (await w.t.action(internal.functions.files.runFileOperation, { workspaceId: w.pinned, scope: "private", operation: operation as never })) as { kind: string; text?: string };
    const own = "[about](./about.md)\n";
    for (const [path, body] of [[`${A}/about.md`, "A\n"], [`${B}/about.md`, "B\n"], [`${B}/x.md`, own], [`${A}/still.md`, "[x](./x.md)\n"]]) {
      expect((await operate({ kind: "write", path, text: body })).kind).not.toBe("error");
    }
    const after = async (inbound: boolean) => {
      await w.t.run(async (ctx) => await queueFileLinks(ctx, w.pinned, [{ from: `${A}/x.md`, to: `${B}/x.md` }], 1, inbound));
      await w.t.action(internal.functions.linkRepairs.repairWorkspace, { workspaceId: w.pinned });
      expect(await w.t.run(async (ctx) => await ctx.db.query("linkRepairs").collect())).toEqual([]);
      return (await operate({ kind: "read", path: `${B}/x.md` })).text;
    };
    expect(await after(true)).toBe(own);
    expect((await operate({ kind: "read", path: `${A}/still.md` })).text).toBe("[x](3-resources/x.md)\n");
    // The app's own move reads them from the old place, as before.
    expect(await after(false)).toBe("[about](../1-projects/launch/about.md)\n");
  }, 60_000);

  test("a folder restored from the trash queues nothing, however big", async () => {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      const root = (await ctx.db.query("nodes").collect()).find((row) => row.workspaceId === f.ws && row.kind === "folder")!;
      await queueFolderLinks(ctx, f.ws, root._id, ".context/trash/s1/launch", 1);
    });
    expect(await queued(f)).toEqual([]);
  });
});

describe("a note that cannot be saved", () => {
  const FROM = "1-projects/launch/sub/deep.md";
  const TO = "3-resources/deep.md";

  /** `deep.md` moved up a level, holding a relative link of its own; `keep.md` links to it and cannot be saved or read. */
  async function moved(broken: "put" | "get" | "none") {
    const f = await fixture();
    f.store.seed("1-projects/keep.md", "# Keep\n\nSee [deep](./launch/sub/deep.md).\n");
    f.store.seed(TO, "# Deep\n\nSee [codes](../../secret/codes.md).\n");
    await f.store.delete(FROM);
    const get = f.store.get.bind(f.store) as (...a: unknown[]) => Promise<unknown>;
    const put = f.store.put.bind(f.store) as (...a: unknown[]) => Promise<unknown>;
    // The note last read: a save of it writes its editing history first, under other keys.
    let at = "";
    f.store.get = (async (key: string, ...rest: unknown[]) => {
      if (!key.startsWith(".")) at = key;
      if (broken === "get" && key === "1-projects/keep.md") throw new Error("storage is away");
      return await get(key, ...rest);
    }) as never;
    f.store.put = (async (key: string, ...rest: unknown[]) => {
      if (broken === "put" && at === "1-projects/keep.md") throw new Error("storage is away");
      return await put(key, ...rest);
    }) as never;
    return { f, mend: () => void Object.assign(f.store, { get, put }) };
  }
  const read = async (f: Fixture, key: string) => await (await f.store.get(key))!.text();

  test.each(["put", "get"] as const)("is named by the pass, and the next one takes it alone (%s fails)", async (broken) => {
    const { f, mend } = await moved(broken);
    const first = await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: FROM, to: TO }]);
    expect(first).toMatchObject({ capped: false, failed: ["1-projects/keep.md"] });
    mend();
    const own = await read(f, TO);
    expect(own).toContain("[codes](../1-projects/secret/codes.md)");

    const second = await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: FROM, to: TO }], first.failed);
    expect(second).toMatchObject({ notes: 1, links: 1, failed: [] });
    expect(await read(f, "1-projects/keep.md")).toContain("[deep](../3-resources/deep.md)");
    expect(await read(f, TO)).toBe(own);
  });

  test("whose save landed though it answered an error is done, not taken again", async () => {
    const { f, mend } = await moved("none");
    const put = f.store.put.bind(f.store) as (...a: unknown[]) => Promise<unknown>;
    // The edit is kept in the note's history; writing its Markdown fails.
    f.store.put = (async (key: string, ...rest: unknown[]) => {
      if (key === TO) throw new Error("storage is away");
      return await put(key, ...rest);
    }) as never;
    const done = await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: FROM, to: TO }]);
    mend();
    expect(done.failed).toEqual([]);
    expect((await readDocument(f.store as never, TO)).text).toContain("[codes](../1-projects/secret/codes.md)");
  });
});

describe("the queue", () => {
  async function entry(f: Fixture, fields: { attempts?: number; leaseAt?: number } = {}): Promise<Id<"linkRepairs">> {
    return await f.t.run(async (ctx) =>
      await ctx.db.insert("linkRepairs", { workspaceId: f.ws, pairs: [{ from: "a.md", to: "b.md" }], attempts: 0, createdAt: 1, ...fields }),
    );
  }

  test("one pass at a time holds a workspace's queue", async () => {
    const f = await fixture();
    await entry(f);
    await entry(f);
    const now = 10 * REPAIR_LEASE_MS;
    const first = await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now });
    expect(first).not.toBeNull();
    expect(await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: now + 1 })).toBeNull();
    // A pass that stopped is taken over once its lease has run out.
    expect(await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: now + REPAIR_LEASE_MS })).not.toBeNull();
  });

  test("a workspace on a Mac keeps its queue untouched, and is worked through once it is back", async () => {
    const f = await fixture();
    await entry(f);
    await f.t.run((ctx) => ctx.db.patch(f.ws, { localServerHash: "a-mac" }));
    expect(await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 1 })).toBeNull();
    expect(await queued(f)).toMatchObject([{ attempts: 0 }]);
    await f.t.run((ctx) => ctx.db.patch(f.ws, { localServerHash: undefined }));
    expect(await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 2 })).not.toBeNull();
  });

  test("an entry whose notes failed waits, and is claimed again with those notes alone", async () => {
    const f = await fixture();
    const id = await entry(f);
    await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 1 });
    await f.t.mutation(internal.functions.linkRepairs.fail, { id, error: "NOTES_FAILED", only: ["c.md"] });
    expect(await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 2 })).toMatchObject({ id, only: ["c.md"] });
    // A later pass that fails whole keeps the names it was given.
    await f.t.mutation(internal.functions.linkRepairs.fail, { id, error: "REWRITE_CAPPED" });
    expect(await queued(f)).toMatchObject([{ only: ["c.md"], error: "REWRITE_CAPPED" }]);
  });

  test("a finished entry is gone, a failed one waits with its label, and one that keeps failing is dropped", async () => {
    const f = await fixture();
    const done = await entry(f);
    await f.t.mutation(internal.functions.linkRepairs.finish, { id: done });
    expect(await queued(f)).toEqual([]);

    const failing = await entry(f, { attempts: REPAIR_ATTEMPTS - 1 });
    const claimed = await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 1 });
    expect(claimed?.id).toBe(failing);
    await f.t.mutation(internal.functions.linkRepairs.fail, { id: failing, error: "REWRITE_CAPPED" });
    expect(await queued(f)).toMatchObject([{ attempts: REPAIR_ATTEMPTS, error: "REWRITE_CAPPED" }]);
    expect(await f.t.query(internal.functions.linkRepairs.report, {})).toEqual({
      entries: 1,
      files: 1,
      workspaces: 1,
      failing: { REWRITE_CAPPED: 1 },
    });

    expect(await f.t.mutation(internal.functions.linkRepairs.claim, { workspaceId: f.ws, now: 2 })).toBeNull();
    expect(await queued(f)).toEqual([]);
  });
});
