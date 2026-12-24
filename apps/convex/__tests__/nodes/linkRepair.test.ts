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
 *  - drop `forwardedTargets` there: a note moved after its sibling names the old folder;
 *  - drop its `live.has(path)` check: a link is sent past the note that lives at the path now;
 *  - drop `exists` there: a note moved away and straight back has its links sent to the folder it left;
 *  - drop its `narrowerVisibility` check: the team note names the private folder an earlier move filled;
 *  - drop `isPlumbing(from)` from `queueFolderLinks`: a restored folder queues its links;
 *  - drop `withAreaLine` from `fileOps/references.ts`: a project keeps naming its area's old folder.
 */

import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { readDocument, replaceText } from "@context/collaboration";
import { recordForwarding } from "../../../mcp/src/forwarding.js";
import { queueFolderLinks } from "../../functions/lib/nodes/folderLinks";
import { repairLinks } from "../../functions/lib/nodes/linkRepair";
import { REPAIR_ATTEMPTS, REPAIR_LEASE_MS, REPAIR_PAIRS } from "../../functions/linkRepairs";
import { OWNER, fixture, start, type Fixture } from "./moveFixture.helpers";
import { keyedFixture } from "./keyedFixture.helpers";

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

  // Two notes moved one after the other are two entries, and both have moved by the time either pass runs.
  test.each([["one", "two"], ["two", "one"]])("linked siblings moved as two entries still reach each other (%s first)", async (first, second) => {
    const f = await fixture();
    f.store.seed("3-resources/one.md", "# One\n\nSee [two](./two.md).\n");
    f.store.seed("3-resources/two.md", "# Two\n\nSee [one](./one.md).\n");
    const pair = (name: string) => ({ from: `1-projects/launch/${name}.md`, to: `3-resources/${name}.md` });
    await recordForwarding(f.store, [first, second].map((name) => ({ ...pair(name), kind: "note" as const })));

    await repairLinks(f.ctx, f.ws, f.store, OWNER, [pair(first)]);
    await repairLinks(f.ctx, f.ws, f.store, OWNER, [pair(second)]);

    expect(await (await f.store.get("3-resources/one.md"))!.text()).toMatch(/\[two\]\((\.\/)?two\.md\)/);
    expect(await (await f.store.get("3-resources/two.md"))!.text()).toMatch(/\[one\]\((\.\/)?one\.md\)/);
  });

  // An AI client moves a note back within a second, before the first pass runs: both passes then find it where it began.
  test("a note moved away and straight back keeps its links", async () => {
    const f = await fixture();
    f.store.seed("1-projects/launch/two.md", "# Two\n\nSee [the brief](./brief.md) and [deep](sub/deep.md).\n");
    const there = { from: "1-projects/launch/two.md", to: "3-resources/two.md" };
    const back = { from: there.to, to: there.from };
    await recordForwarding(f.store, [there, back].map((pair) => ({ ...pair, kind: "note" as const })));

    await repairLinks(f.ctx, f.ws, f.store, OWNER, [there]);
    await repairLinks(f.ctx, f.ws, f.store, OWNER, [back]);

    expect(await (await f.store.get("1-projects/launch/two.md"))!.text()).toContain("See [the brief](./brief.md) and [deep](sub/deep.md).");
  });

  test("an earlier move into a private folder is not spelled out in a team note", async () => {
    const f = await fixture();
    f.store.seed("1-projects/launch/two.md", "# Two\n\nSee [one](./one.md).\n");
    await recordForwarding(f.store, [{ from: "1-projects/launch/sub/one.md", to: "1-projects/secret/one.md", kind: "note" }]);

    await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: "1-projects/launch/sub/two.md", to: "1-projects/launch/two.md" }]);

    expect(await (await f.store.get("1-projects/launch/two.md"))!.text()).toContain("[one](./sub/one.md)");
  });

  test("a picture moved in an entry of its own is still found by the note moved after it", async () => {
    const f = await fixture();
    f.store.seed("3-resources/two.md", "# Two\n\n![plan](./plan.png)\n");
    await recordForwarding(f.store, [{ from: "1-projects/launch/plan.png", to: "3-resources/plan.png", kind: "note" }]);

    await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: "1-projects/launch/two.md", to: "3-resources/two.md" }]);

    expect(await (await f.store.get("3-resources/two.md"))!.text()).toMatch(/\((\.\/)?plan\.png\)/);
  });

  test("an earlier move is not followed past a note that lives at the path now", async () => {
    const f = await fixture();
    // `brief.md` lives in the launch folder, where another note of that name once moved away.
    f.store.seed("3-resources/two.md", "# Two\n\nSee [the brief](./brief.md).\n");
    await recordForwarding(f.store, [{ from: "1-projects/launch/brief.md", to: "3-resources/brief.md", kind: "note" }]);

    await repairLinks(f.ctx, f.ws, f.store, OWNER, [{ from: "1-projects/launch/two.md", to: "3-resources/two.md" }]);

    expect(await (await f.store.get("3-resources/two.md"))!.text()).toContain("[the brief](../1-projects/launch/brief.md)");
  });

  test("a folder restored from the trash queues nothing, however big", async () => {
    const f = await fixture();
    await f.t.run(async (ctx) => {
      const root = (await ctx.db.query("nodes").collect()).find((row) => row.workspaceId === f.ws && row.kind === "folder")!;
      await queueFolderLinks(ctx, f.ws, root._id, ".context/trash/s1/launch", 1);
    });
    expect(await queued(f)).toEqual([]);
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
