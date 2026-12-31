/**
 * The app's own reads and saves follow the id switch (`lib/noteIds/consoleLayer.ts`).
 *
 * The console builds its store in Convex, not through a gateway session. Its
 * hooks (`consoleIdLayoutHooks`) are the same layer's hooks, bound to the
 * workspace, and `storeForBinding` applies them (`idLayout`), so the switch
 * has to reach them here too, or "Switch to notes/" would change what an AI
 * client reads and nothing the app does. These cases wrap the test store with
 * the hooks the way the factory does.
 *
 * What is proved:
 *  - off keys there are no hooks, and the app's store is untouched;
 *  - on keys the app's create lands at its id key with a keyed row, and reads
 *    and saves go to that key, and a delete retires the row and its bytes.
 *
 * Sabotage: make `consoleIdLayoutHooks` return null for every mode and the
 * switched cases fail; drop `adopt` from the keys hooks and the create case
 * fails.
 */

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { withIdLayout } from "../../../mcp/src/store/idLayout.js";
import type { Id } from "../../_generated/dataModel";
import type { ActionCtx } from "../../_generated/server";
import { ADMIN_EMAILS_ENV_VAR } from "../../functions/lib/admin";
import { ObjectLacksCall } from "../../functions/lib/rowWatch/objectDoor";
import { consoleIdLayoutHooks } from "../../functions/lib/noteIds/consoleLayer";
import {
  ADMIN,
  boundWorkspace,
  bucket,
  chain,
  observeBucket,
  rowAt,
  runPass,
  storeWithHead,
  tester,
  type T,
} from "./noteIds.helpers";
import { ensureCopyRow } from "../../functions/lib/noteIds/state";

let previous: string | undefined;
beforeEach(() => {
  previous = process.env[ADMIN_EMAILS_ENV_VAR];
  process.env[ADMIN_EMAILS_ENV_VAR] = ADMIN;
  delete process.env.STORAGE_MOVER_ORIGIN;
});
afterEach(() => {
  if (previous === undefined) delete process.env[ADMIN_EMAILS_ENV_VAR];
  else process.env[ADMIN_EMAILS_ENV_VAR] = previous;
});

/** The calls the hooks make, answered by the real internal functions. */
function actionCtx(t: T): ActionCtx {
  return {
    runQuery: (fn: unknown, args: unknown) => (t.query as (f: unknown, a: unknown) => Promise<unknown>)(fn, args),
    runMutation: (fn: unknown, args: unknown) => (t.mutation as (f: unknown, a: unknown) => Promise<unknown>)(fn, args),
  } as unknown as ActionCtx;
}

/** The app's store as `storeForBinding` builds it: the test store, with the console's hooks applied. */
async function appStore<S extends object>(t: T, ws: Id<"workspaces">, store: S): Promise<S> {
  const hooks = await consoleIdLayoutHooks(actionCtx(t), ws);
  return hooks === null ? store : (withIdLayout(store, hooks as never) as S);
}

async function setMode(t: T, mode: "paths" | "ids" | "keys") {
  await t.run(async (ctx) => {
    const existing = await ctx.db.query("noteIdLayout").first();
    if (existing === null) await ctx.db.insert("noteIdLayout", { mode, paused: false, updatedAt: 1, updatedBy: "test" });
    else await ctx.db.patch(existing._id, { mode });
  });
}

/** The switch at `keys` and the flip begun: a keyed workspace. */
async function keyedWorkspace(t: T, ws: Id<"workspaces">) {
  await setMode(t, "keys");
  await t.run(async (ctx) => {
    const copies = await ensureCopyRow(ctx, ws);
    await ctx.db.patch(copies._id, { keyedAt: 1 });
  });
}

async function copied(t: T, ws: Id<"workspaces">) {
  const store = bucket({ "1-projects/a.md": "# A\n" });
  await observeBucket(t, ws, store);
  await runPass(chain(t, ws, store));
  const row = await rowAt(t, ws, "1-projects/a.md");
  const key = `notes/${row!.noteId}.md`;
  const asked: string[] = [];
  const watched = storeWithHead(store);
  const get = watched.get.bind(watched);
  watched.get = (async (k: string, ...rest: never[]) => {
    asked.push(k);
    return await (get as (...a: unknown[]) => Promise<unknown>)(k, ...rest);
  }) as typeof watched.get;
  return { store, watched, key, asked };
}

describe("the app's store and the id switch", () => {
  test("on keys, the app's new note lands at its own id key, never its path, and gets a keyed row", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "console-keys-create");
    const store = bucket({});
    await keyedWorkspace(t, ws);
    const wrapped = await appStore(t, ws, storeWithHead(store));
    await wrapped.put("1-projects/new.md", "# New\n");
    const row = await rowAt(t, ws, "1-projects/new.md");
    expect(row).toMatchObject({ kind: "file", storageKey: `notes/${row!.noteId}.md` });
    expect(new TextDecoder().decode(store.bytesOf(row!.storageKey!)!)).toBe("# New\n");
    expect(store.bytesOf("1-projects/new.md")).toBeNull();
  });

  test("on keys, the app reads a keyed note from its key, and a save moves the row's version", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "console-keys-read");
    const store = bucket({});
    await keyedWorkspace(t, ws);
    const wrapped = await appStore(t, ws, storeWithHead(store));
    await wrapped.put("1-projects/new.md", "# New\n");
    const row = (await rowAt(t, ws, "1-projects/new.md"))!;
    const object = (await wrapped.get("1-projects/new.md")) as { text(): Promise<string> };
    expect(await object.text()).toBe("# New\n");
    const saved = (await wrapped.put("1-projects/new.md", "# New, edited\n")) as { etag: string };
    expect(new TextDecoder().decode(store.bytesOf(row.storageKey!)!)).toBe("# New, edited\n");
    expect(await rowAt(t, ws, "1-projects/new.md")).toMatchObject({ etag: saved.etag, storageKey: row.storageKey });
  });

  test("on keys, an ordinary app delete is refused: the row and its key stay", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "console-keys-delete");
    const store = bucket({});
    await keyedWorkspace(t, ws);
    const wrapped = await appStore(t, ws, storeWithHead(store));
    await wrapped.put("1-projects/new.md", "# New\n");
    const { storageKey } = (await rowAt(t, ws, "1-projects/new.md"))!;
    await expect(wrapped.delete("1-projects/new.md")).rejects.toMatchObject({ name: "KeyedRetireRefused" });
    expect((await rowAt(t, ws, "1-projects/new.md"))!.goneAt).toBeUndefined();
    expect(store.bytesOf(storageKey!)).not.toBeNull();
  });

  test("on keys, only the trash's emptying (`retire: true`) retires the row and removes the note's key", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "console-keys-retire");
    const store = bucket({});
    await keyedWorkspace(t, ws);
    const wrapped = await appStore(t, ws, storeWithHead(store));
    await wrapped.put("1-projects/new.md", "# New\n");
    const { storageKey } = (await rowAt(t, ws, "1-projects/new.md"))!;
    // The trash's emptying is the only caller that passes `retire` (`idLayout.js`); the app's own type does not name it.
    await (wrapped.delete as (path: string, options: object) => Promise<unknown>)("1-projects/new.md", { retire: true });
    expect((await rowAt(t, ws, "1-projects/new.md"))!.goneAt).toBeDefined();
    expect(store.bytesOf(storageKey!)).toBeNull();
  });
});

describe("the console's parallel reads", () => {
  function fixture(failPath?: string) {
    const batches: string[][] = [];
    const ctx = {
      runQuery: async (_fn: unknown, { paths }: { paths: string[] }) => {
        batches.push(paths);
        if (failPath && paths.includes(failPath)) throw new Error("lookup failed");
        return {
          keyed: true,
          notes: paths.filter((path) => path.endsWith(".md")).map((path) => ({ path })),
          texHomes: paths.filter((path) => path === "__proto__").map((path) => ({ path, owner: "tex" })),
        };
      },
    } as unknown as ActionCtx;
    return { batches, ...consoleIdLayoutHooks(ctx, "test" as Id<"workspaces">) };
  }

  test("parallel paths share one query, each reader sees only its own answer, and a later read starts fresh", async () => {
    const { batches, lookupRead, lookup } = fixture();
    const a = lookupRead(["a.md"]);
    const home = lookupRead(["__proto__"]);
    const again = lookupRead(["a.md"]);
    const missing = lookupRead(["missing"]);
    await Promise.resolve();
    const later = lookupRead(["a.md"]);
    const writeProbe = lookup(["a.md"]);
    const note = { keyed: true, notes: { "a.md": { path: "a.md" } }, texHomes: {} };
    expect(await Promise.all([a, home, again, missing, later, writeProbe])).toEqual([
      note,
      { keyed: true, notes: {}, texHomes: { ["__proto__"]: "tex" } },
      note,
      { keyed: true, notes: {}, texHomes: {} },
      note,
      note,
    ]);
    expect(batches).toEqual([["a.md", "__proto__", "missing"], ["a.md"], ["a.md"]]);
  });

  test("a failed path still throws, without refusing its siblings", async () => {
    const { lookupRead } = fixture("bad.md");
    await Promise.all([
      expect(lookupRead(["bad.md"])).rejects.toThrow("lookup failed"),
      expect(lookupRead(["good.md"])).resolves.toMatchObject({ notes: { "good.md": { path: "good.md" } } }),
    ]);
  });

  test("fan-out is bounded per query", async () => {
    const { batches, lookupRead } = fixture();
    await Promise.all(Array.from({ length: 65 }, (_, i) => lookupRead([i + ".md"])));
    expect(batches.map((batch) => batch.length)).toEqual([32, 32, 1]);
  });
});

describe("signed-in reads from the authoritative object", () => {
  const workspaceId = "test" as Id<"workspaces">;
  const actorUserId = "viewer" as Id<"users">;
  const key = "notes/01905000-0000-7000-8000-000000000001.md";
  const fields = { scope: "team" as const, actorUserId, grantedNames: ["staff"], operation: { kind: "read", refreshOnMiss: false } };
  const readiness = { notesHome: "object" as const, notesBackfilledAt: 1 };
  function fixture(answer: unknown, moving = false, behind = false, args = fields) {
    const calls: unknown[] = [];
    const queries: unknown[] = [];
    const ctx = { runQuery: async (_fn: unknown, args: unknown) => {
      queries.push(args);
      return { keyed: true, notes: [], texHomes: [] };
    } } as unknown as ActionCtx;
    const lookupRows = async (request: unknown) => { calls.push(request); return answer; };
    const routing = { home: "object" as const, lookupRows };
    const active = { ...readiness, ...(behind ? { notesBehind: true as const } : {}) };
    return { calls, queries, ...consoleIdLayoutHooks(ctx, workspaceId, { routing, readiness: active, args, moves: Promise.resolve(moving ? [{}] : []) }) };
  }

  test.each(["read", "readMany", "search"])("%s uses object-only notes and hidden rows without asking the old tree", async (kind) => {
    const reader = fixture({ rows: [{ path: "a.md", found: true, etag: "v2", key }, { path: "b.md", found: false }] }, false, false, { ...fields, operation: { kind, refreshOnMiss: false } });
    const [a, b] = await Promise.all([reader.lookupRead(["a.md"]), reader.lookupRead(["b.md"])]);
    expect(a.notes["a.md"]).toMatchObject({ key, etag: "v2" });
    expect(b.notes).toEqual({});
    expect(reader.calls).toEqual([{ paths: ["a.md", "b.md"], scope: "team", audience: "member", groups: ["@staff"], userId: actorUserId }]);
    expect(reader.queries).toEqual([]);
  });

  test.each([{ behind: true, rows: [] }, { rows: [] }, { rows: [{ path: "wrong.md", found: false }] }, { rows: [{ path: "a.md", found: true, key: "bad" }] }])("a behind or incomplete answer never asks the older copy", async (answer) => {
    const reader = fixture(answer);
    await expect(reader.lookupRead(["a.md"])).rejects.toThrow();
    expect(reader.queries).toEqual([]);
  });

  test("unsettled rows use a guarded query for the move overlay or pending change", async () => {
    for (const reader of [fixture(null, true), fixture(null, false, true)]) {
      await reader.lookupRead(["a.md"]);
      expect(reader.calls).toEqual([]);
      expect(reader.queries).toEqual([{ workspaceId, paths: ["a.md"], requireCurrentCopy: true }]);
    }
  });

  test("a stopped mirror cannot answer while the workspace is moving", async () => {
    const t = tester();
    const ws = await boundWorkspace(t, "console-stale");
    await t.run(async (ctx) => {
      await ctx.db.insert("workspaceObjectHomes", { workspaceId: ws, home: "object", since: 1, treeCopyStoppedAt: 1 });
    });
    const reader = consoleIdLayoutHooks(actionCtx(t), ws, {
      routing: { home: "object", lookupRows: async () => ({ rows: [] }) },
      args: fields, readiness, moves: Promise.resolve([{}]),
    });
    await expect(reader.lookupRead(["a.md"])).rejects.toThrow("Workspace is updating");
  });

  test("a single-context search with index repair cannot narrow the shared index to one viewer", async () => {
    const reader = fixture(null, false, false, { ...fields, operation: { kind: "search", refreshOnMiss: true } });
    await reader.lookupRead(["a.md"]);
    expect(reader.calls).toEqual([]);
    expect(reader.queries).toEqual([{ workspaceId, paths: ["a.md"] }]);
  });

  test("the keyed layout probe needs no query", async () => {
    const reader = fixture(null);
    expect(await reader.lookup([".context/keyed-probe"])).toEqual({ keyed: true, notes: {}, texHomes: {} });
    expect(reader.queries).toEqual([]);
  });

  test("a guest never claims the caller's member identity, and a chat requires its own names", async () => {
    const guest = fixture({ rows: [{ path: "a.md", found: false }] }, false, false, {
      ...fields, grantedNames: ["#reads-as-guest"], operation: { kind: "readMany", refreshOnMiss: false },
    });
    await guest.lookupRead(["a.md"]);
    expect(guest.calls).toEqual([{ paths: ["a.md"], scope: "team", audience: "guest", groups: ["@#reads-as-guest"] }]);
    const chat = fixture(null, false, false, { ...fields, grantedNames: ["@#reads-as-chat"] });
    await chat.lookupRead(["a.md"]);
    expect(chat.calls).toEqual([]);
    expect(chat.queries).toEqual([{ workspaceId, paths: ["a.md"], requireCurrentCopy: true }]);
  });
});

test.each(["projectIndex", "projectMeaning"])("only an internal private %s projection uses the object's index keys", async (kind) => {
  const calls: string[][] = [];
  const old: unknown[] = [];
  const ctx = { runQuery: async (_fn: unknown, request: unknown) => {
    old.push(request);
    return { keyed: true, notes: [], texHomes: [] };
  } } as unknown as ActionCtx;
  const key = "notes/01905000-0000-7000-8000-000000000001.md";
  let unsupported = false;
  let behind = false;
  const indexKeys = async (paths: string[]) => {
    calls.push(paths);
    if (unsupported) throw new ObjectLacksCall("ws.rows.indexKeys");
    return { served: true, behind, rows: paths.map(path => ({ path, found: true, key, kind: "file", etag: "v2" })) };
  };
  const hooks = (args: { scope: "team" | "private"; actorUserId?: Id<"users">; grantedNames?: string[] }, moving = false) =>
    consoleIdLayoutHooks(ctx, "ws" as Id<"workspaces">, {
      args: { ...args, operation: { kind } },
      readiness: { notesHome: "object", notesBackfilledAt: 1 },
      routing: { home: "object", indexKeys, lookupRows: async () => { throw new Error("unexpected viewer"); } },
      moves: Promise.resolve(moving ? [{}] : []),
    });
  const service = hooks({ scope: "private" });
  expect((await service.lookupRead(["a.md", "b.md"])).notes["a.md"]).toMatchObject({ key });
  behind = true;
  await expect(service.lookupRead(["a.md"])).rejects.toThrow("Workspace is updating");
  expect(old).toEqual([]);
  await hooks({ scope: "team" }).lookupRead(["a.md"]);
  await hooks({ scope: "private", actorUserId: "viewer" as Id<"users"> }).lookupRead(["a.md"]);
  await hooks({ scope: "private", grantedNames: ["staff"] }).lookupRead(["a.md"]);
  await hooks({ scope: "private" }, true).lookupRead(["a.md"]);
  await service.lookup(["a.md"]);
  expect(calls).toEqual([["a.md", "b.md"], ["a.md"]]);
  expect(old).toHaveLength(5);
  unsupported = true;
  await service.lookupRead(["old.md"]);
  await service.lookupRead(["again.md"]);
  expect(calls).toHaveLength(3);
  expect(old.slice(-2)).toEqual([
    { workspaceId: "ws", paths: ["old.md"], requireCurrentCopy: true },
    { workspaceId: "ws", paths: ["again.md"], requireCurrentCopy: true },
  ]);
});
