/**
 * A note the app makes or saves in a workspace whose notes live in its object lands in the object
 * (`functions/lib/rowWatch/consoleRouting.ts`), the copy the gateway reads and shared editing opens.
 *
 * The console's credential names no workspace, and the store factory routes nothing for a binding without one, so
 * until 2026-11-02 every such write went to the bucket alone: the gateway answered "not found" for a note the app
 * had just made, and the editor, waiting on shared editing, never let anyone type into it.
 *
 * The whole path is real: the app's action, the S3 store against a memory backend, the gateway's door and a workspace
 * object on node:sqlite.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import { keyAtPath } from "./files/keyedNotes.helpers";
import { asUser, copyTree, FAKE_STORAGE, TEST_GATEWAY_SECRET } from "./fixtures.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";
import { workspaceFacts } from "../../mcp/src/workspaceStore/facts.js";
import { setHome, world } from "./workspaceObjectWorld.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const GATEWAY = "https://gateway.example.invalid";

/** A bound, keyed workspace on the memory bucket, with the object world's door beside it, its notes in its object. */
async function objectHomeWorkspace() {
  const w = await world();
  const door = globalThis.fetch;
  const backend: MemoryS3 = memoryS3(FAKE_STORAGE.bucket);
  backend.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  backend.seed("1-projects/plan.md", "# Plan\n");
  const encryptedSecretAccessKey = await encryptSecret(FAKE_STORAGE.secretAccessKey, requireKeyset(), { workspaceId: w.workspaceId });
  await w.t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId: w.workspaceId,
      provider: FAKE_STORAGE.provider,
      endpoint: FAKE_STORAGE.endpoint,
      region: FAKE_STORAGE.region,
      bucket: FAKE_STORAGE.bucket,
      accessKeyId: FAKE_STORAGE.accessKeyId,
      encryptedSecretAccessKey,
      capabilities: { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true },
      status: "connected" as const,
      lastVerifiedAt: Date.now(),
      boundBy: w.owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );
  // The tree is copied and keyed against the bucket alone, as it was before the workspace moved.
  vi.unstubAllEnvs();
  vi.stubGlobal("fetch", backend.fetchImpl);
  await copyTree(w.t, w.workspaceId);
  vi.stubEnv("STORAGE_MOVER_ORIGIN", GATEWAY);
  vi.stubEnv("GATEWAY_SECRET", TEST_GATEWAY_SECRET);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? String(input) : input.url;
    return url.startsWith(GATEWAY) ? door(url, init as RequestInit) : backend.fetchImpl(input as never, init);
  });
  await setHome(w.t, w.workspaceId, "object");
  const bucket = { t: w.t, workspaceId: w.workspaceId as Id<"workspaces">, backend };
  /** The text the workspace's object holds at a key, or `null`. */
  const inObject = (key: string): string | null => {
    const held = w.stores.get(`workspace:${w.workspaceId}`);
    const found = held?.objects.get(key) as { body?: Uint8Array } | null | undefined;
    return found?.body === undefined ? null : new TextDecoder().decode(found.body);
  };
  return { ...w, backend, bucket, inObject };
}

test("turning an app off or on is told to the workspace's object, which can't read the switch", { timeout: 60_000 }, async () => {
  const f = await objectHomeWorkspace();
  await f.env.WORKSPACE_STORE.get(`workspace:${f.workspaceId}`).fetch(new Request("https://workspace-store.internal/ask")).catch(() => null);
  const held = f.stores.get(`workspace:${f.workspaceId}`)!;
  held.rows.setHome("object");
  Object.assign(held, { facts: workspaceFacts(held.sql, held.objects) });
  const turn = (enabled: boolean) =>
    asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-app-projects", enabled });
  const isOff = () => {
    const sql = held.sql as unknown as { exec: (query: string) => { toArray: () => { is_off: number }[] } };
    return sql.exec("SELECT is_off FROM ws_app_switches WHERE app = 'projects'").toArray()[0]?.is_off;
  };
  // Another app's switch tells it Projects is on, though nobody ever turned that off: an app that starts off needs it said.
  await asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-images", enabled: false });
  expect(isOff()).toBe(0);
  await turn(false);
  expect(isOff()).toBe(1);
  // Settings that could not be read back say nothing: another switch changes, and Projects stays off here.
  const reach = globalThis.fetch;
  let saved = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const about = `${init?.method ?? request?.method ?? "GET"} ${request?.url ?? String(input)}`;
    if (about.includes("enabled.json") && about.startsWith("PUT")) saved = true;
    else if (saved && about.includes("enabled.json")) return new Response("", { status: 500 });
    return await reach(input as never, init);
  });
  const answer = await asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-meetings", enabled: false });
  expect(answer.settingsError).not.toBeNull();
  expect(isOff()).toBe(1);
  vi.stubGlobal("fetch", reach);
  await turn(true);
  expect(isOff()).toBe(0);
});

test("the job that clears a recorded switch asks the workspace's object, and clears and tells it only when asked to", { timeout: 60_000 }, async () => {
  const f = await objectHomeWorkspace();
  await f.env.WORKSPACE_STORE.get(`workspace:${f.workspaceId}`).fetch(new Request("https://workspace-store.internal/ask")).catch(() => null);
  const held = f.stores.get(`workspace:${f.workspaceId}`)!;
  held.rows.setHome("object");
  Object.assign(held, { facts: workspaceFacts(held.sql, held.objects) });
  const clear = (dryRun: boolean) =>
    f.t.action(internal.functions.files.runFileOperation, { workspaceId: f.workspaceId, scope: "private", operation: { kind: "contextAppClear", appId: "projects", dryRun } });
  const enabled = async () =>
    (await asUser(f.t, f.owner).action(api.functions.contextPlugins.listPlugins, { workspaceId: f.workspaceId })).plugins.find(({ id }) => id === "context-app-projects")?.enabled;
  const settings = () => [...f.backend.objects.keys()].filter((key) => key.endsWith("enabled.json"));
  const said = (outcome: string, told: boolean) => ({ kind: "contextAppCleared", outcome, uses: [], told });
  await asUser(f.t, f.owner).action(api.functions.files.writeNote, { workspaceId: f.workspaceId, path: "1-projects/menu/about.md", text: "# Menu\n" });
  expect(await clear(true)).toEqual(said("undecided", false));
  await asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-app-projects", enabled: true });
  const recorded = f.backend.objects.get(settings()[0]);
  expect(await clear(true)).toEqual(said("recorded", false));
  expect(f.backend.objects.get(settings()[0])).toEqual(recorded);
  expect(await clear(false)).toEqual(said("recorded", true));
  expect(await clear(false)).toEqual(said("undecided", true));
  for (const enabled of [false, true]) await asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-app-projects", enabled });
  expect(await clear(false)).toEqual(said("turnedOn", true));
  expect(await enabled()).toBe(true);
});

describe("a copied project gets an ID of its own", { timeout: 60_000 }, () => {
  const project = (id: string, name: string) => `---\nstatus: active\nid: ${id}\n---\n# ${name}\n`;
  async function projects(notes: Record<string, string>) {
    const f = await objectHomeWorkspace();
    await f.env.WORKSPACE_STORE.get(`workspace:${f.workspaceId}`).fetch(new Request("https://workspace-store.internal/ask")).catch(() => null);
    const held = f.stores.get(`workspace:${f.workspaceId}`)!;
    held.rows.setHome("object");
    Object.assign(held, { facts: workspaceFacts(held.sql, held.objects) });
    const files = api.functions.files;
    for (const [path, text] of Object.entries(notes)) {
      await asUser(f.t, f.owner).action(files.writeNote, { workspaceId: f.workspaceId, path, text });
    }
    return {
      ...f,
      copy: (from: string, to: string) => asUser(f.t, f.owner).action(files.copyEntry, { workspaceId: f.workspaceId, from, to }),
      duplicate: (path: string) => asUser(f.t, f.owner).action(files.duplicateEntry, { workspaceId: f.workspaceId, path }),
      text: async (path: string) => f.inObject((await keyAtPath(f.bucket, path))!),
      off: () => asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-app-projects", enabled: false }),
    };
  }
  const idOf = (text: string | null) => /^id: (.*)$/m.exec(text ?? "")?.[1] ?? null;

  test("every project in a copied folder, sub-projects too, with the originals unchanged and one ask for the lot", async () => {
    const f = await projects({
      "1-projects/menu/about.md": project("OBJECT-PUSH-3", "Menu"),
      "1-projects/menu/notes.md": "# Notes\n",
      "1-projects/menu/tasting/about.md": project("OBJECT-PUSH-4", "Tasting"),
    });
    const before = f.ops().length;
    await f.copy("1-projects/menu", "1-projects/menu again");
    const asked = f.ops().slice(before).filter((op) => op === "ws.facts").length;
    const ids = [idOf(await f.text("1-projects/menu again/about.md")), idOf(await f.text("1-projects/menu again/tasting/about.md"))];
    expect(new Set([...ids, "OBJECT-PUSH-3", "OBJECT-PUSH-4"]).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^OBJECT-PUSH-\d+$/);
    expect(await f.text("1-projects/menu again/notes.md")).toBe("# Notes\n");
    expect(await f.text("1-projects/menu/about.md")).toBe(project("OBJECT-PUSH-3", "Menu"));
    expect(await f.text("1-projects/menu/tasting/about.md")).toBe(project("OBJECT-PUSH-4", "Tasting"));
    expect(asked).toBe(1);
  });

  test("a duplicated folder too, and with Projects off a copy is exactly its source", async () => {
    const f = await projects({ "1-projects/menu/about.md": project("OBJECT-PUSH-3", "Menu") });
    const made = await f.duplicate("1-projects/menu");
    expect(idOf(await f.text(`${made.to}/about.md`))).not.toBe("OBJECT-PUSH-3");
    await f.off();
    await f.copy("1-projects/menu", "1-projects/while off");
    expect(await f.text("1-projects/while off/about.md")).toBe(project("OBJECT-PUSH-3", "Menu"));
  });

  test("where the object gives no number, the copy lands with no ID rather than the original's", async () => {
    const f = await projects({ "1-projects/menu/about.md": project("OBJECT-PUSH-3", "Menu") });
    f.fail(["ws.facts"]);
    await f.copy("1-projects/menu", "1-projects/menu again");
    expect(await f.text("1-projects/menu again/about.md")).toBe("---\nstatus: active\n---\n# Menu\n");
  });
});

describe("the app's note writes in a workspace read from its object", { timeout: 60_000 }, () => {
  test("a new note's text is in the object, with the bucket's backup copy beside it", async () => {
    const f = await objectHomeWorkspace();
    await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: "1-projects/daniel-2.md",
      text: "# daniel-2\n\n",
    });
    const key = await keyAtPath(f.bucket, "1-projects/daniel-2.md");
    expect(key).toMatch(/^notes\/[0-9a-f-]+\.md$/);
    expect(f.inObject(key!)).toBe("# daniel-2\n\n");
    expect(f.backend.snapshot()[key!]).toBe("# daniel-2\n\n");
  });

  test("a save over a note reaches the object too", async () => {
    const f = await objectHomeWorkspace();
    const opened = await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: "1-projects/scratch.md",
      text: "# scratch\n",
    });
    const saved = await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: "1-projects/scratch.md",
      text: "# scratch\n\nTyped in the app.\n",
      expectedEtag: opened.etag,
    });
    expect(saved.kind).toBe("written");
    const scratch = await keyAtPath(f.bucket, "1-projects/scratch.md");
    expect(f.inObject(scratch!)).toBe("# scratch\n\nTyped in the app.\n");
  });
});

describe("putting back notes written to the bucket alone", { timeout: 60_000 }, () => {
  test("a recent note the object lacks is restored from the bucket by the recent-writes repair", async () => {
    const f = await objectHomeWorkspace();
    await f.t.run(async (ctx) => {
      await ctx.db.patch(f.workspaceId as Id<"workspaces">, { slug: "example-handle" });
      // Backfilled, as the workspace was: a note the object lacks is never fetched from the bucket on a read.
      const held = await ctx.db.query("workspaceObjectHomes").withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId as Id<"workspaces">)).unique();
      await ctx.db.patch(held!._id, { backfilledAt: Date.now() });
    });
    const since = Date.now() - 1;
    await asUser(f.t, f.owner).action(api.functions.files.writeNote, {
      workspaceId: f.workspaceId,
      path: "1-projects/daniel-2.md",
      text: "# daniel-2\n\n",
    });
    const key = (await keyAtPath(f.bucket, "1-projects/daniel-2.md"))!;
    // As every app write in such a workspace did before the fix: the bucket holds it, the object does not.
    f.stores.get(`workspace:${f.workspaceId}`)!.objects.delete(key);
    expect(f.inObject(key)).toBeNull();

    const dry = await f.t.action(internal.functions.workspaceObjectsRepair.repairRecent, { only: "example-handle", since });
    expect(dry.counts.bucketNewer).toBe(1);
    expect(f.inObject(key)).toBeNull();

    const applied = await f.t.action(internal.functions.workspaceObjectsRepair.repairRecent, { only: "example-handle", since, apply: true });
    expect(applied.counts.restored).toBe(1);
    expect(applied.complete).toBe(true);
    expect(f.inObject(key)).toBe("# daniel-2\n\n");
  });
});
