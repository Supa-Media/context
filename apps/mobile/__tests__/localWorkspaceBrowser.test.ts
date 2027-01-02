/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the app's server are loose on purpose */
/**
 * A workspace hosted on this Mac opens, saves and moves in the ordinary window, and nothing in it reaches the cloud
 * (SUPA-544).
 */
import { createHash, webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { fakeMac, type FakeMac } from "./support/fakeMac";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const cloud: { name: string; args: any }[] = [];
const bound: any = {};
const called = (ref: any) => {
  const { getFunctionName } = require("convex/server");
  const name = getFunctionName(ref);
  bound[name] ??= async (args: any) => { cloud.push({ name, args }); };
  return bound[name];
};
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => Object.assign(async () => ({ accessToken: "g", scopes: [] }), { socketScope: null }) }));
jest.mock("convex/react", () => ({
  useQueries: () => ({}),
  useConvex: () => ({ query: async (ref: any, args: any) => called(ref)(args), action: async (ref: any, args: any) => called(ref)(args) }),
  useQuery: (ref: any, args: any) => { if (args !== "skip" && Object.keys(args ?? {}).length > 0) cloud.push({ name: "query", args }); return undefined; },
  useMutation: (ref: any) => called(ref),
  useAction: (ref: any) => called(ref),
}));
import { workspaceSortNow } from "../features/console/files/listingOrder";
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { relayedNotes } from "../features/console/files/device/relayedNotes";
import { getOutbox, putDraft, putOutbox } from "../features/offline/cache";
import { emptyOutbox, enqueue } from "../features/offline/outbox";
import { openStore } from "../features/offline/store";
import { onThisMac } from "../features/offline/thisMac";

if (globalThis.crypto?.subtle === undefined) Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });

/** The one thing asked of the cloud: a ticket for the socket that says something changed. It names no note. */
const asksForSignal = (url: unknown, init: any) => String(url).endsWith("/presence/ticket") && init?.body === JSON.stringify({ socket: "/presence/tree" });

let mac: FakeMac, files: any, unmount: () => void, device: any;
const tick = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };
const run = async (work: () => unknown) => { await act(async () => { void work(); }); await tick(3000); };
/** Hashing a picture is real work on another thread, which fake timers don't wait for. */
const until = async (there: () => boolean) => {
  const { setTimeout: wait } = jest.requireActual<typeof import("node:timers")>("node:timers");
  for (let i = 0; i < 200 && !there(); i += 1) await act(async () => await new Promise<void>((go) => void wait(go, 10)));
};
const onMac = async (op: string, rest: object = {}) => (await mac.localNotes("w1", { op, ...rest }) as any).value;

beforeEach(async () => {
  jest.useFakeTimers(); localStorage.clear(); cloud.length = 0;
  (globalThis as any).fetch = async (url: unknown, init: any) => { if (!asksForSignal(url, init)) cloud.push({ name: `fetch ${String(url)}`, args: init?.body }); return { ok: false, status: 500, json: async () => ({}) }; };
  mac = fakeMac();
  await mac.localNotes("w1", { op: "create", kind: "note", name: "plan.md", private: true, markdown: "# Plan\n\nold words" });
  await openWith(mac.localNotes);
});
async function openWith(door: unknown, livesIn?: "cloud" | "mac" | "elsewhere") {
  unmount?.();
  device = door;
  const root = createRoot(document.createElement("div"));
  function Probe() { files = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true, isOwner: true, slug: "acme", device, livesIn } as any); return null; }
  act(() => root.render(createElement(Probe)));
  unmount = () => act(() => root.unmount());
  await tick(1000);
}
afterEach(() => { unmount(); jest.useRealTimers(); });

test("a note opens and what is typed is saved on the computer, and nothing goes to the cloud", async () => {
  expect(files).toMatchObject({ onThisMac: true, onAMac: true });
  await run(() => files.select("plan.md"));
  expect(files.editor).toMatchObject({ path: "plan.md", draft: "# Plan\n\nold words" });
  await run(() => files.setDraft("# Plan\n\nsecret new words"));
  await tick(20_000);
  const [row] = await onMac("list");
  expect((await onMac("read", { id: row.id })).markdown).toBe("# Plan\n\nsecret new words");
  expect(cloud).toEqual([]);
});

test("typing while the computer doesn't answer stays on screen and Save sends it to the computer, never sent to the cloud", async () => {
  await run(() => files.select("plan.md"));
  mac.refuseWith(503);
  await run(() => files.setDraft("# Plan\n\nkept words"));
  await tick(20_000);
  expect(files.editor.draft).toBe("# Plan\n\nkept words");
  mac.refuseWith(null);
  await run(() => files.save());
  const [row] = await onMac("list");
  expect((await onMac("read", { id: row.id })).markdown).toBe("# Plan\n\nkept words");
  expect(cloud).toEqual([]);
});

test("a picture pasted into a note is kept on the computer and drawn from it, and a PDF's row leaves the note open", async () => {
  await run(() => files.select("plan.md"));
  let stored: any, src: any;
  await run(async () => { stored = await files.storeImage({ bytes: Uint8Array.from([137, 80, 78, 71]).buffer, contentType: "image/png" }); });
  await until(() => stored !== undefined);
  expect(JSON.stringify(stored)).toContain("paste-");
  const leaf = /paste-[0-9a-f]+\.png/.exec(JSON.stringify(stored))![0];
  expect((await onMac("file_read", { attachment: leaf })).size).toBe(4);
  await run(async () => { src = await files.loadImage(leaf); });
  await until(() => src !== undefined);
  expect(src).toBe("data:image/png;base64,iVBORw==");
  const hash = createHash("sha256").update("pdf").digest("hex");
  await onMac("file_piece", { hash, size: 3, at: 0, data: "cGRm" });
  await onMac("file_keep", { hash, size: 3, name: "a.pdf" });
  await openWith(mac.localNotes);
  await run(() => files.select("plan.md"));
  await run(() => files.select("a.pdf"));
  expect(files.selectedPath).toBe("plan.md");
  expect(files.editor.path).toBe("plan.md");
  expect(cloud).toEqual([]);
});

test("a folder and a note are made, and Delete puts the note in trash", async () => {
  await run(() => files.createFolder("", "area"));
  await run(() => files.createNote("area", "idea"));
  await run(() => files.destroy("plan.md"));
  const root = (await onMac("list")).map((row: any) => row.name).sort();
  expect(root).toEqual(["area", "trash"]);
  const [area] = (await onMac("list")).filter((row: any) => row.name === "area");
  expect((await onMac("list", { parent: area.id })).map((row: any) => row.name)).toEqual(["idea.md"]);
  expect(cloud).toEqual([]);
});

test("a folder dropped between two others, a sort and an icon are kept on the computer, and nothing goes to the cloud", async () => {
  for (const name of ["a", "b", "c"]) await mac.localNotes("w1", { op: "create", kind: "folder", name, private: true });
  await openWith(mac.localNotes);
  await run(() => files.placeFolder("c", "", ["c", "a", "b", "plan.md"]));
  const order = (await onMac("list")).sort((x: any, y: any) => x.order - y.order).map((row: any) => row.name);
  expect(order).toEqual(["c", "a", "b", "plan.md"]);
  expect((await onMac("looks")).sort).toBe("custom");
  await run(() => files.moveFolder("c", "down"));
  expect((await onMac("list")).find((row: any) => row.name === "a").order).toBe(0);
  await run(() => files.setFolderSort("a", "name-desc"));
  expect((await onMac("find", { path: "a" })).sorted_by).toBe("name-desc");
  await run(() => files.setIcon("a", "🍳"));
  expect(files.iconOf("a")).toBe("🍳");
  expect((await onMac("looks")).icons).toEqual([{ path: "a", icon: "🍳" }]);
  expect(cloud).toEqual([]);
  // Opened again, it is as it was left.
  await openWith(mac.localNotes);
  expect(files.iconOf("a")).toBe("🍳");
  expect(workspaceSortNow()).toBe("custom");
  // Changed from somewhere else, it is seen with the next look at the list.
  await mac.localNotes("w1", { op: "icon", id: (await onMac("find", { path: "a" })).id, icon: "🥘" } as any);
  await mac.localNotes("w1", { op: "sort", sort: "name-asc" } as any);
  await tick(61_000);
  expect(files.iconOf("a")).toBe("🥘");
  expect(workspaceSortNow()).toBe("name-asc");
});

test("Share is offered and goes by id; no link is made and no path is told to the cloud", async () => {
  const shared: any[] = [];
  await openWith(async (workspace: string, command: any) => {
    if (command.op === "access") return { ok: true, value: { at: null, base: "private", people: [], version: 0 } };
    if (command.op !== "share") return await mac.localNotes(workspace, command);
    shared.push(command);
    return mac.share({ id: command.id, open: true, team: command.base === "team", kept: [] });
  });
  expect(files).toMatchObject({ canShare: true, canSetVisibility: true, moveDestinations: [], shares: undefined, updateStorageLayout: undefined });
  await run(() => files.setVisibility("plan.md", "file", "team"));
  const [row] = await onMac("list");
  expect(shared).toEqual([{ op: "share", id: row.id, kind: "note", base: "team", people: [], expected: 0 }]);
  expect(files.listings[""].entries[0]).toMatchObject({ name: "plan.md", visibility: "team" });
  await act(async () => { expect(await files.copyShareLink({ kind: "team", path: "plan.md" })).toMatchObject({ ok: false }); });
  await run(() => files.share("plan.md", "@somebody"));
  expect(cloud).toEqual([]);
});

test("on a phone the same browser reads and saves through the computer, and says when it falls asleep", async () => {
  let awake = true;
  const answer = (status: number, body: object) => ({ ok: status === 200, status, json: async () => body }) as Response;
  await openWith(relayedNotes("https://gateway.test/mcp", async () => "token", (async (_url: unknown, init: any) => {
    if (!awake) return answer(503, { error: "mac_asleep", mac: "Test computer", seen: true });
    const { workspaceId, command } = JSON.parse(init.body);
    const reply: any = await mac.localNotes(workspaceId, command);
    return reply.ok ? answer(200, { result: reply.value }) : answer(reply.status, { error: "conflict" });
  }) as typeof fetch));
  await run(() => files.select("plan.md"));
  expect(files.editor).toMatchObject({ draft: "# Plan\n\nold words" });
  expect(files.macAsleep).toBeUndefined();
  awake = false;
  await run(() => files.setDraft("# Plan\n\nfrom the phone"));
  await tick(20_000);
  expect(files.macAsleep).toEqual({ mac: "Test computer", seen: true });
  // The note stays open with what was typed, and lands once the Mac is back.
  expect(files.editor.draft).toBe("# Plan\n\nfrom the phone");
  awake = true;
  await run(() => files.save());
  const [row] = await onMac("list");
  expect((await onMac("read", { id: row.id })).markdown).toBe("# Plan\n\nfrom the phone");
  expect(files.macAsleep).toBeUndefined();
  expect(cloud).toEqual([]);
});

/** What a move to this Mac leaves behind: a save and a draft that were waiting for the cloud. */
async function typedInTheCloud() {
  const store = openStore();
  let waiting = enqueue(emptyOutbox("w1"), { path: "plan.md", text: "# Plan\n\ntyped in the cloud", baseEtag: "c2.doc.rev", now: 1 });
  waiting = enqueue(waiting, { path: "new.md", text: "a new note", baseEtag: null, now: 2 });
  await putOutbox(store, waiting);
  await putDraft(store, "w1", { path: "other.md", text: "unsaved draft", baseEtag: "c2.doc.two", savedAt: 3 });
}

test("words typed before the workspace moved here arrive as a conflict, and overwrite nothing", async () => {
  await mac.localNotes("w1", { op: "create", kind: "note", name: "other.md", private: true, markdown: "other" });
  await typedInTheCloud();
  await openWith(mac.localNotes, "mac");
  await tick(20_000);
  const rows = await onMac("list");
  const textOf = async (name: string) => (await onMac("read", { id: rows.find((row: any) => row.name === name).id })).markdown;
  expect([await textOf("plan.md"), await textOf("other.md"), await textOf("new.md")]).toEqual(["# Plan\n\nold words", "other", "a new note"]);
  const here = await getOutbox(openStore(), onThisMac("w1"));
  expect(here.writes.map(({ path, text, state }) => [path, text, state])).toEqual([
    ["plan.md", "# Plan\n\ntyped in the cloud", "conflicted"],
    ["other.md", "unsaved draft", "conflicted"],
  ]);
  expect(here.writes[0]!.conflict?.currentEtag).toMatch(/-1$/);
  expect((await getOutbox(openStore(), "w1")).writes).toEqual([]);
  await run(() => files.select("plan.md"));
  expect(files.editor).toMatchObject({ status: "conflict", draft: "# Plan\n\ntyped in the cloud" });
  expect(cloud).toEqual([]);
});

test("until the server has said where it lives, nothing is taken over; on a computer out of reach, nothing is sent", async () => {
  await typedInTheCloud();
  await openWith(mac.localNotes);
  await tick(20_000);
  expect((await getOutbox(openStore(), "w1")).writes).toHaveLength(2);
  cloud.length = 0;
  await openWith(undefined, "elsewhere");
  await tick(20_000);
  expect((await getOutbox(openStore(), "w1")).writes).toHaveLength(2);
  expect(cloud.filter(({ args }) => JSON.stringify(args ?? null).includes("typed in the cloud"))).toEqual([]);
});
