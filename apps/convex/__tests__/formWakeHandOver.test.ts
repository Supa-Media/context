import { describe, expect, test } from "vitest";
import { watchSheetSaves } from "../functions/lib/formWakeHandOver";

// Answers a collect link, the app's form submit or the app's sheet editor save reach the form wake
// (`functions/lib/formWakeHandOver.ts`, Dev 2026-12-07): the sheet as saved is handed to the workspace object, never
// kept here, and the hand-over never fails or stalls the operation.

const ctx = (kind: string | null = "shared") => ({ runQuery: async () => kind }) as never;
const WS = "ws_1" as never;
const SHEET = "Id,By,At:date,name\nr-0000aaaa,@public,2026-12-07T17:00Z,Ada\n";

function fakeStore() {
  const puts: string[] = [];
  return { puts, store: { put: async (path: string, _body: unknown) => (puts.push(path), { etag: `"e-${puts.length}"` }) } };
}

describe("watchSheetSaves", () => {
  test("a form submit's sheet is handed over once the write lands, as a respondent's answer, with the workspace kind", async () => {
    const { store } = fakeStore();
    const handed: unknown[] = [];
    const watch = watchSheetSaves(store, "form");
    await store.put("forms/serve/serve.csv", SHEET);
    await store.put("website/serve.md", "# Serve");
    expect(await watch.handOver(ctx(), WS, { saved: async (call) => (handed.push(call), { served: true }) })).toBe(1);
    expect(handed).toEqual([{ path: "forms/serve/serve.csv", etag: '"e-1"', text: SHEET, own: false, workspaceKind: "shared" }]);
    // Handed once: a second call has nothing left.
    expect(await watch.handOver(ctx(), WS, { saved: async () => ({}) })).toBe(0);
  });

  test("any other operation is left alone and hands nothing over", async () => {
    const { store } = fakeStore();
    const original = store.put;
    const watch = watchSheetSaves(store, "move");
    expect(store.put).toBe(original);
    await store.put("forms/serve/serve.csv", SHEET);
    expect(await watch.handOver(ctx(), WS, { saved: async () => ({}) })).toBe(0);
  });

  test("a sealed sheet's bytes are never handed over, only that it is locked", async () => {
    const { store } = fakeStore();
    const watch = watchSheetSaves(store, "write");
    await store.put("forms/serve/serve.csv", "---\ncontext_encryption: v1\n---\nciphertext");
    const told: unknown[] = [];
    expect(await watch.handOver(ctx(), WS, { saved: async (call) => void told.push(["saved", call]), locked: async (call) => void told.push(["locked", call]) })).toBe(0);
    expect(told).toEqual([["locked", { path: "forms/serve/serve.csv", etag: '"e-1"' }]]);
  });

  test("an object that throws or hangs never fails the operation", async () => {
    const { store } = fakeStore();
    const watch = watchSheetSaves(store, "form");
    await store.put("forms/serve/serve.csv", SHEET);
    await expect(watch.handOver(ctx(), WS, { saved: async () => Promise.reject(new Error("down")) })).resolves.toBe(0);
    const slow = watchSheetSaves(fakeStore().store, "sheetAppend");
    const started = Date.now();
    const second = fakeStore();
    const hung = watchSheetSaves(second.store, "sheetAppend");
    await second.store.put("forms/serve/serve.csv", SHEET);
    await expect(hung.handOver(ctx(), WS, { saved: () => new Promise(() => {}) })).resolves.toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(await slow.handOver(ctx(), WS, null)).toBe(0);
  });
});
