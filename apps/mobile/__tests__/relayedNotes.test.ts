/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the app's server are loose on purpose */
/** The owner's way to a workspace on their Mac from another device (SUPA-544). */
import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
jest.mock("react-native", () => ({ Platform: { OS: "web" } }));
const mockHost: { desktop: unknown } = { desktop: null };
jest.mock("@context/desktop-bridge", () => ({ getDesktopBridge: () => mockHost.desktop }));
const mockMint = jest.fn(async () => ({ accessToken: "console-token", scopes: [] }));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
import { deviceFiles } from "../features/console/files/device/deviceFiles";
import { MAC_ASLEEP } from "../features/console/files/device/macAsleep";
import { relayedNotes } from "../features/console/files/device/relayedNotes";
import { useLocalNotes, useOnThisMac } from "../features/console/files/device/useLocalNotes";
import { isServerRefusal, refusesOpen } from "../features/console/files/browser/errors";
import { classifyOpFailure } from "../features/offline/sync";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const sent: { url: string; init: any }[] = [];
let replies: ({ status: number; body: unknown } | Error)[] = [];
const send = (async (url: unknown, init: unknown) => {
  sent.push({ url: String(url), init });
  const next = replies.shift() ?? new Error("nothing left to answer");
  if (next instanceof Error) throw next;
  return { ok: next.status === 200, status: next.status, json: async () => next.body };
}) as typeof fetch;
const tokens = jest.fn(async (refresh: false | { rejected: string }) => (refresh === false ? "first" : "second"));
const door = () => relayedNotes("https://gateway.test/mcp?x=1", tokens, send);
const ASLEEP = { status: 503, body: { error: "mac_asleep", mac: "Test computer", seen: true } };
const SAVE = { op: "save", id: "a", expected: 1, markdown: "words" };
beforeEach(() => { sent.length = 0; replies = []; tokens.mockClear(); mockHost.desktop = null; (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });

test("a command goes to the gateway in the body, never the address, and its answer comes back", async () => {
  replies = [{ status: 200, body: { result: null } }];
  expect(await door()("w1", { op: "find", path: "private/plan.md" })).toEqual({ ok: true, value: null });
  expect(sent[0]!.url).toBe("https://gateway.test/device-workspace/own");
  expect(JSON.parse(sent[0]!.init.body)).toEqual({ workspaceId: "w1", command: { op: "find", path: "private/plan.md" } });
  expect(sent[0]!.init).toMatchObject({ method: "POST", cache: "no-store", credentials: "omit", redirect: "error" });
});

test("a refused token is replaced once", async () => {
  replies = [{ status: 401, body: {} }, { status: 200, body: { result: { version: 2 } } }];
  expect(await door()("w1", SAVE)).toEqual({ ok: true, value: { version: 2 } });
  expect(sent.map(({ init }) => init.headers.Authorization)).toEqual(["Bearer first", "Bearer second"]);
  expect(tokens).toHaveBeenLastCalledWith({ rejected: "first" });
});

test("a change whose answer was lost is sent once and said to be unsure; a read is only unreachable", async () => {
  replies = [new Error("gone")];
  expect(await door()("w1", SAVE)).toMatchObject({ ok: false, error: "mac_uncertain" });
  expect(sent).toHaveLength(1);
  replies = [new Error("gone"), { status: 502, body: { error: "mac_failed" } }];
  for (let at = 0; at < 2; at += 1) expect(await door()("w1", { op: "list" })).toMatchObject({ ok: false, error: "unreachable" });
});

test("a sleeping computer has its own code and name, and waking it clears them", async () => {
  const notes = door();
  const heard = jest.fn();
  notes.subscribe(heard);
  const files = deviceFiles("w1", notes);
  replies = [ASLEEP, ASLEEP];
  const error = await files.listFiles({ path: "" }).catch((thrown: unknown) => thrown);
  expect(error).toMatchObject({ data: { code: MAC_ASLEEP, message: "This workspace is on your computer (Test computer), which is asleep or offline. Open the computer to reach it." } });
  expect(notes.asleep()).toEqual({ mac: "Test computer", seen: true });
  await files.listFiles({ path: "" }).catch(() => undefined);
  expect(heard).toHaveBeenCalledTimes(1);
  // Not a refusal: a note already open stays open, and what waits to be saved is tried again.
  expect(isServerRefusal(error)).toBe(false);
  expect(refusesOpen(error)).toBe(false);
  expect(classifyOpFailure((error as any).data).kind).toBe("failed");
  // A form's refusal doesn't say which it was, so it is not taken for a computer that woke.
  replies = [{ status: 200, body: { result: { ok: false, text: "asleep" } } }];
  await files.answerForm("submit")({ path: "poll.md" }).catch(() => undefined);
  expect(notes.asleep()).toBeDefined();
  replies = [{ status: 200, body: { result: [] } }];
  await files.listFiles({ path: "" });
  expect(notes.asleep()).toBeUndefined();
  replies = [{ status: 503, body: { error: "mac_asleep", mac: null, seen: false } }];
  await expect(files.listFiles({ path: "" })).rejects.toMatchObject({ data: { message: expect.stringMatching(/hasn't connected yet/) } });
});

function doorFor(context: object | null) {
  let found: any;
  function Probe() { found = useLocalNotes(context as any); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  const first = found;
  act(() => root.render(createElement(Probe)));
  expect(found).toBe(first);
  act(() => root.unmount());
  return found;
}

test("the Mac app's own door wins for the owner; everybody else in the workspace gets the relay", () => {
  const local = { id: "w1", hosting: "local", role: "owner" };
  expect(doorFor(local)).toHaveProperty("asleep");
  for (const role of ["editor", "member"]) expect(doorFor({ ...local, role })).toHaveProperty("asleep");
  for (const other of [null, { ...local, hosting: undefined }]) expect(doorFor(other)).toBeUndefined();
  const localNotes = async () => ({ ok: true as const, value: [] });
  mockHost.desktop = { shell: { app: "context-desktop", platform: "macos" }, localNotes };
  expect(doorFor(local)).not.toHaveProperty("asleep");
  // The Mac app's door hands over every note, so it is never a member's.
  for (const role of ["editor", "member"]) expect(doorFor({ ...local, role })).toHaveProperty("asleep");
});

test("what this computer's own window changed is told to the others, unwaited for, with no name or words", async () => {
  mockHost.desktop = { shell: { app: "context-desktop", platform: "macos" }, localNotes: jest.fn(async (_id: string, { op }: { op: string }) => (op === "move" ? { ok: false as const, status: 409 } : { ok: true as const, value: [] })) };
  // Never answers: the save doesn't wait for it.
  (globalThis as any).fetch = async (url: unknown, init: unknown) => (sent.push({ url: String(url), init }), await new Promise(() => {}));
  const door = doorFor({ id: "w-touch", hosting: "local", role: "owner" });
  for (const command of [{ op: "list" }, { op: "read", id: "n1" }, { ...SAVE }, { op: "move", id: "n1", expected: 1, name: "secret" }, { op: "create", name: "secret", kind: "note" }]) await door("w-touch", command);
  await act(async () => {});
  expect(sent.map(({ init }) => JSON.parse(init.body).command)).toEqual([{ op: "touched", kind: "note", id: SAVE.id }, { op: "touched", kind: "tree" }]);
});

test("sharing goes past the Mac app's own door, to where who a place is open to is kept", async () => {
  const localNotes = jest.fn(async () => ({ ok: true as const, value: [] }));
  mockHost.desktop = { shell: { app: "context-desktop", platform: "macos" }, localNotes };
  (globalThis as any).fetch = send;
  const door = doorFor({ id: "w-share", hosting: "local", role: "owner" });
  replies = [{ status: 200, body: { result: { version: 1 } } }];
  expect(await door("w-share", { op: "share", id: "n1" })).toEqual({ ok: true, value: { version: 1 } });
  expect(localNotes).not.toHaveBeenCalled();
});

test("a member told no hears it as no, and never as a computer that can't be reached", async () => {
  const notes = relayedNotes("https://gateway.test/mcp", async () => "t", send as any);
  const files = deviceFiles("w1", notes, false);
  replies = [{ status: 403, body: { error: "forbidden" } }];
  const refused = await files.listFiles({ path: "" }).catch((error: unknown) => error);
  expect(refused).toMatchObject({ data: { code: "FORBIDDEN", message: expect.stringMatching(/Ask the owner/) } });
  // Somebody who was let go: what is on screen closes, as it does in the cloud.
  expect(isServerRefusal(refused)).toBe(true);
  expect(notes.reach()).toBe("awake");
  replies = [{ status: 503, body: { error: "mac_old" } }];
  await expect(files.listFiles({ path: "" })).rejects.toMatchObject({ data: { message: expect.stringMatching(/too old/) } });
  replies = [{ status: 503, body: { error: "mac_asleep", mac: null, seen: true } }];
  await expect(files.listFiles({ path: "" })).rejects.toMatchObject({ data: { message: expect.stringMatching(/its owner's computer/) } });
});

test("another of the owner's computers, whose app says it holds no such workspace, asks the computer that does", async () => {
  const localNotes = jest.fn(async () => ({ ok: false as const, status: 404, error: "not_here" as const }));
  mockHost.desktop = { shell: { app: "context-desktop", platform: "macos" }, localNotes };
  (globalThis as any).fetch = send;
  const second = { id: "w-second", hosting: "local", role: "owner" };
  const door = doorFor(second);
  expect(door).not.toHaveProperty("asleep");
  replies = [{ status: 200, body: { result: ["from the other computer"] } }];
  expect(await door("w-second", { op: "list" })).toEqual({ ok: true, value: ["from the other computer"] });
  // From here on it is a device away from that Mac, and says so.
  expect(doorFor(second)).toHaveProperty("asleep");
  expect(localNotes).toHaveBeenCalledTimes(1);
  // A note that isn't here is not a workspace that isn't.
  localNotes.mockImplementation((async () => ({ ok: false, status: 404 })) as any);
  const held = { ...second, id: "w-held" };
  expect(await doorFor(held)("w-held", { op: "read", id: "x" })).toEqual({ ok: false, status: 404 });
  expect(doorFor(held)).not.toHaveProperty("asleep");
  // Back in the cloud, whichever Mac held it no longer does.
  doorFor({ ...second, hosting: undefined });
  expect(doorFor(second)).not.toHaveProperty("asleep");
});

test("a list of workspaces says On this computer only of those this computer says it holds, asked once each", async () => {
  const localNotes = jest.fn(async (id: string) => (id === "here" ? { ok: true, value: [] } : { ok: false, status: 404, error: "not_here" }));
  mockHost.desktop = { shell: { app: "context-desktop", platform: "macos" }, localNotes };
  let said: any;
  function Probe() {
    said = useOnThisMac([{ id: "here", hosting: "local", role: "owner" }, { id: "there", hosting: "local", role: "owner" }, { id: "sky", role: "owner" }] as any);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
  expect(["here", "there", "sky"].map((id) => said(id))).toEqual([false, false, false]);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  act(() => root.render(createElement(Probe)));
  expect(["here", "there", "sky"].map((id) => said(id))).toEqual([true, false, false]);
  expect(localNotes.mock.calls.map(([id]) => id)).toEqual(["here", "there"]);
  act(() => root.unmount());
});

test("a read the gateway was too busy for is asked again a little later, a change never", async () => {
  jest.useFakeTimers();
  try {
    const BUSY = { status: 429, body: { error: "busy" } };
    const notes = door();
    replies = [BUSY, BUSY, { status: 200, body: { result: [] } }];
    const read = notes("w1", { op: "list" });
    await jest.advanceTimersByTimeAsync(200);
    expect(sent).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(await read).toEqual({ ok: true, value: [] });
    expect(sent).toHaveLength(3);
    replies = [BUSY];
    expect(await notes("w1", SAVE)).toMatchObject({ ok: false });
    await jest.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveLength(4);
  } finally {
    jest.useRealTimers();
  }
});

test("the computer is awake once it has answered, and a failed way there says nothing of it", async () => {
  const notes = door();
  expect(notes.reach()).toBe("checking");
  replies = [new Error("offline")];
  await notes("w1", { op: "list" });
  expect(notes.reach()).toBe("unreachable");
  replies = [{ status: 200, body: { result: [] } }, ASLEEP];
  await notes("w1", { op: "list" });
  expect(notes.reach()).toBe("awake");
  await notes("w1", { op: "list" });
  expect(notes.reach()).toBe("asleep");
});

test("many notes are read six at a time", async () => {
  let now = 0, most = 0;
  const files = deviceFiles("w1", async (_id, command) => {
    now += 1;
    most = Math.max(most, now);
    await new Promise((resolve) => setTimeout(resolve, 1));
    now -= 1;
    const node = { id: String(command.path ?? command.id), name: "n.md", kind: "note", version: 1, path: "n.md" };
    return { ok: true, value: command.op === "read" ? { node, markdown: node.id } : node };
  });
  const paths = Array.from({ length: 40 }, (_, at) => `${at}.md`);
  const { results } = await files.readNotesAction({ paths });
  expect(results.map(({ path }) => path)).toEqual(paths);
  expect(results.map((each: any) => each.note.text)).toEqual(paths);
  expect(most).toBe(6);
});

test("opening a note to type in is asked again while the way there is busy, and typing in it is not", async () => {
  jest.useFakeTimers();
  try {
    const opened = { documentId: "doc-1", etag: "c2.doc-1.r1", text: "one", snapshot: "AAA=" };
    replies = [{ status: 429, body: {} }, { status: 401, body: {} }, { status: 200, body: opened }];
    const asked = door().together("w1", { path: "plan.md" }).catch((error: Error) => error.message);
    await jest.advanceTimersByTimeAsync(1_000);
    await asked;
    expect(sent.map(({ init }) => init.headers.authorization)).toEqual(["Bearer first", "Bearer first", "Bearer second"]);
    sent.length = 0;
    replies = [{ status: 429, body: {} }];
    const typed = door().together("w1", { path: "plan.md", documentId: "doc-1", update: "AAA=" }).catch((error: Error) => error.message);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(await typed).toBe("429");
    expect(sent).toHaveLength(1);
  } finally {
    jest.useRealTimers();
  }
});
