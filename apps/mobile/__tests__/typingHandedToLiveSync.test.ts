/** @jest-environment jsdom */
/* eslint-disable @typescript-eslint/no-explicit-any -- the stand-ins for the app's server are loose on purpose */
/**
 * From the moment live sync has a note, a key goes to live sync and to nothing else, also before the page is drawn
 * with it, when the editor still hands typing to the old save path (SUPA-455).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const actions: any = {};
const bound: any = {};
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => ({ accessToken: "g", scopes: [] }) }));
jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server");
  return { useQueries: () => ({}), useConvex: () => ({ query: async (ref: any) => getFunctionName(ref).endsWith(":listMyWorkspaces") ? [{ workspaceId: "w1", slug: "w1" }] : null }), useQuery: () => undefined, useMutation: () => async () => undefined,
    useAction: (ref: any) => { const name = getFunctionName(ref); bound[name] ??= (args: any) => actions[name]!(args); return bound[name]; } };
});
import "./gatewayActions";
import { useFileBrowser } from "../features/console/files/useFileBrowser";

const PATH = "1-projects/note.md", BASE = "# Note\n\nbase", OTHER = "1-projects/other.md";
const note = (path: string) => ({ path, text: BASE, etag: "e1", visibility: "private", inherited: "private", exception: false, readOnly: false });
let files: any, writes: any[], taken: string[], unmount: () => void;
const take = (text: string) => { taken.push(text); };
const tick = async (ms: number) => { await act(async () => { await jest.advanceTimersByTimeAsync(ms); }); };

beforeEach(async () => {
  jest.useFakeTimers(); localStorage.clear();
  writes = []; taken = [];
  actions["functions/files:listFiles"] = async () => ({ path: "", folderDefault: "private", truncated: false, manifestUsable: true,
    entries: [PATH, OTHER].map((path) => ({ ...note(path), kind: "file", name: path.split("/")[1] })) });
  actions["functions/files:readNote"] = async ({ path }: any) => note(path);
  actions["functions/files:writeNote"] = async (args: any) => { writes.push(args); return { path: args.path, etag: "e2", conflictCheck: "conditional" }; };
  (globalThis as any).fetch = async () => ({ ok: false, status: 409, json: async () => ({ error: "not_object" }) });
  const root = createRoot(document.createElement("div"));
  function Probe() { files = useFileBrowser({ workspaceId: "w1", tier: "private", canEdit: true }); return null; }
  act(() => root.render(createElement(Probe)));
  unmount = () => act(() => root.unmount());
  await tick(1000);
  await act(async () => { files.select(PATH); });
  await tick(1000);
});
afterEach(() => { unmount(); jest.useRealTimers(); });

test("a key typed once live sync has the note goes there, and is not saved the old way too", async () => {
  await act(async () => {
    const before = files;
    before.setCollaborationOwned(PATH, true, take);
    before.setDraft(`${BASE} late`);
  });
  await tick(20_000);
  expect(taken).toEqual([`${BASE} late`]);
  expect(writes).toEqual([]);
});

test("a key typed after the last draw and before live sync had the note is handed over with it", async () => {
  await act(async () => {
    const before = files;
    before.setDraft(`${BASE} late`);
    before.setCollaborationOwned(PATH, true, take);
  });
  expect(taken).toEqual([`${BASE} late`]);
});

test("live sync letting go of a note is handed nothing more, and another note's typing never goes to it", async () => {
  await act(async () => { files.setCollaborationOwned(PATH, true, take); files.setCollaborationOwned(PATH, false); });
  await act(async () => { files.setDraft(`${BASE} after`); });
  await tick(20_000);
  expect(taken).toEqual([]);
  expect(writes).toHaveLength(1);
  await act(async () => { files.setCollaborationOwned(OTHER, true, take); files.setDraft(`${BASE} after that`); });
  expect(taken).toEqual([]);
});
