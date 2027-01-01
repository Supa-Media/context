/**
 * The app's own file operations ask the workspace's object where a note is, where a new one is kept, and for its row
 * (`lib/noteIds/consoleLayer.ts`). Convex's rows, stopped since 2026-12-26, are never asked, and an object that can't
 * answer refuses the operation rather than reading as "no note here".
 *
 * Sabotage: judge nobody in `viewerOf` and the viewer cases fail; drop the `behind` check in `rowsFor` and the refusal
 * cases fail; take the `placed` path out of `adopt` and the built-in folder case fails.
 */

import { getFunctionName } from "convex/server";
import { describe, expect, test } from "vitest";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
// @ts-expect-error `?real` names the same module, past the stand-in.
import * as past from "../../functions/lib/noteIds/consoleLayer.ts?real";
import type * as Real from "../../functions/lib/noteIds/consoleLayer";

const { consoleIdLayoutHooks } = past as typeof Real;
const workspaceId = "test" as Id<"workspaces">;
const actorUserId = "viewer" as Id<"users">;
const noteId = "01905000-0000-7000-8000-000000000001";
const key = `notes/${noteId}.md`;
const found = (path: string) => ({ path, found: true, kind: "file", noteId, key, etag: "v2" });

type Answer = (op: string, fields: Record<string, unknown>) => unknown;

function layer(answer: Answer, args?: Partial<NonNullable<Real.ConsoleLayerRoute["args"]>>, pinned = true) {
  const calls: { op: string; fields: Record<string, unknown> }[] = [];
  // All Convex is asked: whether the workspace is somebody's own, and whether it is the pinned one.
  const ctx = { runQuery: async (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref).endsWith("isPinnedWorkspace") ? pinned : "shared"), runMutation: async () => { throw new Error("Convex's rows were written"); } } as unknown as ActionCtx;
  const call = async (op: string, fields: Record<string, unknown>) => {
    calls.push({ op, fields });
    return answer(op, fields);
  };
  const route = args === undefined ? {} : { args: { scope: "team" as const, operation: { kind: "write" }, ...args } };
  return { calls, ...consoleIdLayoutHooks(ctx, workspaceId, { routing: { call }, ...route }) };
}

/** An object holding `held`, which makes every note it is asked to. */
const holding = (...held: string[]): Answer => (op, fields) => {
  if (op === "ws.write.adopt") return { ok: true, adopted: true };
  if (op === "ws.write.wrote") return { ok: true };
  if (op === "ws.facts.rows") return { served: true, jobs: {}, roots: [] };
  const paths = fields.paths as string[];
  return { served: true, rows: paths.map((path) => (held.includes(path) ? found(path) : { path, found: false, absent: true })) };
};

describe("reads", () => {
  test("parallel paths share one call, each sees only its own answer, and a later read starts fresh", async () => {
    const { calls, lookupRead, lookup } = layer(holding("a.md"), {});
    const together = [lookupRead(["a.md"]), lookupRead(["__proto__"]), lookupRead(["a.md"]), lookupRead(["missing"])];
    await Promise.resolve();
    const later = lookupRead(["a.md"]);
    const probe = lookup(["a.md"]);
    const [a, odd, again, missing] = await Promise.all(together);
    expect(a!.notes["a.md"]).toMatchObject({ key, etag: "v2" });
    expect(again).toEqual(a);
    expect([odd!.notes, missing!.notes]).toEqual([{}, {}]);
    expect((await later).notes["a.md"]).toBeDefined();
    expect((await probe).notes["a.md"]).toBeDefined();
    expect(calls.map(({ fields }) => fields.paths)).toContainEqual(["a.md", "__proto__", "missing"]);
    expect(calls).toHaveLength(3);
  });

  test("a failed path still throws, without refusing its siblings", async () => {
    const { lookupRead } = layer((op, fields) => {
      if ((fields.paths as string[]).includes("bad.md")) throw new Error("lookup failed");
      return holding("good.md")(op, fields);
    }, {});
    await Promise.all([
      expect(lookupRead(["bad.md"])).rejects.toThrow("lookup failed"),
      expect(lookupRead(["good.md"])).resolves.toMatchObject({ notes: { "good.md": { key } } }),
    ]);
  });

  test("fan-out is bounded per call", async () => {
    const { calls, lookupRead } = layer(holding(), {});
    await Promise.all(Array.from({ length: 65 }, (_, i) => lookupRead([`${i}.md`])));
    expect(calls.map(({ fields }) => (fields.paths as string[]).length)).toEqual([32, 32, 1]);
  });

  test.each(["read", "readMany"])("%s for somebody is judged for them by the object, and a hidden note is a miss", async (kind) => {
    const reader = layer((_op, fields) => ({ rows: (fields.paths as string[]).map((path) => (path === "a.md" ? found(path) : { path, found: false })) }), {
      actorUserId, grantedNames: ["staff"], operation: { kind },
    });
    const [a, b] = await Promise.all([reader.lookupRead(["a.md"]), reader.lookupRead(["b.md"])]);
    expect(a.notes["a.md"]).toMatchObject({ key, etag: "v2" });
    expect(b.notes).toEqual({});
    expect(reader.calls).toEqual([{ op: "ws.rows.lookup", fields: { paths: ["a.md", "b.md"], scope: "team", audience: "member", groups: ["@staff"], userId: actorUserId } }]);
  });

  test("a guest never claims the caller's member identity, and a chat is judged by the store's rules", async () => {
    const guest = layer(holding(), { actorUserId, grantedNames: ["#reads-as-guest"], operation: { kind: "readMany" } });
    await guest.lookupRead(["a.md"]);
    expect(guest.calls[0]!.fields).toEqual({ paths: ["a.md"], scope: "team", audience: "guest", groups: ["@#reads-as-guest"] });
    const chat = layer(holding(), { actorUserId, grantedNames: ["@#reads-as-chat"], operation: { kind: "read" } });
    await chat.lookupRead(["a.md"]);
    expect(chat.calls[0]!.op).toBe("ws.rows.indexKeys");
  });

  test.each([
    { served: true, behind: true, rows: [found("a.md")] },
    { served: false },
    { served: true, rows: [] },
    { served: true, rows: [{ path: "wrong.md", found: false }] },
    { served: true, rows: [{ path: "a.md" }] },
    { served: true, rows: [{ path: "a.md", found: true, key: "bad" }] },
    null,
  ])("an object that is behind or answers short refuses, and never reads as no note: %j", async (answer) => {
    for (const kind of ["read", "write"]) {
      const { lookup, lookupRead } = layer(() => answer, { actorUserId, operation: { kind } });
      await expect(lookupRead(["a.md"])).rejects.toThrow("Try again shortly");
      await expect(lookup(["a.md"])).rejects.toThrow("Try again shortly");
    }
  });

  test("the keyed layout probe asks nothing", async () => {
    const { calls, lookup } = layer(() => null, {});
    expect(await lookup([".context/keyed-probe"])).toEqual({ keyed: true, notes: {}, texHomes: {} });
    expect(calls).toEqual([]);
  });
});

describe("writes", () => {
  const note = { path: "1-projects/new.md", noteId, key, etag: "v1", size: 3, at: 5 };

  test("a note that is there is found in one call, and its save is recorded there", async () => {
    const { calls, lookup, wrote } = layer(holding(note.path), {});
    expect((await lookup([note.path])).notes[note.path]).toMatchObject({ key });
    expect(await wrote({ path: note.path, key, etag: "v3", keyed: true, size: 4, at: 6 })).toEqual({ recorded: true });
    expect(calls.map(({ op }) => op)).toEqual(["ws.rows.indexKeys", "ws.write.wrote"]);
    expect(calls[1]!.fields).toEqual({ path: note.path, key, etag: "v3", keyed: true, size: 4, at: 6 });
  });

  test("a new note is made in the object, as wide as its folder unless the writer asked for less", async () => {
    const { calls, lookup, adopt } = layer(holding(), {});
    expect(await lookup([note.path])).toMatchObject({ notes: {}, texHomes: {} });
    expect(await adopt(note)).toEqual({ adopted: true, taken: null });
    await adopt({ ...note, tier: "private" });
    const made = calls.filter(({ op }) => op === "ws.write.adopt").map(({ fields }) => fields);
    expect(made[0]).toEqual({ ...note, tier: "team", workspaceKind: "shared" });
    expect(made[1]).toMatchObject({ tier: "private" });
  });

  test("a new note in a Tex folder is named the Tex object it is kept in", async () => {
    const { lookup } = layer((op, fields) => (op === "ws.rows.lookup" ? { rows: [{ path: "tex/a.md", found: false, absent: true, texHome: "person:test" }] } : holding()(op, fields)), {});
    expect((await lookup(["tex/a.md"])).texHomes).toEqual({ "tex/a.md": "person:test" });
  });

  test("a chat's home the object can't name places nothing", async () => {
    const { lookup } = layer((op, fields) => (op === "ws.rows.lookup" ? { rows: [{ path: "tex/groups/a-b-c/n.md", found: false }] } : holding()(op, fields)), {});
    await expect(lookup(["tex/groups/a-b-c/n.md"])).rejects.toThrow("Try again shortly");
    // No other workspace keeps chats' homes, so there it is a note like any other.
    const elsewhere = layer((op, fields) => (op === "ws.rows.lookup" ? { rows: [{ path: "tex/groups/a-b-c/n.md", found: false }] } : holding()(op, fields)), {}, false);
    expect(await elsewhere.lookup(["tex/groups/a-b-c/n.md"])).toEqual({ keyed: true, notes: {}, texHomes: {} });
  });

  test("a name taken meanwhile answers what holds it", async () => {
    let asked = 0;
    const { lookup, adopt } = layer((op, fields) => {
      if (op === "ws.write.adopt") return { ok: false, code: "DEFER", reason: "taken" };
      if (op === "ws.rows.indexKeys") asked += 1;
      return (asked > 1 ? holding(note.path) : holding())(op, fields);
    }, {});
    await lookup([note.path]);
    expect(await adopt(note)).toMatchObject({ adopted: false, taken: { state: "keyed", key } });
  });

  test("an adoption with no answer is asked once more, and then may have landed", async () => {
    const { calls, adopt } = layer((op) => {
      if (op === "ws.write.adopt") throw new Error("cut off");
      return null;
    }, {});
    await expect(adopt(note)).rejects.toMatchObject({ mayHaveLanded: true });
    expect(calls).toHaveLength(2);
  });

  test("any other refusal refuses the save", async () => {
    const { adopt } = layer((op) => (op === "ws.write.adopt" ? { ok: false, code: "DEFER", reason: "wider_here" } : null), {});
    await expect(adopt({ ...note, tier: "private" })).rejects.toThrow("Try again shortly");
  });

  test("a first layout and a landing are private unless asked otherwise, and a landing makes no twin", async () => {
    const first = layer(holding());
    await first.adopt(note);
    expect(first.calls[0]!.fields).toMatchObject({ tier: "private", firstLayout: true });
    const landing = layer(holding(), { operation: { kind: "contextMoveImport" } });
    await landing.adopt(note);
    expect(landing.calls[0]!.fields).toMatchObject({ tier: "private", noTwin: true });
  });
});
