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
import { keyAtPath } from "./files/keyedNotes.helpers";
import { asUser } from "./fixtures.helpers";
import { workspaceFacts } from "../../mcp/src/workspaceStore/facts.js";
import { objectHomeWorkspace } from "./objectHomeWorkspace.helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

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
  await turn(true);
  // Lost, then said again by another app's switch: an app that starts off needs to be told it is on.
  (held.sql as unknown as { exec: (query: string) => unknown }).exec("DELETE FROM ws_app_switches");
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

test("the count of Areas' use is asked of the object, and an object that can't say is no zero", { timeout: 60_000 }, async () => {
  const f = await objectHomeWorkspace();
  const ask = () => f.t.action(internal.functions.files.runFileOperation, { workspaceId: f.workspaceId, scope: "private", operation: { kind: "areaUse" } });
  const held = f.stores.get(`workspace:${f.workspaceId}`)!;
  held.rows.setHome("object");
  Object.assign(held, { facts: workspaceFacts(held.sql, held.objects) });
  expect(await ask()).toMatchObject({ kind: "areaUse", use: { areas: 0, owned: 0, measured: 0, routines: 0, due: 0, unread: 0 } });
  held.rows.setHome("dual");
  expect(await ask()).toEqual({ kind: "areaUse", use: null, why: "notHome", keep: null });
});

test("Areas is recorded as on where it is used or that isn't known, told to the object, and never over a person's choice", { timeout: 60_000 }, async () => {
  const f = await objectHomeWorkspace();
  const held = f.stores.get(`workspace:${f.workspaceId}`)!;
  held.rows.setHome("object");
  const facts = workspaceFacts(held.sql, held.objects);
  let use = { served: true, folder: true, areas: 1, owned: 0, measured: 0, routines: 0, due: 0, unread: 0 };
  Object.assign(held, { facts: { ...facts, areaUse: () => use } });
  const run = async (keep: "look" | "record") => {
    const answer = await f.t.action(internal.functions.files.runFileOperation, { workspaceId: f.workspaceId, scope: "private", operation: { kind: "areaUse", keep } });
    return answer.kind === "areaUse" ? answer.keep : null;
  };
  const settings = () => [...f.backend.objects.keys()].filter((key) => key.endsWith("enabled.json")).length;
  const told = () => (held.sql as unknown as { exec: (query: string) => { toArray: () => { is_off: number }[] } }).exec("SELECT is_off FROM ws_app_switches WHERE app = 'areas'").toArray()[0]?.is_off;
  expect(await run("record")).toEqual({ used: "no", was: "undecided", recorded: false, told: false });
  use = { ...use, owned: 1 };
  expect(await run("look")).toEqual({ used: "yes", was: "undecided", recorded: false, told: false });
  expect(settings()).toBe(0);
  expect(await run("record")).toEqual({ used: "yes", was: "undecided", recorded: true, told: true });
  expect([settings(), told()]).toEqual([1, 0]);
  expect(await run("record")).toEqual({ used: "yes", was: "on", recorded: false, told: true });
  await asUser(f.t, f.owner).action(api.functions.contextPlugins.setPluginEnabled, { workspaceId: f.workspaceId, pluginId: "context-app-areas", enabled: false });
  use = { ...use, owned: 0, unread: 1 };
  expect(await run("record")).toEqual({ used: "unsure", was: "off", recorded: false, told: true });
  expect(told()).toBe(1);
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
