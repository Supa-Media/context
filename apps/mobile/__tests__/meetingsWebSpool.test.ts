import { expect, test } from "@jest/globals";
import { IDBFactory } from "fake-indexeddb";
import { currentTypingEpoch } from "../features/offline/epoch";
import { currentAccount, setCurrentAccount } from "../features/offline/account";
import { createDeviceSpool } from "../features/meetings/capture/spoolDevice.web";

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
