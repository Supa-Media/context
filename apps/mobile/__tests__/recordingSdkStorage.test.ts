import { IDBFactory } from "fake-indexeddb";
import { createBrowserStorage } from "@context/recordings/browser";
import type { Recording } from "@context/recordings";
import { beforeEach, expect, test } from "@jest/globals";

const scope = { ownerId: "a", workspaceId: "w", isCurrent: () => true };
const recording: Recording = { ownerId: "a", workspaceId: "w",
  id: "00000000-0000-4000-8000-000000000001", durationMs: 0, capture: "recording",
  sources: ["microphone"], locale: "en", startedAt: new Date().toISOString(),
  policy: { mode: "local-only" }, retention: "until-transcribed", transcription: "running" };
const position = { source: "microphone" as const, sequence: 0, startMs: 0 };

beforeEach(() => { Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: new IDBFactory() }); });

test("unsealed speech recovers in the original workspace and a durable receipt prevents replay", async () => {
  const first = createBrowserStorage(scope);
  await first.begin(recording);
  await first.checkpoint(recording, position, 0, new Uint8Array(3200));
  await first.checkpoint(recording, position, 1, new Uint8Array(3200));
  expect(await first.pending()).toEqual([]);
  expect(await createBrowserStorage({ ...scope, workspaceId: "other" }).pending()).toEqual([]);
  const next = createBrowserStorage(scope);
  const pending = await next.pending();
  expect(pending[0]?.chunks[0]?.endMs).toEqual(200);
  const recordingId = recording.id;
  const chunkId = recordingId + "-microphone-0";
  expect(Buffer.from(await next.readBase64({ recordingId, ...position }), "base64")).toHaveLength(6444);
  await next.commit({ recordingId, chunkId, segments: [{ recordingId, chunkId, id: chunkId + "-s000",
    ...position, endMs: 200, engine: "device", text: "hello" }] });
  const reopened = createBrowserStorage(scope);
  expect(await reopened.pending()).toEqual([]);
  expect((await reopened.transcript(recordingId))[0]?.text).toEqual("hello");
  await expect(reopened.readBase64({ recordingId, ...position })).rejects.toThrow();
});

test("a sealed slice supersedes its checkpoints, then discard clears the recording", async () => {
  const first = createBrowserStorage(scope);
  await first.begin(recording);
  await first.checkpoint(recording, position, 0, new Uint8Array(3200));
  await first.save(recording, { ...position, endMs: 900, mimeType: "audio/webm" }, new Blob(["speech"]));
  const next = createBrowserStorage(scope);
  const pending = await next.pending();
  expect(pending[0]?.chunks).toHaveLength(1);
  expect(pending[0]?.chunks[0]?.endMs).toBe(900);
  await next.discard(recording);
  expect(await createBrowserStorage(scope).pending()).toEqual([]);
});
