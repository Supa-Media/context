/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MoveWorkspace, MoveWorkspaceReply, MoveWorkspaceRequest } from "@context/desktop-bridge";
import type { HostingMove } from "../features/console/storage/hostingMove";
import { hostingMoveRun } from "../features/console/storage/hostingMoveRun";
import { forgetWhichMac } from "../features/console/files/device/localNotesDoor";
import { useHostingMove } from "../features/console/storage/useHostingMove";
import type { KnownServer } from "../features/console/storage/serverDoor";
import type { ConsoleData } from "../features/console/types";

jest.mock("../features/console/files/device/localNotesDoor", () => {
  const door = jest.requireActual<typeof import("../features/console/files/device/localNotesDoor")>("../features/console/files/device/localNotesDoor");
  return { ...door, forgetWhichMac: jest.fn(door.forgetWhichMac) };
});
const mockMint = jest.fn(async (_input: unknown) => ({ accessToken: "console-only" }));
let mockBridge: Record<string, unknown> | null = null;
jest.mock("@context/desktop-bridge", () => ({
  ...jest.requireActual<typeof import("@context/desktop-bridge")>("@context/desktop-bridge"),
  getDesktopBridge: () => mockBridge,
}));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
let mockServers: KnownServer[] = [];
const mockServerDoor = jest.fn<MoveWorkspace>();
jest.mock("../features/console/storage/useHostingServers", () => ({
  useHostingServers: (hosted: string | null) => ({ servers: hosted === null ? [] : mockServers, through: mockThrough }),
}));
const mockThrough = () => ({ move: mockServerDoor, connect: async () => null });
jest.mock("../features/console/placeholderData", () => ({ MCP_ENDPOINT: "https://example.org/mcp" }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const YES = "ad".repeat(32);
const settle = async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); };

/** A Mac app that copies `left` notes and then waits for the approval. */
function macApp({ left = 2, place = "cloud" as "cloud" | "mac" } = {}) {
  const app = { place, left, pending: null as null | "mac" | "cloud", asked: [] as MoveWorkspaceRequest[], next: [] as MoveWorkspaceReply[], blocked: undefined as string | undefined };
  const at = (step: string, done: number): MoveWorkspaceReply => ({ ok: true, value: { step, done, total: left } });
  let copied = 0;
  const move = jest.fn(async (_workspace: string, request: MoveWorkspaceRequest): Promise<MoveWorkspaceReply> => {
    app.asked.push(request);
    if (request.action === "status") return { ok: true, value: { pending: app.pending } };
    if (app.next.length > 0) return app.next.shift()!;
    if (request.action === "cancel") return (copied = 0, { ok: true, value: null });
    if (request.action === "plan") return { ok: true, value: { from: app.place, to: request.to, notes: left, files: 0, bytes: 10, people: 1, ...(app.blocked ? { blocked: app.blocked } : {}) } };
    if (request.action !== "step") throw new Error("unknown step");
    if (copied < left) return at("copying", (copied += 1));
    if (request.approval !== YES) return at("switching", left);
    [app.place, app.pending] = [request.to, null];
    return { ok: true, value: { step: "done" } };
  });
  return Object.assign(app, { move });
}

function driven(app: ReturnType<typeof macApp>, approve = jest.fn(async () => YES)) {
  const run = hostingMoveRun("ws_one", { mac: app.move, approve, name: "@studio" });
  const seen: string[] = [];
  run.onChange(() => { const now = run.get(); seen.push(now.kind === "moving" ? `${now.step} ${now.done}/${now.total}` : now.kind); });
  return { run, seen, approve };
}

test("a wait for storage in the cloud is said as one, then the copy goes on", async () => {
  const app = macApp({ place: "mac" });
  const { run, approve } = driven(app);
  run.plan("cloud");
  await settle();
  const said: unknown[] = [];
  run.onChange(() => said.push(run.get()));
  app.next = [{ ok: true, value: { step: "copying", done: 0, total: 2, preparing: true } }];
  run.start();
  await settle();
  expect(said).toContainEqual({ kind: "moving", to: "cloud", step: "copying", done: 0, total: 2, preparing: true });
  expect(said).toContainEqual({ kind: "moving", to: "cloud", step: "copying", done: 1, total: 2 });
  expect(run.get()).toEqual({ kind: "done", to: "cloud" });
  expect(approve).toHaveBeenCalledTimes(1);
});

test("a move is reviewed, copied, approved once and done", async () => {
  const app = macApp();
  const { run, seen, approve } = driven(app);
  run.plan("mac");
  await settle();
  expect(run.get()).toEqual({ kind: "review", plan: { from: "cloud", to: "mac", notes: 2, files: 0, bytes: 10, people: 1 } });
  run.start();
  run.start();
  await settle();
  expect(seen).toEqual(["planning", "review", "copying 0/0", "copying 1/2", "copying 2/2", "switching 2/2", "done"]);
  expect(approve).toHaveBeenCalledTimes(1);
  expect(app.asked.filter((one) => "approval" in one)).toEqual([{ action: "step", to: "mac", approval: YES }]);
  // This Mac may have said, just before, that the workspace was not here.
  expect(forgetWhichMac).toHaveBeenCalledWith("ws_one");
  run.close();
  expect(run.get()).toEqual({ kind: "idle" });
});

test("a workspace that cannot move never starts", async () => {
  const app = macApp();
  app.blocked = "It has 3 pictures.";
  const { run } = driven(app);
  run.plan("mac");
  await settle();
  run.start();
  await settle();
  expect(run.get()).toMatchObject({ kind: "review", plan: { blocked: "It has 3 pictures." } });
  expect(app.asked).toEqual([{ action: "plan", to: "mac" }]);
});

test("a failure says where the workspace is, names what would not go, and carries on when tried again", async () => {
  const app = macApp();
  const { run } = driven(app);
  run.plan("mac");
  await settle();
  app.next.push({ ok: false, status: 422, items: ["plans/a.md"] });
  run.start();
  await settle();
  expect(run.get()).toEqual({ kind: "failed", to: "mac", at: { step: "copying", done: 0, total: 0 }, items: ["plans/a.md"], message: "Some things could not be moved, so nothing was." });
  app.next.push({ ok: false, status: 409, message: "A website is on. Turn it off first." });
  run.retry();
  await settle();
  expect(run.get()).toMatchObject({ kind: "failed", message: "A website is on. Turn it off first." });
  run.retry();
  await settle();
  expect(run.get()).toEqual({ kind: "done", to: "mac" });
});

test("cancel stops between steps and tells the computer; a switch that went through stays", async () => {
  const app = macApp({ left: 50 });
  const { run } = driven(app);
  run.plan("mac");
  await settle();
  run.start();
  await Promise.resolve();
  run.cancel();
  await settle();
  expect(run.get()).toEqual({ kind: "idle" });
  expect(app.asked.at(-1)).toEqual({ action: "cancel" });
  // And the next Move opens its review.
  run.plan("mac");
  await settle();
  expect(run.get().kind).toBe("review");
  expect(app.place).toBe("cloud");

  const quick = macApp({ left: 0 });
  let release: (yes: string) => void = () => {};
  const late = driven(quick, jest.fn(() => new Promise<string>((resolve) => { release = resolve; })));
  late.run.plan("mac");
  await settle();
  late.run.start();
  await settle();
  late.run.cancel();
  release(YES);
  await settle();
  // Approved but never spent.
  expect(late.run.get()).toEqual({ kind: "idle" });
  expect(quick.asked.some((one) => "approval" in one)).toBe(false);
});

test("a refused approval never reaches the computer", async () => {
  const app = macApp({ left: 0 });
  const { run } = driven(app, jest.fn(async () => { throw Object.assign(new Error("no"), { refusal: "Only its owner can move it." }); }));
  run.plan("cloud");
  await settle();
  run.start();
  await settle();
  expect(run.get()).toMatchObject({ kind: "failed", message: "Only its owner can move it." });
  expect(app.asked.some((one) => "approval" in one)).toBe(false);
});

test("a switch nobody heard about says so, and the next page settles it by itself", async () => {
  const app = macApp({ left: 0 });
  const { run } = driven(app);
  run.plan("mac");
  await settle();
  app.next.push({ ok: true, value: { step: "switching", done: 0, total: 0 } }, { ok: false, status: 503 });
  app.pending = "mac";
  run.start();
  await settle();
  expect(run.get()).toMatchObject({ kind: "failed", unsure: true, message: expect.stringContaining("until Context Cloud confirms the switch") });

  const after = driven(app);
  app.next.push({ ok: true, value: { step: "done" } });
  after.run.resume();
  after.run.resume();
  await settle();
  expect(after.run.get()).toEqual({ kind: "done", to: "mac" });
  // It never happened: back where it was, and nothing is started or approved for the person.
  const never = macApp();
  never.pending = "cloud";
  const settled = driven(never);
  settled.run.resume();
  await settle();
  expect(settled.run.get()).toEqual({ kind: "idle" });
  expect(settled.approve).not.toHaveBeenCalled();
  expect(never.asked.map((one) => one.action)).toEqual(["status", "step"]);
  // Nothing pending: opening the page starts nothing.
  const quiet = driven(macApp());
  quiet.run.resume();
  await settle();
  expect(quiet.seen).toEqual([]);
});

const container = document.createElement("div");
let root: ReturnType<typeof createRoot> | null = null;
let shown: HostingMove;
const saved = globalThis.fetch;
function show(context: Record<string, unknown> = {}, id = "ws_hook") {
  const data = { demo: false, viewer: { name: "@sam", initial: "S" }, selectedContextId: id, contexts: [{ id, slug: "studio", role: "owner", kind: "shared", ...context }] } as unknown as ConsoleData;
  function Reader() { shown = useHostingMove(data); return null; }
  root ??= createRoot(container);
  act(() => root!.render(createElement(Reader)));
}
beforeEach(() => { mockBridge = { shell: { app: "context-desktop", platform: "macos" }, moveWorkspace: macApp().move }; });
afterEach(() => { act(() => root?.unmount()); root = null; globalThis.fetch = saved; jest.clearAllMocks(); });

test("only the owner of a shared workspace, in a Mac app that can, gets a way to move it", () => {
  show();
  expect(shown.plan).toBeDefined();
  for (const other of [{ role: "editor" }, { role: "member" }, { kind: "personal" }]) {
    show(other);
    expect(shown.plan).toBeUndefined();
  }
  const bridge = mockBridge!;
  for (const without of [null, { ...bridge, moveWorkspace: undefined }]) {
    mockBridge = without;
    show();
    expect(shown.plan).toBeUndefined();
    shown.start();
    expect(shown.state).toEqual({ kind: "idle" });
  }
});

test("the owner's approval goes to the gateway with the way it is for, and only then to the computer", async () => {
  const app = macApp({ left: 0 });
  const move = jest.fn(async (workspace: string, request: MoveWorkspaceRequest): Promise<MoveWorkspaceReply> =>
    "approval" in request ? { ok: true, value: { step: "done" } } : app.move(workspace, request));
  mockBridge = { ...mockBridge, moveWorkspace: move };
  const request = jest.fn(async (_url: unknown, _init?: RequestInit) => ({ ok: true, json: async () => ({ workspaceId: "ws_approved" }) }) as Response);
  globalThis.fetch = request;
  show({}, "ws_approved");
  shown.plan!("cloud"); // Already there.
  expect(shown.state).toEqual({ kind: "idle" });
  await act(async () => { shown.plan!("mac"); await settle(); });
  expect(shown.state).toMatchObject({ kind: "review" });
  await act(async () => { shown.start(); await new Promise((resolve) => setTimeout(resolve, 20)); });
  expect(shown.state).toEqual({ kind: "done", to: "mac" });
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0]!;
  const body = JSON.parse(String(init!.body)) as Record<string, string>;
  expect(url).toBe("https://example.org/device-workspace/approve");
  expect(body).toEqual({ workspaceId: "ws_approved", move: "mac", approval: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(move.mock.calls.at(-1)).toEqual(["ws_approved", { action: "step", to: "mac", approval: body.approval }]);
  // Leaving and coming back finds it as it was left.
  act(() => root!.unmount());
  root = null;
  show({}, "ws_approved");
  expect(shown.state).toEqual({ kind: "done", to: "mac" });
});

test("a server is picked from any window, and the computer this window is on is never asked", async () => {
  const server: KnownServer = { id: "mch_1", name: "studio-server", workspaceId: "ws_home", online: true };
  mockServers = [server];
  const bridge = jest.fn(macApp().move);
  for (const [window, moveWorkspace] of [["ws_browser", undefined], ["ws_app", bridge]] as const) {
    mockBridge = moveWorkspace === undefined ? null : { shell: { app: "context-desktop" }, moveWorkspace };
    mockServerDoor.mockImplementation(macApp({ left: 1 }).move);
    show({}, window);
    expect(shown.plan === undefined).toBe(moveWorkspace === undefined);
    expect(shown.on).toBeUndefined();
    bridge.mockClear();
    await act(async () => { shown.planOn!("mac", server); await settle(); });
    expect(shown).toMatchObject({ on: "studio-server", state: { kind: "review" } });
    expect(bridge).not.toHaveBeenCalled();
    act(() => shown.close());
  }
  // Only its owner is offered one.
  show({ role: "editor" }, "ws_app");
  expect(shown.planOn).toBeUndefined();
  mockServers = [];
});

test("a switch to a server whose answer was lost is asked about again, and never started or approved", async () => {
  const app = macApp();
  app.pending = "mac";
  app.next.push({ ok: true, value: { step: "done" } });
  mockServerDoor.mockImplementation(app.move);
  mockBridge = null;
  mockServers = [{ id: "mch_1", name: "studio-server", workspaceId: "ws_home", online: true, here: true, pending: "mac" }];
  show({}, "ws_lost");
  await act(settle);
  expect(shown).toMatchObject({ on: "studio-server", state: { kind: "done", to: "mac" } });
  expect(app.asked).toEqual([{ action: "status" }, { action: "step", to: "mac" }]);
  mockServers = [];
});
