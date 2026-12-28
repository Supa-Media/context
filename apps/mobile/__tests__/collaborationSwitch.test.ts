/** @jest-environment jsdom */

/**
 * Opening one note after another: the handle the hook returns, and the
 * callbacks it makes, follow the note in `path`.
 */

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { ConsoleGrantCache, type ConsoleGrant, type GrantRefresh } from "../features/agent/consoleGrantCache";
import { createSharedDoc } from "../features/console/presence/sharedDoc";

const mockIssue = jest.fn<() => Promise<ConsoleGrant>>();
let mockCache: ConsoleGrantCache;
const mockGrant = ({ workspaceId }: { workspaceId: string }, refresh: GrantRefresh = false) =>
  mockCache.get(workspaceId, mockIssue, refresh);
jest.mock("../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockGrant }));

import { useCollaboration } from "../features/console/collaboration/useCollaboration";
import type { DurableCollaboration } from "../features/console/collaboration/durable";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalFetch = globalThis.fetch;

const NOTES: Record<string, { documentId: string; text: string; etag: string }> = {
  "notes/first.md": { documentId: "doc-first", text: "# First\n\nWords of the first note.", etag: "c2.doc-first.r-1" },
  "notes/second.md": { documentId: "doc-second", text: "# Second\n\nWords of the second note.", etag: "c2.doc-second.r-1" },
  "notes/waiting.md": { documentId: "doc-waiting", text: "# Waiting\n\nWords of a note not read yet.", etag: "c2.doc-waiting.r-1" },
};

function served(path: string) {
  const note = NOTES[path]!;
  const shared = createSharedDoc({});
  shared.doc.transact(() => shared.text.insert(0, note.text), "server");
  const result = { documentId: note.documentId, update: shared.snapshot(), text: note.text, etag: note.etag };
  shared.destroy();
  return result;
}

type Body = { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string } };
let requests: Body[];
let renders: { path: string; value: DurableCollaboration | undefined }[];
let root: Root;
/** What the editor holds, as `initialText`/`initialEtag` read it (`textForSeed`). */
let editor: { text: string; etag: string | null };
let props: { path: string } = { path: "" };
/** What the hook handed back to the screen, and which note was on it then. */
let delivered: { onScreen: string; kind: "text" | "state"; text: string }[];
/** Run inside a render, after the hook: an event between a render and its effects. */
let duringRender: (() => void) | null = null;
/** A note whose reads never answer. */
let hang: string | null = null;

function Probe() {
  const value = useCollaboration({
    workspaceId: "workspace",
    endpoint: "https://gateway.example/mcp",
    path: props.path,
    scope: "private",
    initialText: () => editor.text,
    initialEtag: () => editor.etag,
    editable: true,
    onText: (text) => delivered.push({ onScreen: props.path, kind: "text", text }),
    onState: (state) => delivered.push({ onScreen: props.path, kind: "state", text: state.text }),
  });
  duringRender?.();
  renders.push({ path: props.path, value });
  return null;
}

function render(path: string) {
  props = { path };
  return act(async () => {
    root.render(createElement(Probe, { key: "probe", ...props }));
  });
}

async function settle(ms = 0) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

const latest = () => renders[renders.length - 1]!.value;

beforeEach(() => {
  jest.useFakeTimers();
  requests = [];
  renders = [];
  delivered = [];
  hang = null;
  editor = { text: "", etag: null };
  let minted = 0;
  mockCache = new ConsoleGrantCache("switch-test");
  mockIssue.mockReset().mockImplementation(async () => {
    minted += 1;
    return { accessToken: `grant-${minted}`, expiresAt: Date.now() + 3_600_000, scopes: [] };
  });
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Body;
    requests.push(body);
    if (body.path === hang) return new Promise<Response>(() => {});
    return { ok: true, status: 200, json: async () => served(body.path) } as Response;
  }) as typeof fetch;
  root = createRoot(document.createElement("div"));
});

afterEach(() => {
  act(() => root.unmount());
  globalThis.fetch = originalFetch;
  jest.useRealTimers();
});

describe("opening another note", () => {
  test("each render returns only the controller for the note in path", async () => {
    editor = { text: NOTES["notes/first.md"]!.text, etag: NOTES["notes/first.md"]!.etag };
    await render("notes/first.md");
    await settle(10);
    const first = latest()!;
    expect(first.text).toBe(NOTES["notes/first.md"]!.text);
    expect(first.documentId).toBe("doc-first");

    const from = renders.length;
    // The second note's read has not answered yet.
    hang = "notes/second.md";
    editor = { text: NOTES["notes/second.md"]!.text, etag: NOTES["notes/second.md"]!.etag };
    await render("notes/second.md");
    const second = renders.slice(from).filter((one) => one.path === "notes/second.md");
    expect(second.length).toBeGreaterThan(0);
    // Its own handle is there once its effect has run, with nothing read yet.
    const now = latest()!;
    expect(now).not.toBeUndefined();
    expect(now.documentId).toBeNull();
    expect(now.etag).toBeNull();
    for (const one of second) {
      if (one.value === undefined) continue;
      expect(one.value.text).toBe(NOTES["notes/second.md"]!.text);
      expect(one.value.shared).not.toBe(first.shared);
      expect(one.value.documentId).not.toBe("doc-first");
      expect(one.value.etag).not.toBe(NOTES["notes/first.md"]!.etag);
    }
  });

  test("a controller's callbacks run only while its note is in path", async () => {
    editor = { text: NOTES["notes/first.md"]!.text, etag: NOTES["notes/first.md"]!.etag };
    await render("notes/first.md");
    await settle(10);
    const before = latest()!;
    expect(before.ready).toBe(true);

    // The editor and its seed move with the path.
    editor = { text: NOTES["notes/second.md"]!.text, etag: NOTES["notes/second.md"]!.etag };
    // A change that arrives between the render and its effects.
    duringRender = () => before.onChange(`${NOTES["notes/first.md"]!.text}x`);
    await render("notes/second.md");
    duringRender = null;
    await settle(2_000);

    const reported = delivered.filter((one) => one.onScreen === "notes/second.md" && one.text.includes("first note"));
    expect(reported).toEqual([]);
    const written = requests.filter((one) => one.path === "notes/second.md" && (one.update !== undefined || one.replacement !== undefined));
    expect(written).toEqual([]);
  });

  test("a controller waiting for its first read seeds only from its own note", async () => {
    // This note's read never answers, so it takes typing as a draft (`offlineDraft.ts`).
    hang = "notes/waiting.md";
    editor = { text: NOTES["notes/waiting.md"]!.text, etag: NOTES["notes/waiting.md"]!.etag };
    await render("notes/waiting.md");
    await settle(1_500);
    const before = latest()!;
    expect(before.drafting).toBe(true);

    editor = { text: NOTES["notes/second.md"]!.text, etag: NOTES["notes/second.md"]!.etag };
    duringRender = () => before.onChange(`${NOTES["notes/second.md"]!.text} typed`);
    await render("notes/second.md");
    duringRender = null;
    await settle(2_000);
    // Opened again, now that it answers: what it sends is its own.
    hang = null;
    await render("notes/waiting.md");
    await settle(2_000);

    const sent = requests.filter((one) => one.path === "notes/waiting.md" && JSON.stringify(one).includes("second note"));
    expect(sent).toEqual([]);
    expect(delivered.filter((one) => one.onScreen === "notes/second.md" && one.text.includes(" typed"))).toEqual([]);
  });
});
