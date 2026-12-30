/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useAiCatalog, type AiCatalogState } from "../features/admin/useAiCatalog";
import { PINNED_CONTEXT_SLUG } from "@context/shared";

const mockSlug = PINNED_CONTEXT_SLUG;
const mockLegacy = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockGrant = jest.fn(async (_args: unknown, _refresh: unknown) => ({ accessToken: "grant" }));
let mockRole: string;
jest.mock("convex/react", () => ({
  useQuery: () => [{ workspaceId: "w", slug: mockSlug, role: mockRole }],
  useAction: () => mockLegacy,
}));
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));
jest.mock("../features/console/placeholderData", () => ({ MCP_ENDPOINT: "https://gateway.example/mcp" }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const original = globalThis.fetch;
let root: Root;
let state: AiCatalogState;
const page = { kind: "folderNotes", available: true, cursor: null, notes: [], missing: [] };
const skill = { path: "ai/production/skills/greet.md", size: 21, updatedAt: 42, props: JSON.stringify({ heading: "Hello", lede: "Hi" }) };
const response = (status: number, body: unknown) => ({ status, json: async () => body }) as Response;
const send = jest.fn<typeof fetch>();
function Probe() {
  state = useAiCatalog().state;
  return null;
}
async function open() {
  await act(async () => root.render(createElement(Probe)));
  return state;
}
beforeEach(() => {
  mockRole = "editor";
  mockGrant.mockClear();
  mockLegacy.mockReset().mockResolvedValue(page);
  send.mockReset();
  globalThis.fetch = send as unknown as typeof fetch;
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  globalThis.fetch = original;
});

test("the editor's whole AI directory is paged on its own workspace without a Convex listing", async () => {
  send.mockResolvedValueOnce(response(200, { ...page, cursor: "next", notes: [skill] }))
    .mockResolvedValueOnce(response(200, { ...page, missing: ["ai/not-indexed.md"] }));
  expect(await open()).toMatchObject({ kind: "ready", missing: 1, truncated: false, catalog: {
    skills: [{ title: "Hello", lede: "Hi", size: 21, updatedAt: 42 }],
  } });
  expect(mockGrant).toHaveBeenCalledWith({ workspaceId: "w" }, false);
  expect(send.mock.calls.map(([url, args]) => [url, JSON.parse(String(args?.body))])).toEqual([
    ["https://gateway.example/files/folder-notes", { folder: "ai", subfolders: true }],
    ["https://gateway.example/files/folder-notes", { folder: "ai", subfolders: true, cursor: "next" }],
  ]);
  expect(mockLegacy).not.toHaveBeenCalled();
});

test("a pinned member cannot start the directory read", async () => {
  mockRole = "member";
  expect(await open()).toEqual({ kind: "notEditor" });
  expect(mockGrant).not.toHaveBeenCalled();
  expect(mockLegacy).not.toHaveBeenCalled();
});

test.each([response(403, {}), response(409, { error: "not_object" }), response(200, { ...page, cursor: "next" }),
  response(200, { ...page, notes: [{ ...skill, path: "elsewhere/secret.md" }] })])(
  "a refused, interrupted or invalid continuation discards the earlier page", async (last) => {
    send.mockResolvedValueOnce(response(200, { ...page, cursor: "next", notes: [skill] })).mockResolvedValueOnce(last);
    expect((await open()).kind).toBe("failed");
    expect(mockLegacy).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(2);
  },
);

test("a legacy workspace keeps all pages on its original store after explicit handoff", async () => {
  send.mockResolvedValueOnce(response(409, { error: "not_object" }));
  mockLegacy.mockResolvedValueOnce({ ...page, cursor: "older" }).mockResolvedValueOnce({ ...page, notes: [skill] });
  expect(await open()).toMatchObject({ kind: "ready", catalog: { skills: [{ title: "Hello" }] } });
  expect(send).toHaveBeenCalledTimes(1);
  expect(mockLegacy).toHaveBeenLastCalledWith({ workspaceId: "w", folder: "ai", subfolders: true, cursor: "older" });
});

test.each([401, 403, 503])("a gateway failure (%i) does not query another copy", async (status) => {
  send.mockResolvedValue(response(status, {}));
  expect((await open()).kind).toBe("failed");
  expect(send).toHaveBeenCalledTimes(status === 401 ? 2 : 1);
  expect(mockLegacy).not.toHaveBeenCalled();
});

test("a missing initial grant can use the existing authenticated reader", async () => {
  mockGrant.mockRejectedValueOnce(new Error("grant unavailable"));
  expect((await open()).kind).toBe("ready");
  expect(send).not.toHaveBeenCalled();
  expect(mockLegacy).toHaveBeenCalledTimes(1);
});

test("a long directory stays explicitly truncated at 40 pages", async () => {
  let cursor = 0;
  send.mockImplementation(async () => response(200, { ...page, cursor: String(++cursor) }));
  expect(await open()).toMatchObject({ kind: "ready", truncated: true });
  expect(send).toHaveBeenCalledTimes(40);
  expect(mockLegacy).not.toHaveBeenCalled();
});
