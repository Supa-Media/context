import { expect, jest, test } from "@jest/globals";
import { IDBFactory, IDBObjectStore } from "fake-indexeddb";
import { currentTypingEpoch } from "../features/offline/epoch";
import { currentAccount, setCurrentAccount, homeOf, OtherAccountError } from "../features/offline/account";
import { createBrowserSpool } from "@context/recordings/browserSpool";
import { isMeetingId } from "../features/meetings/protocol";

function createDeviceSpool(factory: IDBFactory | null) {
  return createBrowserSpool({
    currentAccount, currentTypingEpoch, homeOf, isMeetingId, OtherAccountError,
    database: "context.lc.meetings.pending",
  }, factory);
}

const meetingId = `mtg_${"a".repeat(20)}`;
const place = { meetingId, index: 4, offsetMs: 80000, durationMs: 20000 };
const source = { kind: "bytes" as const, bytes: Uint8Array.of(1, 2, 3), mimeType: "audio/webm" };

test("reload finds the pending recording, then confirmation removes its audio", async () => {
  const database = new IDBFactory();
  const first = createDeviceSpool(database);
  const kept = first.keep(place, source, currentTypingEpoch())!;
  expect(await first.written!(kept)).toBe(true);
  const restored = createDeviceSpool(database);
  await restored.restore!(new Set([meetingId]));
  expect(restored.list()).toEqual([]);
  await restored.restore!();
  expect(restored.list()).toEqual([kept]);
  expect(await restored.read(kept)).toBe("AQID");
  await restored.confirm(kept);
  const last = createDeviceSpool(database);
  await last.restore!();
  expect(last.list()).toEqual([]);
});

test("clearing one account before loading leaves another's pending audio alone", async () => {
  const database = new IDBFactory();
  const first = createDeviceSpool(database);
  const account = currentAccount()!;
  expect(first.keep(place, source, currentTypingEpoch() - 1)).toBeNull();
  const kept = first.keep(place, source, currentTypingEpoch())!;
  try {
    setCurrentAccount("other");
    const other = first.keep(place, source, currentTypingEpoch())!;
    await first.written!(other);
    await expect(first.read(kept)).rejects.toThrow();
    const fresh = createDeviceSpool(database);
    expect(await fresh.forgetAll("other")).toEqual({ left: 0 });
    await fresh.restore!();
    expect(fresh.list()).toEqual([]);
  } finally {
    setCurrentAccount(account);
  }
  const back = createDeviceSpool(database);
  await back.restore!();
  expect(back.list()).toEqual([kept]);
  await back.forgetMeeting(meetingId);
  await back.restore!();
  expect(back.list()).toEqual([]);
});

test("blocked site storage keeps audio available in the current tab only", async () => {
  const spool = createDeviceSpool(null);
  const chunk = spool.keep(place, source, currentTypingEpoch())!;
  expect(await spool.written!(chunk)).toBe(false);
  expect(await spool.read(chunk)).toBe("AQID");
  await spool.confirm(chunk);
  expect(spool.list()).toEqual([]);
});

test("browser replay keeps device-only processing across a reload", async () => {
  const db = new IDBFactory();
  const first = createDeviceSpool(db);
  const kept = first.keep({ ...place, browserFirst: true, localOnly: true }, source, currentTypingEpoch())!;
  await first.written!(kept);
  const restored = createDeviceSpool(db);
  await restored.restore!();
  expect(restored.list()).toMatchObject([{ localOnly: true, browserFirst: true }]);
});

test("cloud refusal before restore keeps local-only audio, sign-out still erases it", async () => {
  const db = new IDBFactory();
  const first = createDeviceSpool(db);
  for (const index of [0, 1]) {
    const row = first.keep({ ...place, index, browserFirst: true, localOnly: index === 0 }, source, currentTypingEpoch())!;
    await first.written!(row);
  }
  const restarted = createDeviceSpool(db);
  await restarted.forgetAll(currentAccount(), true);
  await restarted.restore!();
  expect(restarted.list()).toMatchObject([{ index: 0, localOnly: true }]);
  await restarted.forgetAll(currentAccount());
  await restarted.restore!();
  expect(restarted.list()).toEqual([]);
});

test("a crash before rotation recovers one ordered, playable WAV and no duplicate after confirmation", async () => {
  const db = new IDBFactory();
  const writing = createDeviceSpool(db);
  const tail = { ...place, account: currentAccount(), durationMs: 100 };
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) {
    expect(await writing.checkpoint!(tail, index, new Uint8Array(3200).fill(index), currentTypingEpoch())).toBe(true);
  }
  expect(writing.list()).toEqual([]);
  const recovered = createDeviceSpool(db);
  await recovered.restore!(new Set([meetingId]));
  expect(recovered.list()).toEqual([]);
  await recovered.restore!();
  expect(recovered.list()).toMatchObject([{ index: 4, offsetMs: 80000, durationMs: 1200,
    browserFirst: true, localOnly: true, mimeType: "audio/wav" }]);
  const chunk = recovered.list()[0]!;
  const wav = Buffer.from(await recovered.read(chunk), "base64");
  expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
  expect(wav.readUInt32LE(24)).toBe(16000);
  expect(wav.readUInt32LE(40)).toBe(38400);
  expect(wav[44 + 3200 * 10]).toBe(10);
  await recovered.confirm(chunk);
  const next = createDeviceSpool(db);
  await next.restore!();
  expect(next.list()).toEqual([]);
});

test("sealing one slice replaces its pending frames without deleting the next slice", async () => {
  const db = new IDBFactory();
  const spool = createDeviceSpool(db);
  const tail = { ...place, account: currentAccount(), localOnly: true, browserFirst: true };
  const frame = new Uint8Array(3200);
  const epoch = currentTypingEpoch();
  const writing = spool.checkpoint!(tail, 0, frame, epoch);
  const full = spool.keep(tail, source, epoch)!;
  const next = spool.checkpoint!({ ...tail, index: 5, offsetMs: 100000 }, 0, frame, epoch);
  expect(await Promise.all([writing, spool.written!(full), next])).toEqual([true, true, true]);
  const restored = createDeviceSpool(db);
  await restored.restore!();
  expect(restored.list()).toMatchObject([{ index: 4, mimeType: "audio/webm" }, { index: 5, durationMs: 100 }]);
  await restored.forgetAll(currentAccount());
  const last = createDeviceSpool(db);
  await last.restore!();
  expect(last.list()).toEqual([]);
});

test("a late frame cannot write into another account or a new session", async () => {
  const db = new IDBFactory();
  const spool = createDeviceSpool(db);
  const frame = new Uint8Array(3200);
  expect(await spool.checkpoint!({ ...place, account: "someone-else" }, 0, frame, currentTypingEpoch())).toBe(false);
  expect(await spool.checkpoint!({ ...place, account: currentAccount() }, 0, frame, currentTypingEpoch() - 1)).toBe(false);
  await spool.restore!();
  expect(spool.list()).toEqual([]);
});

test("an aborted discard leaves the original audio available for another try", async () => {
  const spool = createDeviceSpool(new IDBFactory());
  const row = spool.keep(place, source, currentTypingEpoch())!;
  expect(await spool.written!(row)).toBe(true);
  const remove = IDBObjectStore.prototype.delete;
  const failure = jest.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(function (this: IDBObjectStore, key) {
    const request = remove.call(this, key);
    this.transaction.abort();
    return request;
  });
  try { await expect(spool.forgetMeeting(meetingId)).rejects.toBeDefined(); }
  finally { failure.mockRestore(); }
  expect(spool.list()).toEqual([row]);
  expect(await spool.read(row)).toBe("AQID");
  await spool.forgetMeeting(meetingId);
  expect(spool.list()).toEqual([]);
});
