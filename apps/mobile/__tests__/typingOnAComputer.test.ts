/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the store and the door are stand-ins */
/** A note kept on somebody's computer, typed in by several people at once (`device/together.ts`, SUPA-544). */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { fakeMac } from "./support/fakeMac";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";

let mockStore: KeyValueStore;
let mockOffline = false;
jest.mock("../features/offline/store", () => ({ openStore: () => mockStore }));
jest.mock("../features/offline/reachability", () => ({ knownOffline: () => mockOffline }));
const mockMint = async () => ({ accessToken: "t" });
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
import { unsentOnly } from "../features/console/collaboration/localNote";
import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import { deviceFiles } from "../features/console/files/device/deviceFiles";
import type { NotesDoor } from "../features/console/files/device/notesDoor";
import { togetherHere } from "../features/console/files/device/together";
// jsdom has none, and nothing here may use one: both doors are the computer's own.
(globalThis as any).fetch = async () => { throw new Error("nothing goes over the network"); };
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
Object.defineProperty(globalThis.crypto, "subtle", { value: require("node:crypto").webcrypto.subtle, configurable: true });

let mac: ReturnType<typeof fakeMac>;
let told: unknown[];
const roots: Root[] = [];
const wait = (ms = 30) => act(async () => { await new Promise((done) => setTimeout(done, ms)); });
/** Till `done` holds: what is waited for goes through several requests and a pause between them. */
async function until(done: () => unknown) {
  for (let i = 0; i < 100 && !(await done()); i += 1) await wait();
  expect(await done()).toBeTruthy();
}

function doorOf({ away = false } = {}): NotesDoor {
  return Object.assign((id: string, command: Record<string, unknown>) => mac.localNotes(id, command), {
    together: async (id: string, asked: any) => {
      const done = await togetherHere(mac.localNotes, id, asked);
      if (done?.typed) told.push(done.typed);
      return done!.answer;
    },
    ...(away ? { asleep: () => undefined } : {}),
  });
}

function editor(door: NotesDoor, path = "plan.md") {
  const seen: { live?: ReturnType<typeof useCollaboration> } = {};
  function Probe() {
    seen.live = useCollaboration({ workspaceId: "w1", endpoint: "https://g.example/mcp", door, path, scope: "team", initialText: () => "", editable: true, onText: () => {} });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  act(() => root.render(createElement(Probe)));
  return seen;
}
const words = async () => ((await mac.localNotes("w1", { op: "find", path: "plan.md" }) as any).value && (await deviceFiles("w1", mac.localNotes).readNote({ path: "plan.md" })).text);

beforeEach(async () => {
  mac = fakeMac();
  told = [];
  mockStore = memoryStore();
  mockOffline = false;
  await deviceFiles("w1", mac.localNotes).writeNote({ path: "plan.md", text: "one two" });
});
afterEach(() => { for (const root of roots.splice(0)) act(() => root.unmount()); });

test("two people type in it at once, both are kept, and no copy of the note stays on their devices", async () => {
  const [mine, theirs] = [editor(doorOf()), editor(doorOf({ away: true }))];
  await until(() => mine.live?.ready && theirs.live?.ready);
  expect(theirs.live?.documentId).toBe(mine.live?.documentId);
  act(() => { mine.live!.onChange("A one two"); theirs.live!.onChange("one two B"); });
  await until(async () => (await words()) === "A one two B");
  act(() => { mine.live!.repair(); theirs.live!.repair(); });
  await until(() => mine.live?.text === "A one two B" && theirs.live?.text === "A one two B");
  expect(told).toHaveLength(2);
  expect(JSON.stringify(told)).not.toMatch(/plan|one|two/);
  await until(() => mine.live?.pending === 0 && theirs.live?.pending === 0);
  expect(await mockStore.keys()).toEqual([]);
});

test("at the computer itself it saves with no connection, and from elsewhere the words wait on the device", async () => {
  mockOffline = true;
  const here = editor(doorOf());
  await until(() => here.live?.ready);
  act(() => here.live!.onChange("one two three"));
  await until(async () => (await words()) === "one two three");
  expect(here.live?.status).toBe("saved");
  act(() => roots.pop()!.unmount());

  mockOffline = false;
  const away = editor(doorOf({ away: true }));
  await until(() => away.live?.ready);
  mockOffline = true;
  act(() => away.live!.onChange("one two three four"));
  await until(async () => (await mockStore.keys()).length === 1);
  expect((await mockStore.keys())[0]).toContain("this-mac.w1");
  expect(await words()).toBe("one two three");
  // Meanwhile somebody types, and the one who was away opens it again with a connection: both stay, and nothing is asked.
  act(() => roots.pop()!.unmount());
  mockOffline = false;
  const device = mockStore;
  mockStore = memoryStore();
  const peer = editor(doorOf());
  await until(() => peer.live?.ready);
  act(() => peer.live!.onChange("zero one two three"));
  await until(async () => (await words()) === "zero one two three");
  act(() => roots.pop()!.unmount());
  mockStore = device;
  const back = editor(doorOf({ away: true }));
  await until(async () => (await words()) === "zero one two three four");
  await until(() => back.live?.status === "saved" && back.live.text === "zero one two three four");
});

test("the file actions give the shared version, save over it, and keep it through a move", async () => {
  const files = deviceFiles("w1", doorOf());
  const first = await files.readNote({ path: "plan.md" });
  expect(first.etag).toMatch(/^c2\./);
  expect((await files.readNote({ path: "plan.md" })).etag).toBe(first.etag);
  const { etag } = await files.writeNote({ path: "plan.md", text: "one two three", expectedEtag: first.etag });
  expect(etag).toMatch(/^c2\./);
  // Typed on the version before: both stay. On one this note never had: refused.
  const both = await files.writeNote({ path: "plan.md", text: "zero one two", expectedEtag: first.etag });
  expect(await words()).toBe("zero one two three");
  await expect(files.writeNote({ path: "plan.md", text: "over it", expectedEtag: `${etag}x` })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect(await files.moveEntry({ from: "plan.md", to: "new.md", expectedEtag: first.etag })).toMatchObject({ to: "new.md", etag: first.etag });
  expect(await files.readNote({ path: "new.md" })).toMatchObject({ text: "zero one two three", etag: both.etag });
  // Saved by something that knows nothing of typing together, and not looked at since: still the same note.
  const { id, version } = (await mac.localNotes("w1", { op: "find", path: "new.md" }) as any).value;
  await mac.localNotes("w1", { op: "save", id, expected: version, markdown: "zero one two three by an app" });
  expect(await files.moveEntry({ from: "new.md", to: "renamed.md", expectedEtag: both.etag })).toMatchObject({ to: "renamed.md" });
  await files.moveEntry({ from: "renamed.md", to: "new.md" });
  // Another note took its name before this app saw it move.
  await deviceFiles("w1", mac.localNotes).moveEntry({ from: "new.md", to: "away.md" });
  await deviceFiles("w1", mac.localNotes).writeNote({ path: "new.md", text: "somebody else's" });
  await expect(files.trashEntry({ path: "new.md", expectedEtag: etag })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  // Nor by an app that has only just started and holds the version.
  await expect(deviceFiles("w1", doorOf()).trashEntry({ path: "new.md", expectedEtag: etag })).rejects.toMatchObject({ data: { code: "CONFLICT" } });
  expect((await deviceFiles("w1", doorOf()).trashEntry({ path: "away.md", expectedEtag: both.etag })).kind).toBe("moved");
  // A drawing merges as shapes, and a list of notes begins nothing.
  await files.writeNote({ path: "map.excalidraw.md", text: "{}" });
  await files.writeNote({ path: "other.md", text: "x" });
  expect((await files.readNote({ path: "map.excalidraw.md" })).etag).not.toMatch(/^c2\./);
  const { results } = await files.readNotesAction({ paths: ["other.md"] });
  expect((results[0] as any).note.etag).not.toMatch(/^c2\./);
  // And says so, or the note opened from that list would be typed in alone.
  expect(results[0]).toMatchObject({ unbegun: true });
  await files.readNote({ path: "other.md" });
  const again = await files.readNotesAction({ paths: ["other.md", "map.excalidraw.md"] });
  expect((again.results[0] as any).note.etag).toMatch(/^c2\./);
  for (const result of again.results) expect(result).not.toHaveProperty("unbegun");
});

test("a computer whose app is older keeps its plain saves", async () => {
  const older: NotesDoor = Object.assign(async (id: string, command: Record<string, unknown>) => {
    const reply = await mac.localNotes(id, command) as any;
    if (command.op === "read" && reply.ok) delete reply.value.together;
    return reply;
  }, { together: async () => { throw new Error("400"); } });
  const files = deviceFiles("w1", older);
  const { etag } = await files.readNote({ path: "plan.md" });
  expect(etag).not.toMatch(/^c2\./);
  await files.writeNote({ path: "plan.md", text: "still saved", expectedEtag: etag });
  expect(await words()).toBe("still saved");
});

test("a refusal is the status the editor knows, and a sign-in to put right is never taken for lost access", async () => {
  const status = async (reply: unknown) => togetherHere(async () => reply as any, "w1", { path: "plan.md" }).then((done) => done, (error) => (error as Error).message);
  expect(await status({ ok: false, status: 404 })).toBe("404");
  expect(await status({ ok: false, status: 403 })).toBe("503");
  expect(await status({ ok: false, status: 404, error: "not_here" })).toBeNull();
  const { documentId } = (await togetherHere(mac.localNotes, "w1", { path: "plan.md" }))!.answer;
  await expect(togetherHere(mac.localNotes, "w1", { path: "plan.md", documentId, update: "_" })).rejects.toThrow("400");
  await expect(togetherHere(mac.localNotes, "w1", { path: "plan.md", documentId: "doc-another", update: "AAA=" })).rejects.toThrow("409");
});

test("a record is kept only while it holds words not sent", async () => {
  const store = memoryStore();
  const kept = unsentOnly(store);
  await kept.set("k", JSON.stringify({ pending: [{ id: "1", update: "x" }] }));
  expect(await store.keys()).toEqual(["k"]);
  await kept.set("k", JSON.stringify({ pending: [], snapshot: "words" }));
  expect(await store.keys()).toEqual([]);
  await kept.set("k", JSON.stringify({ pending: [], recovery: { desired: "x" } }));
  expect(await kept.get("k")).toContain("desired");
});
