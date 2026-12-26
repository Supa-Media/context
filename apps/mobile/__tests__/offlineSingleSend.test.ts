/**
 * @jest-environment jsdom
 */

/**
 * SUPA-445 replayed: a note made offline reached the server and the app still
 * said "1 note needs you".
 *
 * On opening the app the context list had not loaded, so the pass for the other
 * contexts knew of no open one and took every queue; the console then loaded the
 * same queue and sent it too. The second create was refused and parked.
 *
 * The real hooks over the real web store; the server is a stand-in that refuses
 * a stale write as the gateway does, and holds each answer until released.
 *
 * Sabotage record (temporary local edits, reverted): with either drain not
 * claiming, or the console ignoring the other pass's result, 7 of the first 10
 * fail; with no handling of a switch mid-send, the switching test fails; with
 * the write-back overwriting the record, the last test fails.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { getOutbox, putOutbox } from "../features/offline/cache";
import { emptyOutbox, enqueue, type PendingWrite } from "../features/offline/outbox";
import { openStore } from "../features/offline/store";
import type { WriteOutcome } from "../features/offline/sync";
import { useBackgroundDrain } from "../features/offline/useBackgroundDrain";
import { useOfflineNotes, type OfflineNotes } from "../features/offline/useOfflineNotes";

let mockSingleSend = true;
jest.mock("../features/flags/useFlag", () => ({
  useFlagOnceKnown: () => mockSingleSend,
  useFlagOrDefaultWhereConnected: () => false,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The server: one version per path, and answers that wait to be let through. */
const notes = new Map<string, { text: string; etag: string }>();
let sends: string[] = [];
let waiting: (() => void)[] = [];
let version = 0;

function write(workspaceId: string, pending: PendingWrite): Promise<WriteOutcome> {
  sends.push(`${workspaceId}/${pending.path}`);
  return new Promise((resolve) => {
    waiting.push(() => {
      const key = `${workspaceId}/${pending.path}`;
      const current = notes.get(key)?.etag ?? null;
      if (current !== pending.baseEtag) {
        resolve({ kind: "conflict", currentEtag: current ?? undefined, message: "changed" });
        return;
      }
      const etag = `v${++version}`;
      notes.set(key, { text: pending.text, etag });
      resolve({ kind: "written", etag, conflictCheck: "conditional" });
    });
  });
}

const tick = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))));

/** Let every held answer through, and whatever that sets off. */
async function serve(): Promise<void> {
  for (let round = 0; round < 10; round++) {
    await tick();
    for (const answer of waiting.splice(0)) answer();
  }
  await tick();
}

let api: OfflineNotes;
let written: string[] = [];

function Elsewhere({ open }: { open: string | null }): null {
  useBackgroundDrain({ openWorkspaceId: open, write });
  return null;
}

function Console({ workspaceId }: { workspaceId: string | null }): null {
  api = useOfflineNotes({
    workspaceId,
    tier: "private",
    write: (pending) => write(workspaceId!, pending),
    onWritten: (result) => written.push(result.path),
  });
  return null;
}

let root: Root;
async function render(...children: ReactElement[]): Promise<void> {
  await act(async () => root.render(createElement("div", null, ...children)));
  await tick();
}
const elsewhere = (open: string | null) => createElement(Elsewhere, { key: "elsewhere", open });
const consoleOn = (workspaceId: string | null) => createElement(Console, { key: "console", workspaceId });

async function queue(workspaceId: string, path: string, baseEtag: string | null = null): Promise<void> {
  if (baseEtag !== null) notes.set(`${workspaceId}/${path}`, { text: "before", etag: baseEtag });
  const store = openStore();
  await putOutbox(
    store,
    enqueue(await getOutbox(store, workspaceId), { path, text: "typed offline", baseEtag, now: 1_000 }),
  );
}

const left = async (workspaceId: string) =>
  (await getOutbox(openStore(), workspaceId)).writes.map((entry) => [entry.path, entry.state]);

beforeEach(() => {
  mockSingleSend = true;
  notes.clear();
  version = 0;
  sends = [];
  waiting = [];
  written = [];
  window.localStorage.clear();
  root = createRoot(document.createElement("div"));
});

afterEach(async () => {
  await serve();
  await act(async () => root.unmount());
});

describe.each([
  ["a new note", null],
  ["an edit to a note", "e0"],
])("opening the app with %s waiting", (_, baseEtag) => {
  test("sends it once when the context list has not loaded, and nothing needs the person", async () => {
    await queue("ws_a", "a.md", baseEtag);
    await render(elsewhere(null), consoleOn(null));
    await render(elsewhere("ws_a"), consoleOn("ws_a"));
    await serve();

    expect(sends).toEqual(["ws_a/a.md"]);
    expect(await left("ws_a")).toEqual([]);
    expect(api.outbox.writes).toEqual([]);
    expect(written).toEqual(["a.md"]);
  });

  test("sends it once when both start in the same commit", async () => {
    await queue("ws_a", "a.md", baseEtag);
    await render(consoleOn("ws_a"), elsewhere(null));
    await serve();

    expect(sends).toEqual(["ws_a/a.md"]);
    expect(await left("ws_a")).toEqual([]);
    expect(api.outbox.writes).toEqual([]);
  });

  test("with the flag off, is the bug: two sends and a conflict", async () => {
    mockSingleSend = false;
    await queue("ws_a", "a.md", baseEtag);
    await render(elsewhere(null), consoleOn(null));
    await render(elsewhere("ws_a"), consoleOn("ws_a"));
    await serve();

    expect(sends).toEqual(["ws_a/a.md", "ws_a/a.md"]);
    expect(api.outbox.writes.map((entry) => entry.state)).toEqual(["conflicted"]);
  });
});

test("typing while the other pass is sending is kept, and goes after it on the new version", async () => {
  await queue("ws_a", "a.md");
  await render(elsewhere(null));
  await render(elsewhere(null), consoleOn("ws_a"));
  await act(async () => api.queueSave({ path: "a.md", text: "typed since", baseEtag: null }));
  await act(async () => void (await new Promise((done) => setTimeout(done, 1_200))));
  await serve();

  expect(sends).toEqual(["ws_a/a.md", "ws_a/a.md"]);
  expect(notes.get("ws_a/a.md")?.text).toBe("typed since");
  expect(await left("ws_a")).toEqual([]);
  expect(api.outbox.writes).toEqual([]);
});

test("contexts that are not open still send theirs", async () => {
  await queue("ws_a", "a.md");
  await queue("ws_b", "b.md");
  await render(elsewhere(null), consoleOn(null));
  await render(elsewhere("ws_a"), consoleOn("ws_a"));
  await serve();

  expect([...sends].sort()).toEqual(["ws_a/a.md", "ws_b/b.md"]);
  expect(await left("ws_b")).toEqual([]);
});

test("switching context mid-send does not send again on the way back", async () => {
  await queue("ws_a", "a.md");
  await render(consoleOn("ws_a"));
  await render(consoleOn("ws_b"));
  await serve();
  await render(consoleOn("ws_a"));
  await serve();

  expect(sends).toEqual(["ws_a/a.md"]);
  expect(await left("ws_a")).toEqual([]);
  expect(api.outbox.writes).toEqual([]);
});

test("a real conflict is still shown", async () => {
  await queue("ws_a", "a.md", "e0");
  notes.set("ws_a/a.md", { text: "somebody else's", etag: "e9" });
  await render(elsewhere(null), consoleOn(null));
  await render(elsewhere("ws_a"), consoleOn("ws_a"));
  await serve();

  expect(sends).toEqual(["ws_a/a.md"]);
  expect(api.outbox.writes.map((entry) => entry.state)).toEqual(["conflicted"]);
  expect(notes.get("ws_a/a.md")?.text).toBe("somebody else's");
});

test("typing saved to the device while a pass is sending is not overwritten by it", async () => {
  await queue("ws_a", "a.md");
  await render(elsewhere(null));
  const store = openStore();
  await putOutbox(
    store,
    enqueue(await getOutbox(store, "ws_a"), { path: "a.md", text: "typed since", baseEtag: null, now: Date.now() + 1 }),
  );
  await serve();

  const [kept] = (await getOutbox(store, "ws_a")).writes;
  expect([kept?.text, kept?.baseEtag, kept?.state]).toEqual(["typed since", "v1", "pending"]);
});
