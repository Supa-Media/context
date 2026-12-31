/** @jest-environment jsdom */

/**
 * The durable editor's HTTP transport against the gateway's real answers.
 *
 * The controller decides "revoked", "unavailable" and "retry" from a status,
 * and its own suite feeds it `Error("401")`. The gateway answers with a JSON
 * body — `invalid_token`, `not_found`, `collaboration_unavailable` — and the
 * transport used to throw that code instead of the status, so none of those
 * decisions ever fired against a real refusal or outage. This mounts the real
 * hook, the real grant cache and a fetch that answers the way the gateway does.
 */

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { ConsoleGrantCache, type ConsoleGrant, type GrantRefresh } from "../features/agent/consoleGrantCache";
import { createSharedDoc } from "../features/console/presence/sharedDoc";

const mockIssue = jest.fn<() => Promise<ConsoleGrant>>();
let mockCache: ConsoleGrantCache;
const mockGrant = ({ workspaceId }: { workspaceId: string }, refresh: GrantRefresh = false) =>
  mockCache.get(workspaceId, mockIssue, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));

import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import type { DurableCollaboration, DurableStatus } from "../features/console/collaboration/durable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalFetch = globalThis.fetch;
let statuses: DurableStatus[];
let tokens: string[];
let lastMessage: string | undefined;
let latest: DurableCollaboration | undefined;

function body(text: string) {
  const shared = createSharedDoc({});
  shared.doc.transact(() => shared.text.insert(0, text), "server");
  const result = { documentId: "doc-1", update: shared.snapshot(), text, etag: "etag-1" };
  shared.destroy();
  return result;
}

function answer(status: number, value: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => value } as Response;
}

function answerWith(respond: (token: string) => Response | Promise<Response>) {
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const token = String((init?.headers as Record<string, string>).authorization).replace("Bearer ", "");
    tokens.push(token);
    return await respond(token);
  }) as typeof fetch;
}

async function mount(initial: { text?: string; etag?: string | null } = {}) {
  const root = createRoot(document.createElement("div"));
  function Probe() {
    const state = useCollaboration({
      workspaceId: "workspace",
      endpoint: "https://gateway.example/mcp",
      path: "notes/a.md",
      scope: "private",
      initialText: () => initial.text ?? "",
      ...(initial.etag === undefined ? {} : { initialEtag: () => initial.etag ?? null }),
      editable: true,
      onText: () => {},
      onState: (next) => { statuses.push(next.status); },
    });
    latest = state;
    if (state?.message !== undefined) lastMessage = state.message;
    return null;
  }
  await act(async () => { root.render(createElement(Probe)); });
  return root;
}

async function settle(ms = 0) {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms); });
}

beforeEach(() => {
  jest.useFakeTimers();
  statuses = [];
  tokens = [];
  lastMessage = undefined;
  latest = undefined;
  try { localStorage.clear(); } catch { /* no storage in this environment */ }
  let minted = 0;
  mockCache = new ConsoleGrantCache("transport-test");
  mockIssue.mockReset().mockImplementation(async () => {
    minted += 1;
    return { accessToken: `grant-${minted}`, expiresAt: Date.now() + 3_600_000, scopes: [] };
  });
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  jest.clearAllTimers();
  jest.useRealTimers();
});

test("a gateway 401 replaces the credential once and the note still opens", async () => {
  // What the gateway sends for a token another consumer's mint revoked.
  answerWith((token) => token === "grant-1"
    ? answer(401, { error: "invalid_token", error_description: "Unauthorized." })
    : answer(200, body("hello")));
  const root = await mount();
  await settle();
  expect(tokens).toEqual(["grant-1", "grant-2"]);
  expect(statuses[statuses.length - 1]).toBe("saved");
  act(() => root.unmount());
});

test("a 401 against the replacement is a revocation", async () => {
  answerWith(() => answer(401, { error: "invalid_token" }));
  const root = await mount();
  await settle();
  expect(statuses[statuses.length - 1]).toBe("revoked");
  expect(mockIssue).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});

test("the gateway's not_found is an unavailable note, not a generic error", async () => {
  answerWith(() => answer(404, { error: "not_found" }));
  const root = await mount();
  await settle();
  expect(statuses[statuses.length - 1]).toBe("unavailable");
  act(() => root.unmount());
});

test("a delegate-seat refusal is shown in its own words, not as revoked access", async () => {
  const message = "refused: delegate on notes/a.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
  answerWith(() => answer(403, { error: "forbidden", code: "SEAT_READ_ONLY", message }));
  const root = await mount();
  await settle();
  expect(statuses).not.toContain("revoked");
  expect(statuses[statuses.length - 1]).toBe("error");
  expect(lastMessage).toBe(message);
  act(() => root.unmount());
});

test("a delegate-seat refusal of an offline draft keeps its sentence and is not resent by a repair", async () => {
  const message = "refused: delegate on notes/a.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
  const replacements: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body)) as { replacement?: { expectedEtag: string; text: string; unseen?: boolean } };
    const token = String((init?.headers as Record<string, string>).authorization).replace("Bearer ", "");
    tokens.push(token);
    if (sent.replacement !== undefined) {
      replacements.push(sent);
      if (replacements.length === 1) return answer(403, { error: "forbidden", code: "SEAT_READ_ONLY", message });
      return answer(200, body(sent.replacement.text));
    }
    throw new TypeError("Network request failed");
  }) as typeof fetch;
  const root = await mount({ text: "hello", etag: "c2.doc-1.r1" });
  await settle(50);
  // The shown version is enough to type an offline draft, which goes as an exact-base replacement.
  expect(latest?.drafting).toBe(true);
  await act(async () => { latest?.onChange("hello world"); });
  await settle(700);
  expect(replacements).toHaveLength(1);
  expect(replacements[0]?.replacement).toEqual({ expectedEtag: "c2.doc-1.r1", text: "hello world", unseen: true });
  expect(latest?.status).toBe("error");
  expect(latest?.message).toBe(message);
  expect(latest?.recovery?.desired).toBe("hello world");
  // A repair must not resend the refused words as they are.
  await act(async () => { latest?.repair(); });
  await settle(50);
  expect(replacements).toHaveLength(1);
  // The person restores the delegate line: the corrected draft goes next and lands.
  await act(async () => { latest?.onChange("hello restored"); });
  await settle(700);
  expect(replacements).toHaveLength(2);
  expect(replacements[1]?.replacement).toEqual({ expectedEtag: "c2.doc-1.r1", text: "hello restored", unseen: true });
  expect(latest?.status).toBe("saved");
  expect(latest?.recovery).toBeUndefined();
  act(() => root.unmount());
});

test("a delegate-seat refusal of a live edit keeps its sentence and is not resent until the person edits again", async () => {
  const message = "refused: delegate on notes/a.md says who @bob's executive assistant and missed-asks bot are, and only @bob may change it. Leave that line as it is, then try again. Nothing was written.";
  const updates: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body)) as { update?: string };
    const token = String((init?.headers as Record<string, string>).authorization).replace("Bearer ", "");
    tokens.push(token);
    if (sent.update !== undefined) {
      updates.push(sent);
      if (updates.length === 1) return answer(403, { error: "forbidden", code: "SEAT_READ_ONLY", message });
      return answer(200, body("hello restored"));
    }
    return answer(200, body("hello"));
  }) as typeof fetch;
  const root = await mount();
  await settle();
  expect(latest?.status).toBe("saved");
  await act(async () => { latest?.onChange("hello seat change"); });
  await settle(200);
  expect(updates).toHaveLength(1);
  expect(latest?.status).toBe("error");
  expect(latest?.message).toBe(message);
  expect(latest?.pending).toBe(1);
  // A repair reads the note but does not send the refused update again.
  await act(async () => { latest?.repair(); });
  await settle(50);
  expect(updates).toHaveLength(1);
  expect(latest?.pending).toBe(1);
  // A new local edit is the person's correction: it sends again.
  await act(async () => { latest?.onChange("hello restored"); });
  await settle(200);
  expect(updates).toHaveLength(2);
  expect(latest?.pending).toBe(0);
  expect(latest?.status).toBe("saved");
  expect(latest?.message).toBeUndefined();
  act(() => root.unmount());
});

test("a request that never answers is abandoned as a network failure", async () => {
  // A connection that hangs: only the transport's own deadline ends it, and a
  // browser's fetch rejects when that deadline aborts it.
  globalThis.fetch = ((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  })) as typeof fetch;
  const root = await mount();
  await settle(29_000);
  expect(statuses).not.toContain("offline");
  await settle(1_000);
  // Retryable, so the note waits for a connection instead of claiming that
  // local storage failed.
  expect(statuses[statuses.length - 1]).toBe("offline");
  act(() => root.unmount());
});
