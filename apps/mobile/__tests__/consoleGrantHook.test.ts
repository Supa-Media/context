/** @jest-environment jsdom */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, jest, test } from "@jest/globals";

const mockClient = {};
let mockSession: string | null = "alpha-session";
const mockMint = jest.fn(async () => ({ accessToken: "grant", expiresAt: Date.now() + 3600000, scopes: [] }));
jest.mock("convex/react", () => ({ useConvex: () => mockClient, useAction: () => mockMint }));
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => mockSession }));
import { useConsoleGrant } from "../features/agent/useConsoleGrant";
import { resetNoteReaderHandoffForTests } from "../features/console/files/noteReaderHandoff";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test("all consumers share a session grant and an account change refuses stale consumers", async () => {
  const root = createRoot(document.createElement("div"));
  const consumers: ReturnType<typeof useConsoleGrant>[] = [];
  function Consumer({ index }: { index: number }) {
    consumers[index] = useConsoleGrant();
    return null;
  }
  function render() {
    act(() => root.render(createElement("div", null, ...[0, 1, 2].map(index => createElement(Consumer, { key: index, index })))));
  }
  try {
    render();
    const args = { workspaceId: "alpha" as never };
    await Promise.all(consumers.map(mint => mint(args)));
    expect(mockMint).toHaveBeenCalledTimes(1);
    const previous = consumers[0]!;
    mockSession = "beta-session";
    render();
    await expect(previous(args)).rejects.toThrow("Not authenticated");
    await consumers[0]!(args);
    expect(mockMint).toHaveBeenCalledTimes(2);
    expect(mockMint.mock.calls[0]).not.toEqual(mockMint.mock.calls[1]);
    mockSession = null;
    render();
    await expect(consumers[0]!(args)).rejects.toThrow("Not authenticated");
  } finally {
    act(() => root.unmount());
  }
});

test("an auth token renewed in the same sign-in keeps the grants held, and another sign-in does not", async () => {
  const jwt = (session: string, exp: number) => `h.${btoa(JSON.stringify({ sub: `k17person|${session}`, exp }))}.s`;
  mockSession = jwt("k57first00", 1);
  mockMint.mockClear();
  const root = createRoot(document.createElement("div"));
  let consumer: ReturnType<typeof useConsoleGrant> | undefined;
  const Consumer = () => ((consumer = useConsoleGrant()), null);
  const render = () => act(() => root.render(createElement(Consumer)));
  try {
    render();
    const args = { workspaceId: "alpha" as never };
    await consumer!(args);
    const before = consumer!;
    mockSession = jwt("k57first00", 2);
    render();
    expect(consumer).toBe(before);
    await consumer!(args);
    expect(mockMint).toHaveBeenCalledTimes(1);
    mockSession = jwt("k57second0", 3);
    render();
    await expect(before(args)).rejects.toThrow("Not authenticated");
    await consumer!(args);
    expect(mockMint).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
  }
});

test("the note reader's grant is held for its workspace instead of minting, in memory", async () => {
  resetNoteReaderHandoffForTests();
  mockSession = "reader-session";
  mockMint.mockClear();
  (window as unknown as { __noteReader?: unknown }).__noteReader = {
    slug: "alpha",
    path: "note.md",
    workspaceId: "alpha",
    read: { kind: "file", path: "note.md", text: "", etag: "e", visibility: "private", inherited: "private", exception: false, readOnly: false, encrypted: false },
    grant: { accessToken: "reader-token", expiresAt: Date.now() + 3600000, scopes: [] },
  };
  const root = createRoot(document.createElement("div"));
  let consumer: ReturnType<typeof useConsoleGrant> | undefined;
  function Consumer() {
    consumer = useConsoleGrant();
    return null;
  }
  try {
    act(() => root.render(createElement(Consumer)));
    expect((await consumer!({ workspaceId: "beta" as never })).accessToken).toBe("grant");
    expect((await consumer!({ workspaceId: "alpha" as never })).accessToken).toBe("reader-token");
    expect(mockMint).toHaveBeenCalledTimes(1);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  } finally {
    act(() => root.unmount());
  }
});
