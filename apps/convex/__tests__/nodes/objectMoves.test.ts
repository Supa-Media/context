/**
 * The moves a file operation still asks for are made in the workspace's object (`functions/lib/nodes/objectMoves.ts`):
 * a plugin's rename and delete, and the undo of a new folder, end to end on a real object; and how each of the object's
 * answers is read, a lost one included.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - ask once only, and the lost-answer cases fail;
 *  - read `NOT_FOUND` as landed on the first ask, and the refusal table fails;
 *  - attach the calls for every operation, and the last case fails.
 */

import { whereTrashed } from "../rowEdits.helpers";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../_generated/api";
import type { ActionCtx } from "../../_generated/server";
import type { Id } from "../../_generated/dataModel";
import { clearanceOf } from "../../functions/lib/clearance";
import type { FileStore } from "../../functions/lib/fileOps";
import { attachObjectMoves, objectMoves } from "../../functions/lib/nodes/objectMoves";
import { judgeFor } from "../../../mcp/src/workspaceStore/serve.js";
import { runWriteOp } from "../../../mcp/src/workspaceStore/serveWrites.js";
import { WRITE_OPS } from "../../../mcp/src/workspaceStore/writeOps.js";
import { asUser, drainScheduled, TEST_GATEWAY_SECRET } from "../fixtures.helpers";
import { holdsAll, objectHomeWorkspace } from "../objectHomeWorkspace.helpers";
import { drain } from "../workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const OWNER = clearanceOf("private");

/** `objectMoves` over a client that gives `answers` in turn; an `Error` is thrown. */
function over(...answers: unknown[]) {
  const asked: { op: string; body: unknown }[] = [];
  const give = (op: string) => async (body: unknown) => {
    asked.push({ op, body });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  return { asked, moves: objectMoves({ write: { move: give("move"), trash: give("trash") } } as never, "u1") };
}

const moving = { from: "a/x.md", to: "b/x.md", clearance: OWNER };

describe("how an answer is read", () => {
  test.each([
    ["NOT_FOUND", "FILE_NOT_FOUND"],
    ["HIDDEN", "FILE_NOT_FOUND"],
    ["TAKEN", "DESTINATION_EXISTS"],
    ["TWIN", "DESTINATION_EXISTS"],
    ["CHANGED", "CONFLICT"],
    ["MOVE_NOT_ALLOWED", "MOVE_NOT_ALLOWED"],
    ["MOVE_VIEW_ONLY", "MOVE_VIEW_ONLY"],
    ["OWN_FOLDER", "PATH_INVALID"],
    ["ARCHIVE_STAYS", "PATH_INVALID"],
    ["BUILT_IN_ARCHIVED", "PATH_INVALID"],
    ["INVALID", "PATH_INVALID"],
  ])("%s refuses the move as %s, asked once", async (code, refusal) => {
    const { asked, moves } = over({ ok: false, code });
    await expect(moves.move(moving)).rejects.toMatchObject({ code: refusal });
    expect(asked).toHaveLength(1);
  });

  test.each(["NOT_READY", "UNKEYED", "SOMETHING_NEW"])("%s is a fault to try again, never a refusal", async (code) => {
    const { moves } = over({ ok: false, code });
    const error = await moves.trash({ path: "a/x.md", clearance: OWNER }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: string }).code).toBeUndefined();
    expect((error as Error).message).toMatch(/Try again in a moment/);
  });

  test("it is asked as the caller, with the version read", async () => {
    const { asked, moves } = over({ ok: true, to: "b/x.md", etag: "e2" });
    expect(await moves.move({ ...moving, expectedEtag: "e1" })).toEqual({ from: "a/x.md", to: "b/x.md", paths: ["b/x.md"], etag: "e2" });
    expect(asked).toEqual([{ op: "move", body: { from: "a/x.md", to: "b/x.md", expectedEtag: "e1", scope: "private", groups: [], userId: "u1" } }]);
  });

  test("a lost answer is asked once more: nothing at the old name then means the first ask landed", async () => {
    const moved = over(new Error("reset"), { ok: false, code: "NOT_FOUND" });
    expect(await moved.moves.move(moving)).toMatchObject({ to: "b/x.md" });
    expect(moved.asked).toHaveLength(2);
    const trashed = over(new Error("reset"), { ok: false, code: "NOT_FOUND" });
    expect(await trashed.moves.trash({ path: "a/x.md", clearance: OWNER })).toMatchObject({ paths: ["a/x.md"] });
    const twice = over(new Error("reset"), new Error("reset again"), { ok: true });
    await expect(twice.moves.move(moving)).rejects.toThrow("reset again");
    expect(twice.asked).toHaveLength(2);
  });

  test("a move that landed with its audit line still owed is a move that landed", async () => {
    const { asked, moves } = over({ ok: false, code: "MIRROR_PENDING", answer: { ok: true, to: ".context/trash/s/a/x.md" } });
    expect(await moves.trash({ path: "a/x.md", clearance: OWNER })).toEqual({ from: "a/x.md", to: ".context/trash/s/a/x.md", paths: ["a/x.md"] });
    expect(asked).toHaveLength(1);
  });
});

test("only the operations that still move something are handed the calls", () => {
  vi.stubEnv("STORAGE_MOVER_ORIGIN", "https://gateway.example.invalid");
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  const has = (kind: string) => {
    const store = {} as FileStore;
    attachObjectMoves({} as ActionCtx, { workspaceId: "w" as Id<"workspaces">, actorUserId: "u", operation: { kind } }, store);
    return "objectMoves" in store;
  };
  expect(["pluginRename", "pluginDelete", "removeNewFolder", "contextMoveDelete", "contextMoveFinish"].map(has)).toEqual([true, true, true, true, true]);
  expect(["read", "write", "createFolder", "contextMoveImport"].map(has)).toEqual([false, false, false, false]);
  // Nobody sees nothing in the object, so a caller that names nobody is a fault, never "not found".
  expect(() => attachObjectMoves({} as ActionCtx, { workspaceId: "w" as Id<"workspaces">, operation: { kind: "pluginRename" } }, {} as FileStore)).toThrow(/names nobody/);
});

describe("on a real object", { timeout: 60_000 }, () => {
  async function ready() {
    const w = await objectHomeWorkspace();
    await holdsAll(w);
    const as = asUser(w.t, w.owner);
    const files = api.functions.files;
    const run = (operation: Record<string, unknown>) =>
      w.t.action(internal.functions.files.runFileOperation, { workspaceId: w.workspaceId, scope: "private", actorUserId: w.owner, operation } as never);
    const settle = async () => {
      await drainScheduled(w.t);
      await drain(w.t, w.workspaceId);
    };
    const save = async (path: string, text: string) => {
      await as.action(files.writeNote, { workspaceId: w.workspaceId, path, text });
      await settle();
      // The version a read hands out, which is what a plugin holds.
      return ((await run({ kind: "read", path })) as unknown as { etag: string }).etag;
    };
    /** Every live name the object holds under `prefix`. */
    const names = (prefix: string) => {
      const sql = w.stores.get(`workspace:${w.workspaceId}`)!.sql as unknown as { exec: (query: string) => { toArray: () => { path: string }[] } };
      return sql.exec("SELECT path FROM ws_rows WHERE gone = 0 AND kind = 'file'").toArray().map((row) => row.path).filter((path) => path.startsWith(prefix)).sort();
    };
    const audits = () =>
      w.t.run(async (ctx) => (await ctx.db.query("auditEvents").collect()).filter((line) => line.actorUserId === w.owner && line.action !== "file.create").map((line) => [line.action, line.paths]));
    return { ...w, audits, as, run, save, settle, names };
  }

  /** The team reads `1-projects`, and what is needed to land notes there and ask what the team sees. */
  function landings(w: Awaited<ReturnType<typeof ready>>) {
    const held = w.stores.get(`workspace:${w.workspaceId}`) as never as { rows: never; access: never };
    const opened = runWriteOp(held as never, WRITE_OPS["ws.write.access"], { workspaceId: w.workspaceId, path: "1-projects", kind: "folder", base: "team", workspaceKind: "shared", actor: { role: "owner" } } as never);
    expect(opened).toMatchObject({ answer: { ok: true } });
    const teamSees = (path: string) => judgeFor(held.rows, { scope: "team", groups: [] } as never, null, held.access).sees({ path } as never);
    expect(teamSees("1-projects/plan.md")).toBe(true);
    const note = (destination: string, sourceVisibility: string) =>
      ({ source: `a/${destination}`, destination, bytes: new TextEncoder().encode("# N\n").buffer, etag: "e", sourceVisibility });
    return { teamSees, note, land: (...objects: unknown[]) => w.run({ kind: "contextMoveImport", objects }) };
  }

  test("a plugin's rename and delete move the note in the object, at the version it was read at", async () => {
    const w = await ready();
    const etag = await w.save("1-projects/draft.md", "# Draft\n");
    await expect(w.run({ kind: "pluginRename", from: "1-projects/draft.md", to: "1-projects/final.md", expectedEtag: "stale" })).rejects.toThrow();
    expect(w.names("1-projects/")).toEqual(["1-projects/draft.md", "1-projects/plan.md"]);

    await w.run({ kind: "pluginRename", from: "1-projects/draft.md", to: "1-projects/final.md", expectedEtag: etag });
    expect(w.names("1-projects/")).toEqual(["1-projects/final.md", "1-projects/plan.md"]);
    // An old link to it is followed, as after anybody's rename.
    expect(await w.t.query(internal.functions.smallData.ledger, { workspaceId: w.workspaceId })).toMatchObject([{ from: "1-projects/draft.md", to: "1-projects/final.md" }]);

    await expect(w.run({ kind: "pluginRename", from: "1-projects/final.md", to: "1-projects/plan.md", expectedEtag: etag })).rejects.toThrow();
    await w.run({ kind: "pluginDelete", path: "1-projects/final.md", expectedEtag: etag });
    expect(w.names("1-projects/")).toEqual(["1-projects/plan.md"]);
    expect(w.names(".context/trash/")).toEqual([expect.stringMatching(/\/1-projects\/final\.md$/)]);
    // The object tells the control plane, which keeps the audit trail: the person, what they did and how much.
    expect(await w.audits()).toEqual([["file.move", ["1-projects/draft.md", "1-projects/final.md"]], ["file.archive", expect.anything()]]);
  });

  // Convex has no row for any of these. Who may see each is the object's own test (`apps/mcp/test/trashListRoute.test.mjs`).
  // Sabotage (checked): `placeOf` asking as the owner, at `private`, for everybody.
  test("a trashed note made in the object is found and read back by whoever could read it, and nobody else", async () => {
    const w = await ready();
    const store = w.stores.get(`workspace:${w.workspaceId}`) as never as Parameters<typeof runWriteOp>[0];
    const [open, inherits, closed] = ["1-projects/open.md", "1-projects/shared/inherits.md", "1-projects/closed.md"] as const;
    const paths = [open, inherits, closed];
    const etags = new Map<string, string>();
    for (const path of paths) etags.set(path, await w.save(path, `# ${path}\n`));
    const set = (path: string, kind: "file" | "folder", base: "team" | "private") =>
      expect(runWriteOp(store, WRITE_OPS["ws.write.access"], { workspaceId: w.workspaceId, path, kind, base, workspaceKind: "shared", actor: { role: "owner" } } as never))
        .toMatchObject({ answer: { ok: true } });
    set(open, "file", "team");
    set("1-projects/shared", "folder", "team");
    set(closed, "file", "private");
    // No setting is written after a trash: that would draw the rules again and hide a note judged by the wrong ones.
    for (const path of paths) await w.run({ kind: "pluginDelete", path, expectedEtag: etags.get(path)! });
    await w.settle();
    const userId = await w.t.run(async (ctx) => {
      const id = await ctx.db.insert("users", { email: "member@example.test", emailVerificationTime: 1 } as never);
      await ctx.db.insert("workspaceMembers", { workspaceId: w.workspaceId, userId: id, role: "member", joinedAt: 1 });
      return id;
    });
    // The object decides by its own list of members.
    (store as unknown as { members: { put: (table: string, rows: unknown[]) => unknown } }).members.put("members", [
      { userId: w.owner, personalWorkspaceId: w.workspaceId, role: "owner", groups: [], at: 1 },
      { userId, personalWorkspaceId: w.workspaceId, role: "member", groups: [], at: 1 },
    ]);
    const member = asUser(w.t, userId);
    const read = async (who: typeof member, path: string) => (await who.action(api.functions.trashedNotes.readTrashedNote, { workspaceId: w.workspaceId, path })).text;
    for (const path of paths) {
      expect(await whereTrashed(w.as, w.workspaceId, path)).toMatchObject({ byYou: true, trash: expect.stringContaining(`/${path}`) });
      expect(await read(w.as, path)).toBe(`# ${path}\n`);
    }
    for (const path of [open, inherits]) {
      expect(await whereTrashed(member, w.workspaceId, path)).toMatchObject({ byYou: false, eraseAt: expect.any(Number) });
      expect(await read(member, path)).toBe(`# ${path}\n`);
    }
    expect(await whereTrashed(member, w.workspaceId, closed)).toBeNull();
    await expect(read(member, closed)).rejects.toMatchObject({ data: { code: "FILE_NOT_FOUND" } });
    // A path that is not stored as written is nobody's note.
    expect(await whereTrashed(w.as, w.workspaceId, `1-projects/shared/../closed.md`)).toBeNull();
  });

  test("a note that got its name in the object leaves for another workspace by that name, and lands only on a free one", async () => {
    const w = await ready();
    const etag = await w.save("1-projects/draft.md", "# Draft\n");
    // Only the object hears of this rename: Convex's own list still says draft.md.
    await w.run({ kind: "pluginRename", from: "1-projects/draft.md", to: "1-projects/final.md", expectedEtag: etag });
    const across = (operation: Record<string, unknown>) =>
      w.t.action(internal.functions.files.runFileOperation, { workspaceId: w.workspaceId, scope: "private", grantedNames: [], actorUserId: w.owner, operation } as never) as Promise<unknown>;

    const out = (await across({ kind: "contextMoveExport", from: "1-projects/final.md", to: "x/final.md", skip: [] })) as { objects: { source: string; etag: string; bytes: ArrayBuffer }[] };
    expect(out.objects.map(({ source, bytes }) => [source, new TextDecoder().decode(bytes)])).toEqual([["1-projects/final.md", "# Draft\n"]]);

    const landing = { ...out.objects[0], destination: "1-projects/final.md" };
    expect(await across({ kind: "contextMoveImport", objects: [landing] })).toMatchObject({ landed: [], failure: { code: "DESTINATION_EXISTS" } });

    const { source: path, etag: version } = out.objects[0]!;
    expect(await across({ kind: "contextMoveDelete", sources: [{ path, etag: "stale" }] })).toMatchObject({ deleted: [], conflicts: [path] });
    expect(await across({ kind: "contextMoveDelete", sources: [{ path, etag: version }] })).toMatchObject({ deleted: [path], conflicts: [] });
    expect(w.names("1-projects/")).toEqual(["1-projects/plan.md"]);
  });

  // Sabotage: drop `narrowArrivals` and the team reads the note.
  test("a private note that lands in a folder the team reads stays private, and a name in use keeps its own access", async () => {
    const w = await ready();
    const { teamSees, land, note: at } = landings(w);
    const note = (name: string, sourceVisibility: string) => at(`1-projects/${name}`, sourceVisibility);
    // One batch, then the next at once: nothing waits for the control plane to hear of the first.
    expect(await land(note("secret.md", "private"), note("open.md", "team"))).toMatchObject({ failure: null });
    expect(await land(note("sub/deep.md", "private"))).toMatchObject({ failure: null });
    expect(await land(note("plan.md", "private"))).toMatchObject({ landed: [], failure: { code: "DESTINATION_EXISTS" } });
    await w.settle();
    expect(w.names("1-projects/")).toEqual(["1-projects/open.md", "1-projects/plan.md", "1-projects/secret.md", "1-projects/sub/deep.md"]);
    expect(["secret.md", "sub/deep.md", "open.md", "plan.md"].map((name) => teamSees(`1-projects/${name}`))).toEqual([false, false, true, true]);
  });

  // Sabotage: drop `newOnly` and the note already there is closed to the team.
  test("a private note bound for a name in use in other capitals leaves the note there as open as it was", async () => {
    const w = await ready();
    const { teamSees, land, note } = landings(w);
    expect(await land(note("1-projects/Plan.md", "private"))).toMatchObject({ landed: [], failure: { code: "DESTINATION_EXISTS" } });
    expect(teamSees("1-projects/plan.md")).toBe(true);
    expect(w.names("1-projects/")).toEqual(["1-projects/plan.md"]);
    // With the move's own root it is refused as a taken root is, so a drag goes on to the next free name.
    await expect(w.run({ kind: "contextMoveImport", objects: [note("1-projects/Plan.md", "team")], root: "1-projects/Plan.md" })).rejects.toThrow(/DESTINATION_EXISTS/);
  });

  // Sabotage: drop `contextMoveImport` from the job lens and both are refused as "updating", on every try.
  test("a landing under a built-in folder's default name is made, and reported, in the folder doing that job", async () => {
    const w = await ready();
    const { teamSees, land, note } = landings(w);
    expect(await land(note("projects/open.md", "team"), note("projects/secret.md", "private"))).toMatchObject({
      landed: [{ destination: "1-projects/open.md" }, { destination: "1-projects/secret.md" }],
      failure: null,
    });
    expect([teamSees("1-projects/open.md"), teamSees("1-projects/secret.md")]).toEqual([true, false]);
    expect(w.names("projects/")).toEqual([]);
  });

  // Sabotage: ask once only, and the row stands with its text deleted from under it.
  test("a landing whose answer is lost is asked again, and lands once with its text", async () => {
    const w = await ready();
    const { land, note } = landings(w);
    const through = globalThis.fetch;
    let lost = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const answer = await through(input as never, init);
      // The adoption is the only call that names a note's id and its tier.
      const sent = init?.body && typeof init.body !== "string" ? new TextDecoder().decode(new Uint8Array(init.body as ArrayBuffer)) : "";
      if (lost === 0 && sent.includes('"noteId"') && sent.includes('"tier"')) {
        lost += 1;
        throw new TypeError("connection dropped");
      }
      return answer;
    });
    expect(await land(note("1-projects/new.md", "team"))).toMatchObject({ landed: [{ destination: "1-projects/new.md" }], failure: null });
    expect(lost).toBe(1);
    await w.settle();
    expect(await w.run({ kind: "read", path: "1-projects/new.md" })).toMatchObject({ text: "# N\n" });
  });

  test("a plugin renames and deletes through its own door, as the person running it", async () => {
    const w = await ready();
    const etag = await w.save("1-projects/draft.md", "# Draft\n");
    const at = ".obsidian/plugins/tidy";
    w.backend.seed(`${at}/manifest.json`, JSON.stringify({ id: "tidy", name: "Tidy", version: "1.0.0" }));
    w.backend.seed(`${at}/main.js`, 'const { Plugin } = require("obsidian"); class Tidy extends Plugin {}');
    const { workspaceId } = w;
    const plugins = api.functions.obsidianPlugins;
    const found = await w.as.action(api.functions.files.listObsidianPlugins, { workspaceId });
    const bundle = { workspaceId, pluginId: "tidy", bundleFingerprint: found.plugins[0].bundleFingerprint! };
    await w.as.action(plugins.approvePlugin, { ...bundle, capabilities: ["vault:read", "vault:rename", "vault:delete"], networkHosts: [] });
    const { runtimeToken } = await w.as.action(plugins.loadPluginBundle, bundle);
    const ask = (requestId: string, operation: Record<string, unknown>) =>
      w.as.action(plugins.executePluginRequest, { runtimeToken, request: { version: 1, requestId, operation } } as never);
    expect(await ask("r1", { kind: "vault.rename", from: "1-projects/draft.md", to: "1-projects/final.md", expectedEtag: etag })).toMatchObject({ ok: true, result: { kind: "moved" } });
    expect(w.names("1-projects/")).toEqual(["1-projects/final.md", "1-projects/plan.md"]);
    expect(await ask("d1", { kind: "vault.delete", path: "1-projects/final.md", expectedEtag: etag })).toMatchObject({ ok: true });
    expect(w.names("1-projects/")).toEqual(["1-projects/plan.md"]);
  });

  test("undoing a new folder puts it in the trash, and one holding anything else is kept", async () => {
    const w = await ready();
    const at = { workspaceId: w.workspaceId, path: "1-projects/hiring" };
    await w.run({ kind: "createFolder", path: at.path });
    await w.settle();
    await w.save("1-projects/hiring/plan.md", "# Plan\n");
    await expect(w.as.action(api.functions.folders.undoNewFolder, at)).rejects.toThrow(/FOLDER_NOT_EMPTY|kept/);
    expect(w.names("1-projects/hiring/")).toEqual(["1-projects/hiring/about.md", "1-projects/hiring/plan.md"]);

    const empty = { workspaceId: w.workspaceId, path: "1-projects/empty" };
    await w.run({ kind: "createFolder", path: empty.path });
    await w.settle();
    expect(await w.as.action(api.functions.folders.undoNewFolder, empty)).toMatchObject({ kind: "deleted", paths: ["1-projects/empty"] });
    expect(w.names("1-projects/empty/")).toEqual([]);
    expect(w.names(".context/trash/")).toEqual([expect.stringMatching(/\/1-projects\/empty\/about\.md$/)]);
  });
});
