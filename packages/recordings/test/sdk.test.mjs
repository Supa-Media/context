import test from "node:test";
import assert from "node:assert/strict";
import { createRecordingSDK } from "../index.js";

const options = { sources: ["microphone"], locale: "en-US", transcription: { mode: "local-only" } };
const fallback = { ...options, transcription: { mode: "local-first", consentId: "consent-v1" } };
function fixture() {
  let session, input, current = true, consent = true;
  const log = [], queued = new Map(), commits = [];
  const host = {
    ownerId: "alice", workspaceId: "work", newId: () => "rec1",
    isCurrent: () => current,
    prepare: async () => "ready",
    canUpload: token => consent && token === "consent-v1",
    async open(recording, events) {
      session = recording;
      input = events;
      log.push("open");
      return {
        async pause() { log.push("pause"); },
        async resume() { log.push("resume"); },
        async stop() { log.push("stop"); },
        async discard() { queued.clear(); log.push("discard"); },
      };
    },
    async pending() { return [{ recording: session, chunks: [...queued.values()] }]; },
    async local() { log.push("local"); return [{ text: "hello" }]; },
    async cloud() { log.push("cloud"); return [{ text: "hello" }]; },
    async commit(batch) { commits.push(batch); log.push("commit"); return { chunkId: batch.chunkId, revision: "1" }; },
    async confirm(chunk) { log.push("confirm"); queued.delete(chunk.sequence); },
  };
  function push(sequence = 0) {
    const chunk = { sequence, source: "microphone", startMs: sequence * 100, endMs: sequence * 100 + 100,
      localHandle: "device-only", mimeType: "audio/wav" };
    queued.set(sequence, chunk);
    return input.chunk(chunk);
  }
  return { host, push, commits, log, queued, sdk: createRecordingSDK(host), events: () => input,
    revoke() { consent = false; }, switch() { current = false; } };
}

test("SDK streams partial and durable events without exposing handles", async () => {
  const f = fixture();
  assert.equal(await f.sdk.prepare("en-US"), "ready");
  const session = await f.sdk.start(options);
  const events = [];
  session.subscribe(e => events.push(e));
  f.events().partial("microphone", "he");
  assert.equal(f.commits.length, 0);
  await f.push();
  await session.pause(); await session.resume();
  const result = await session.stop();
  assert.equal(result.capture, "stopped");
  assert.equal(result.transcription, "complete");
  assert.equal(result.durationMs, 100);
  assert.deepEqual(f.log, ["open", "local", "commit", "confirm", "pause", "resume", "stop"]);
  assert.equal(events.filter(e => e.type === "saved").length, 1);
  assert.equal(events.filter(e => e.type === "partial").length, 1);
  assert.ok(!JSON.stringify(events).includes("device-only"));
  await assert.rejects(session.resume());
});

test("stop flushes capture without waiting for recognition, coalesces duplicate deliveries", async () => {
  const f = fixture();
  let finish;
  f.host.local = () => new Promise(resolve => { finish = resolve; });
  const session = await f.sdk.start(options);
  const tasks = [f.push(), f.push()];
  const result = await session.stop();
  assert.equal(result.transcription, "pending");
  finish([{ text: "late" }]);
  await Promise.all(tasks);
  assert.equal(f.commits.length, 1);
  assert.equal(f.queued.size, 0);
});

test("restart replays the same IDs only after a matching durable receipt, without opening input", async () => {
  const f = fixture();
  await f.sdk.start(options);
  const commit = f.host.commit;
  f.host.commit = async batch => { await commit(batch); return { chunkId: "wrong", revision: "1" }; };
  await f.push();
  assert.equal(f.queued.size, 1);
  f.host.commit = commit;
  const [recovered] = await createRecordingSDK(f.host).recover();
  assert.equal(recovered.capture, "interrupted");
  assert.equal(recovered.transcription, "complete");
  assert.deepEqual(f.commits[0], f.commits[1]);
  assert.equal(f.queued.size, 0);
  assert.equal(f.log.filter(v => v === "open").length, 1);
});

test("local-only and revoked sessions never upload, consented fallback records engine", async () => {
  for (const mode of ["local", "revoked", "allowed"]) {
    const f = fixture();
    f.host.local = async () => { if (mode === "revoked") f.revoke(); throw Error("offline"); };
    await f.sdk.start(mode === "local" ? options : fallback);
    await f.push();
    assert.equal(f.log.includes("cloud"), mode === "allowed");
    if (mode === "allowed") assert.equal(f.commits[0].segments[0].engine, "cloud");
    else assert.equal(f.queued.size, 1);
  }
});

test("scope changes and discard during inference suppress delivery", async () => {
  for (const discard of [true, false]) {
    const f = fixture();
    const session = await f.sdk.start(options);
    f.host.local = async () => { if (discard) await session.discard(); else f.switch(); return [{ text: "private" }]; };
    await f.push();
    assert.equal(f.commits.length, 0);
    assert.ok(!f.log.includes("confirm"));
  }
});

test("voice-only capture keeps audio and invalid policies fail before opening", async () => {
  const f = fixture();
  await assert.rejects(f.sdk.start({ ...options, transcription: {mode: "local-first"} }));
  await assert.rejects(f.sdk.start({ ...options, sources: [] }));
  assert.deepEqual(f.log, []);
  const session = await f.sdk.start({ ...options, transcription: { mode: "off" } });
  await f.push();
  assert.equal((await session.stop()).retention, "keep-on-device");
  assert.equal(f.queued.size, 1);
  assert.deepEqual(f.log, ["open", "stop"]);
});

test("a saved receipt cannot clear a later recording after a scope switch", async () => {
  const f = fixture();
  await f.sdk.start(options);
  f.host.commit = async batch => { f.switch(); return { chunkId: batch.chunkId, revision: "1" }; };
  await f.push();
  assert.equal(f.queued.size, 1);
  assert.deepEqual(await f.sdk.recover(), []);
});

test("recovery filters foreign workspaces and checks consent again after persisting fallback", async () => {
  const f = fixture();
  await f.sdk.start(fallback);
  f.host.local = async () => { throw Error("offline"); };
  f.host.beforeUpload = async () => f.revoke();
  await f.push();
  const pending = await f.host.pending();
  f.host.pending = async () => pending.map(item => ({...item, recording: {...item.recording, workspaceId: "other"}}));
  assert.deepEqual(await createRecordingSDK(f.host).recover(), []);
  assert.deepEqual(f.log, ["open"]);
  assert.equal(f.queued.size, 1);
});

test("recovery skips work still in flight after stop", async () => {
  const f = fixture();
  const session = await f.sdk.start(options);
  let finish, calls = 0;
  f.host.local = async () => ++calls === 1 ? new Promise(resolve => { finish = resolve; }) : [];
  const job = f.push();
  await session.stop();
  await f.sdk.recover();
  finish([]);
  await job;
  assert.equal(calls, 1);
});

test("local fallback can never be enabled by a later consent change on a local-only chunk", async () => {
  const f = fixture();
  await f.sdk.start(fallback);
  const pending = await f.host.pending();
  f.host.pending = async () => [{ recording: pending[0].recording, chunks: [{
    sequence: 0, source: "microphone", startMs: 0, endMs: 100, localHandle: "file", mimeType: "audio/wav",
    policy: {mode: "local-only"},
  }] }];
  f.host.local = async () => { throw Error("unavailable"); };
  await createRecordingSDK(f.host).recover();
  assert.ok(!f.log.includes("cloud"));
});

test("a missing tail blocks only the incomplete recording after successful chunks", async () => {
  const f = fixture();
  await f.sdk.start(options);
  const pending = f.host.pending;
  f.host.pending = async () => {
    const [row] = await pending();
    return [{ ...row, incomplete: true }, { ...row, recording: { ...row.recording, id: "another" } }];
  };
  const recovered = await createRecordingSDK(f.host).recover();
  assert.deepEqual(recovered.map(r => r.transcription), ["blocked", "complete"]);
});

test("a zero duration legacy tail cannot block the following recording", async () => {
  const f = fixture();
  await f.sdk.start(options);
  const [row] = await f.host.pending();
  f.host.pending = async () => [
    { ...row, chunks: [{ source: "microphone", sequence: 1, startMs: 1, endMs: 1, localHandle: "file", mimeType: "audio/wav" }] },
    { ...row, recording: { ...row.recording, id: "another" } },
  ];
  const results = await createRecordingSDK(f.host).recover();
  assert.deepEqual(results.map(item => item.transcription), ["blocked", "complete"]);
});
