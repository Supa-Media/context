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
import { useLocalNotes } from "../features/console/files/device/useLocalNotes";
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
const ASLEEP = { status: 503, body: { error: "mac_asleep", mac: "Test Mac", seen: true } };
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
  replies = [new Error("gone"), { status: 403, body: { error: "forbidden" } }, { status: 502, body: { error: "mac_failed" } }];
  for (let at = 0; at < 3; at += 1) expect(await door()("w1", { op: "list" })).toMatchObject({ ok: false, error: "unreachable" });
});

test("a sleeping Mac has its own code and name, and waking it clears them", async () => {
  const notes = door();
  const heard = jest.fn();
  notes.subscribe(heard);
  const files = deviceFiles("w1", notes);
  replies = [ASLEEP, ASLEEP];
  const error = await files.listFiles({ path: "" }).catch((thrown: unknown) => thrown);
  expect(error).toMatchObject({ data: { code: MAC_ASLEEP, message: "This workspace is on your Mac (Test Mac), which is asleep or offline. Open the Mac to reach it." } });
  expect(notes.asleep()).toEqual({ mac: "Test Mac", seen: true });
  await files.listFiles({ path: "" }).catch(() => undefined);
  expect(heard).toHaveBeenCalledTimes(1);
  // Not a refusal: a note already open stays open, and what waits to be saved is tried again.
  expect(isServerRefusal(error)).toBe(false);
  expect(refusesOpen(error)).toBe(false);
  expect(classifyOpFailure((error as any).data).kind).toBe("failed");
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

test("the Mac app's own door wins; elsewhere only the owner of a local workspace gets the relay", () => {
  const local = { id: "w1", hosting: "local", role: "owner" };
  expect(doorFor(local)).toHaveProperty("asleep");
  for (const other of [null, { ...local, role: "editor" }, { ...local, role: "member" }, { ...local, hosting: undefined }]) expect(doorFor(other)).toBeUndefined();
  const localNotes = async () => ({ ok: true as const, value: [] });
  mockHost.desktop = { shell: { app: "context-desktop", platform: "macos" }, localNotes };
  expect(doorFor(local)).toBe(localNotes);
});
