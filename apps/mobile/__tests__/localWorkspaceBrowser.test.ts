/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the app's server are loose on purpose */
/**
 * A workspace hosted on this Mac opens, saves and moves in the ordinary window, and nothing it does reaches the cloud
 * (SUPA-544).
 */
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
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: "g", scopes: [] }) }));
jest.mock("convex/react", () => ({
  useQueries: () => ({}),
  useConvex: () => ({ query: async (ref: any, args: any) => called(ref)(args), action: async (ref: any, args: any) => called(ref)(args) }),
  useQuery: (ref: any, args: any) => { if (args !== "skip" && Object.keys(args ?? {}).length > 0) cloud.push({ name: "query", args }); return undefined; },
  useMutation: (ref: any) => called(ref),
  useAction: (ref: any) => called(ref),
}));
import { useFileBrowser } from "../features/console/files/useFileBrowser";
import { relayedNotes } from "../features/console/files/device/relayedNotes";

let mac: FakeMac, files: any, unmount: () => void, device: any;
const tick = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };
const run = async (work: () => unknown) => { await act(async () => { void work(); }); await tick(3000); };
const onMac = async (op: string, rest: object = {}) => (await mac.localNotes("w1", { op, ...rest }) as any).value;

beforeEach(async () => {
  jest.useFakeTimers(); localStorage.clear(); cloud.length = 0;
  (globalThis as any).fetch = async (url: unknown, init: any) => { cloud.push({ name: `fetch ${String(url)}`, args: init?.body }); return { ok: false, status: 500, json: async () => ({}) }; };
  mac = fakeMac();
  await mac.localNotes("w1", { op: "create", kind: "note", name: "plan.md", private: true, markdown: "# Plan\n\nold words" });
  await openWith(mac.localNotes);
});
async function openWith(door: unknown) {
  unmount?.();
  device = door;
  const root = createRoot(document.createElement("div"));
  function Probe() { files = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true, device } as any); return null; }
  act(() => root.render(createElement(Probe)));
  unmount = () => act(() => root.unmount());
  await tick(1000);
}
afterEach(() => { unmount(); jest.useRealTimers(); });

test("a note opens and what is typed is saved on the Mac, and nothing goes to the cloud", async () => {
  expect(files).toMatchObject({ onThisMac: true, onAMac: true });
  await run(() => files.select("plan.md"));
  expect(files.editor).toMatchObject({ path: "plan.md", draft: "# Plan\n\nold words" });
  await run(() => files.setDraft("# Plan\n\nsecret new words"));
  await tick(20_000);
  const [row] = await onMac("list");
  expect((await onMac("read", { id: row.id })).markdown).toBe("# Plan\n\nsecret new words");
  expect(cloud).toEqual([]);
});

test("typing while the Mac doesn't answer stays on screen and Save sends it to the Mac, never sent to the cloud", async () => {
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

test("on a phone the same browser reads and saves through the Mac, and says when it falls asleep", async () => {
  let awake = true;
  const answer = (status: number, body: object) => ({ ok: status === 200, status, json: async () => body }) as Response;
  await openWith(relayedNotes("https://gateway.test/mcp", async () => "token", (async (_url: unknown, init: any) => {
    if (!awake) return answer(503, { error: "mac_asleep", mac: "Test Mac", seen: true });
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
  expect(files.macAsleep).toEqual({ mac: "Test Mac", seen: true });
  // The note stays open with what was typed, and lands once the Mac is back.
  expect(files.editor.draft).toBe("# Plan\n\nfrom the phone");
  awake = true;
  await run(() => files.save());
  const [row] = await onMac("list");
  expect((await onMac("read", { id: row.id })).markdown).toBe("# Plan\n\nfrom the phone");
  expect(files.macAsleep).toBeUndefined();
  expect(cloud).toEqual([]);
});
