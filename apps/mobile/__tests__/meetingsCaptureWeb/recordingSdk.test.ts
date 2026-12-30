/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { createRecordingSDK } from "@context/sdk";
import { createBrowserHost, type BrowserJournal } from "@context/recordings/browser";
import { advance, resetWebBrowser, teardownWebBrowser, webState } from "./fixtures";

beforeEach(resetWebBrowser);
afterEach(teardownWebBrowser);

function capture() {
  const calls: string[] = [];
  const journal: BrowserJournal = {
    ownerId: "alice", workspaceId: "work", isCurrent: () => true,
    async begin() { calls.push("begin"); },
    async pending() { return []; },
    async checkpoint() {},
    async save(_, slice) { calls.push("save-" + slice.sequence); return "file-" + slice.sequence; },
    async read() { throw Error("Unexpected file read"); },
    async commit(batch) { calls.push("commit"); return { chunkId: batch.chunkId, revision: "1" }; },
    async confirm(chunk) { calls.push("confirm-" + chunk.sequence); },
    async finish() { calls.push("finish"); },
    async discard() { calls.push("discard"); },
  };
  const host = createBrowserHost(journal);
  host.newId = () => "voice-note";
  host.local = async () => [{ text: "hello" }];
  return { sdk: createRecordingSDK(host), calls, journal };
}

const options = { sources: ["microphone"], locale: "en-US", transcription: { mode: "local-only" } } as const;

test("standalone SDK records through a pause and saves its final slice without a meeting", async () => {
  const { sdk, calls } = capture();
  const session = await sdk.start(options);
  await advance(4200);
  await session.pause();
  await advance(2000);
  await session.resume();
  await advance(300);
  const result = await session.stop();
  await advance(1);
  expect(result.durationMs).toBe(4500);
  expect(calls.filter(call => call.startsWith("save"))).toEqual(["save-0", "save-1", "save-2"]);
  expect(calls.filter(call => call.startsWith("confirm"))).toEqual(["confirm-0", "confirm-1", "confirm-2"]);
  expect(webState.tracks.every(t => t.stopped)).toBe(true);
});

test("a failed initial journal write closes the input and rejects startup", async () => {
  const { sdk, journal } = capture();
  journal.begin = async () => { throw Error("No storage"); };
  await expect(sdk.start(options)).rejects.toThrow("No storage");
  expect(webState.tracks.every(t => t.stopped)).toBe(true);
});

test("discard during recording closes the microphone without starting transcription", async () => {
  const { sdk, calls } = capture();
  const session = await sdk.start(options);
  await session.discard();
  await advance(5000);
  expect(calls).toEqual(["begin", "discard"]);
  expect(webState.tracks.every(t => t.stopped)).toBe(true);
});
