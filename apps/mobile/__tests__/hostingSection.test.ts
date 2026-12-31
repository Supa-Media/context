/** @jest-environment jsdom */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { HostingView, type HostingAnswers } from "../features/console/storage/hosting/HostingSection";
import type { HostingMovePlan, HostingMoveState } from "../features/console/storage/hostingMove";
import type { KnownServer } from "../features/console/storage/serverDoor";
import type { MacHost } from "../features/console/storage/macHost";
import type { HostingConnection } from "../features/console/storage/useHostingConnection";
import type { ConsoleData } from "../features/console/types";

let mockOwnWindow = false;
let mockStayAwake: ((on?: boolean) => Promise<boolean>) | undefined;
jest.mock("@context/desktop-bridge", () => ({
  ...jest.requireActual<object>("@context/desktop-bridge"),
  getDesktopBridge: () => ({ stayAwake: mockStayAwake }),
}));
jest.mock("../features/console/storage/useLocalHosting", () => ({ canHostLocally: () => true, opensOwnWindow: () => mockOwnWindow, useLocalHosting: () => async () => {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const container = document.createElement("div");
let root: ReturnType<typeof createRoot> | null = null;
const calls = { plan: jest.fn(), planOn: jest.fn(), start: jest.fn(), cancel: jest.fn(), retry: jest.fn(), close: jest.fn(), connect: jest.fn() };

interface Shown {
  local?: boolean;
  here?: boolean;
  owner?: boolean;
  kind?: "shared" | "personal";
  mac?: boolean;
  old?: boolean;
  state?: HostingMoveState;
  connection?: HostingConnection["state"] | null;
  host?: MacHost;
  onClose?: () => void;
  servers?: KnownServer[];
  on?: string;
}
function show({ local = false, here = false, owner = true, kind = "shared", mac = true, old = false, state = { kind: "idle" }, connection = null, host, onClose, servers, on }: Shown = {}) {
  const { connect, plan, planOn, ...rest } = calls;
  const answers: HostingAnswers = {
    mac,
    move: { state, ...rest, ...(old || !mac ? {} : { plan }), ...(servers ? { servers, planOn } : {}), ...(on ? { on } : {}) },
    connection: connection === null ? null : { state: connection, label: "", connect },
  };
  const data = {
    selectedContextId: "ws",
    contexts: [{ id: "ws", slug: "field-notes", displayName: "Field notes", kind, role: owner ? "owner" : "member", status: "ok", ...(local ? { hosting: "local" } : {}) }],
    members: { members: [{ isMe: true, email: "dana@example.com" }] },
    files: { onThisMac: here },
    macHost: host,
  } as unknown as ConsoleData;
  if (root === null) {
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root!.render(createElement(HostingView, { data, owner, onClose, ...answers }, "storage rows")));
  return container.textContent ?? "";
}
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container.remove();
  jest.clearAllMocks();
});
const press = (id: string) => act(() => container.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const pressWords = (words: string) => act(() => [...container.querySelectorAll<HTMLElement>("button,a,[role=button],[role=link]")].find((each) => each.textContent === words)!.click());

test("only a Mac app that still has its own window for local notes is offered it", () => {
  expect(show({ local: true })).not.toContain("window of its own");
  mockOwnWindow = true;
  expect(show({ local: true })).toContain("Opens in a window of its own.");
  expect(show({ local: true, owner: false })).not.toContain("window of its own");
  mockOwnWindow = false;
});

const plan: HostingMovePlan = { from: "cloud", to: "mac", notes: 214, files: 31, bytes: 0, people: 2 };

test("a workspace in the cloud says so, keeps its storage rows and offers this computer", () => {
  const words = show();
  expect(words).toContain("@field-notes lives here");
  expect(words).toContain("Context Cloud");
  expect(words).toContain("storage rows");
  press("hosting-move-here");
  expect(calls.plan).toHaveBeenCalledWith("mac");
});

const tagged = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent?.includes("Experimental") ?? false;

test("keeping a workspace on a computer is marked experimental, and the cloud isn't", () => {
  show();
  expect([tagged("hosting-lives"), tagged("hosting-move")]).toEqual([false, true]);
  show({ local: true, here: true });
  expect([tagged("hosting-lives"), tagged("hosting-move")]).toEqual([true, false]);
});

test("what can't be moved from here says what to do, with no button", () => {
  expect(show({ mac: false })).toContain("Open the Context app on your computer, then come back to this page there.");
  expect(container.querySelector('[data-testid="hosting-move-here"]')).toBeNull();
  expect(show({ old: true })).toContain("Update the Context app to move it here.");
  expect(container.querySelector('[data-testid="hosting-move-here"]')).toBeNull();
  expect(show({ owner: false })).not.toContain("Move it to a computer");
  expect(show({ kind: "personal" })).not.toContain("Move it to a computer");
});

test("a computer that isn't connected asks for that first, then carries on by itself, once", () => {
  show({ connection: "connect" });
  press("hosting-move-here");
  expect(calls.plan).not.toHaveBeenCalled();
  expect(container.textContent).toContain("dana@example.com, the owner of @field-notes");
  press("hosting-connect");
  expect(calls.connect).toHaveBeenCalledTimes(1);
  show({ connection: "connecting" });
  expect(calls.plan).not.toHaveBeenCalled();
  show({ connection: null });
  expect(calls.plan).toHaveBeenCalledTimes(1);
  expect(calls.plan).toHaveBeenCalledWith("mac");
  show({ connection: null });
  expect(calls.plan).toHaveBeenCalledTimes(1);
});

test("the wrong account says which one is needed and that nothing changed; Not now moves nothing", () => {
  show({ connection: "reconnect" });
  press("hosting-move-here");
  expect(container.textContent).toContain("Couldn’t connect with that account");
  expect(container.textContent).toContain("Nothing has changed.");
  expect(container.textContent).toContain("dana@example.com");
  pressWords("Not now");
  show({ connection: null });
  expect(calls.plan).not.toHaveBeenCalled();
});

test("connecting so other devices can reach it does not start a move", () => {
  expect(show({ local: true, here: true, connection: "connect" })).toContain("Can’t reach it until this computer is connected");
  press("hosting-connect-open");
  show({ local: true, here: true, connection: null });
  expect(calls.plan).not.toHaveBeenCalled();
});

test("on this computer the way out is Context Cloud, and reach is drawn only when something answers it", () => {
  const words = show({ local: true, here: true });
  expect(words).toContain("Opens and saves with no internet.");
  expect(words).not.toContain("Who can reach it");
  press("hosting-move-here");
  expect(calls.plan).toHaveBeenCalledWith("cloud");
});

test("the keep-awake switch shows what the app says holds, for the owner on the computer that keeps it", async () => {
  let holds = false;
  const stayAwake = jest.fn(async (on?: boolean) => (on === undefined ? holds : (holds = on)));
  mockStayAwake = stayAwake;
  const toggle = () => container.querySelector<HTMLElement>('[data-testid="hosting-stay-awake"]');
  show({ local: true, here: true });
  await act(async () => {});
  expect(toggle()?.getAttribute("aria-checked")).toBe("false");
  await act(async () => toggle()!.click());
  expect(stayAwake).toHaveBeenLastCalledWith(true);
  expect(toggle()?.getAttribute("aria-checked")).toBe("true");
  // Another computer's, or somebody else's, is not this window's to turn.
  for (const away of [{ here: false }, { here: true, owner: false }]) {
    show({ local: true, ...away });
    await act(async () => {});
    expect(toggle()).toBeNull();
  }
  mockStayAwake = undefined;
});

test("away from its computer the page says which computer and what to do there", () => {
  expect(show({ local: true, mac: false })).toContain("Open the Context app on that computer to read and write its notes.");
  expect(container.querySelector('[data-testid="hosting-move-here"]')).toBeNull();
  expect(show({ local: true, mac: false, owner: false })).toContain("Only its owner can move it, from that computer.");
  expect(show({ local: true, mac: false, host: { state: "asleep", name: "Dana’s MacBook Pro" } })).toContain("Wake it to open them.");
});

test("the review starts, or leaves, or says why it can't start", () => {
  expect(show({ state: { kind: "review", plan } })).toContain("214 notes and 31 files");
  expect(container.textContent).toContain("2 other people");
  press("hosting-move-start");
  expect(calls.start).toHaveBeenCalledTimes(1);
  pressWords("Not now");
  expect(calls.close).toHaveBeenCalledTimes(1);
  expect(show({ state: { kind: "review", plan: { ...plan, blocked: "This computer is full." } } })).toContain("This computer is full.");
  expect(container.querySelector('[data-testid="hosting-move-start"]')).toBeNull();
});

test("a move says where the notes are, and can't be cancelled while it switches", () => {
  const onClose = jest.fn();
  expect(show({ onClose, state: { kind: "moving", to: "mac", step: "checking", done: 146, total: 214 } })).toContain("146 of 214 match");
  expect(container.textContent).toContain("@field-notes stays in the cloud until every note is checked.");
  expect(container.querySelector('[role="progressbar"]')!.getAttribute("aria-valuenow")).toBe("84");
  expect(show({ onClose, state: { kind: "moving", to: "cloud", step: "copying", done: 0, total: 214, preparing: true } })).toContain("Getting storage ready in Context Cloud. This takes about 5 minutes.");
  show({ onClose, state: { kind: "moving", to: "mac", step: "checking", done: 146, total: 214 } });
  pressWords("Cancel move");
  expect(calls.cancel).toHaveBeenCalledTimes(1);
  press("hosting-keep-writing");
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(show({ state: { kind: "moving", to: "mac", step: "switching", done: 214, total: 214 } })).not.toContain("Cancel move");
});

test("a stopped move says it changed nothing, names what didn't copy, and tries again", () => {
  const items = ["a", "b", "c", "d", "e", "f", "g"].map((each) => `Note ${each}`);
  const words = show({ state: { kind: "failed", to: "cloud", message: "7 notes didn’t copy.", items } });
  expect(words).toContain("@field-notes is still on this computer and works as before.");
  expect(words).toContain("Note e");
  expect(words).not.toContain("Note f");
  expect(words).toContain("and 2 more");
  press("hosting-move-retry");
  expect(calls.retry).toHaveBeenCalledTimes(1);
});

test("the keyboard goes to the page that opens, and back to the button that opened it", () => {
  show({ connection: "connect" });
  const opener = () => container.querySelector<HTMLElement>('[data-testid="hosting-move-here"]')!;
  opener().focus();
  press("hosting-move-here");
  expect(document.activeElement?.textContent).toBe("Connect this computer");
  pressWords("Not now");
  expect(document.activeElement).toBe(opener());
});

test("a move says it is getting ready, and that it heard Cancel", () => {
  expect(show({ state: { kind: "moving", to: "mac", step: "copying", done: 0, total: 0 } })).toContain("Getting ready");
  expect(container.textContent).not.toContain("0 of 0");
  expect(show({ state: { kind: "moving", to: "mac", step: "copying", done: 3, total: 9, stopping: true } })).toContain("Stopping…");
  pressWords("Stopping…");
  expect(calls.cancel).not.toHaveBeenCalled();
});

test("a move that stopped says at which step", () => {
  const words = show({ state: { kind: "failed", to: "mac", message: "A note changed.", at: { step: "checking", done: 1, total: 9 } } });
  expect(words).toContain("Everything copied");
  expect(words).toContain("A note changed.");
  expect(words).toContain("Not started");
});

const SERVER: KnownServer = { id: "mch_1", name: "studio-server", workspaceId: "ws_home", online: true };

test("a server is offered in a browser, and only one that is on can be picked", () => {
  const text = show({ mac: false, servers: [SERVER, { ...SERVER, id: "mch_2", name: "old-box", online: false }] });
  expect(text).toContain("studio-serverExperimentalWorks while it’s on and online.");
  expect(text).toContain("Offline. Turn it on");
  expect(container.querySelector('[data-testid="hosting-move-here-mch_2"]')).toBeNull();
  press("hosting-move-here-mch_1");
  expect(calls.planOn).toHaveBeenCalledWith("mac", SERVER);
  expect(calls.plan).not.toHaveBeenCalled();
  for (const not of [{ owner: false }, { kind: "personal" as const }]) expect(show({ mac: false, servers: [SERVER], ...not })).not.toContain("studio-server");
});

test("a workspace on a server moves back from anywhere, once the server has said it is there", () => {
  const host: MacHost = { state: "awake", name: "studio-server" };
  expect(show({ local: true, mac: false, host, servers: [{ ...SERVER, here: false }] })).toContain("Open the Context app on that computer, then");
  expect(show({ local: true, mac: false, host, servers: [SERVER] })).toContain("or turn your server on");
  expect(show({ local: true, mac: false, host, servers: [{ ...SERVER, here: true }] })).not.toContain("Open the Context app");
  press("hosting-move-here");
  expect(calls.planOn).toHaveBeenCalledWith("cloud", { ...SERVER, here: true });
  expect(show({ local: true, mac: false, host, owner: false, servers: [{ ...SERVER, here: true }] })).toContain("Only its owner can move it");
});

test("every page of a move to a server names it, and never says this computer", () => {
  const plan: HostingMovePlan = { from: "cloud", to: "mac", notes: 3, files: 0, bytes: 10, people: 2 };
  const pages: HostingMoveState[] = [
    { kind: "review", plan },
    { kind: "review", plan: { ...plan, notes: 0 } },
    { kind: "review", plan: { ...plan, from: "mac", to: "cloud" } },
    { kind: "moving", to: "mac", step: "copying", done: 1, total: 3 },
    { kind: "moving", to: "cloud", step: "copying", done: 1, total: 3 },
    { kind: "failed", to: "mac", message: "No.", at: { step: "copying", done: 1, total: 3 } },
    { kind: "failed", to: "cloud", message: "No." },
    { kind: "done", to: "mac" },
  ];
  for (const state of pages) {
    const text = show({ mac: false, state, on: "studio-server" });
    expect(text).toContain("studio-server");
    expect(text).not.toMatch(/this computer/i);
  }
});
