/** @jest-environment jsdom */
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { setCurrentAccount } from "../features/offline/account";
import { filedKey } from "../features/offline/filed";
import { keyFor, scopedKeyFor } from "../features/offline/keys";
import { emptyOutbox, enqueue } from "../features/offline/outbox";
import { openStoreAs } from "../features/offline/store.web";
import { meetingKey } from "../features/meetings/keys";
import { harness, settle } from "./meetingsController/fixtures";

/** A browser that is full, by the characters it holds, as a real one counts them. */
const LIMIT = 5_000_000;
const real = Storage.prototype.setItem;
let writes: jest.SpiedFunction<typeof real>;
const used = () => Object.keys(localStorage).reduce((sum, key) => sum + key.length + localStorage.getItem(key)!.length, 0);

beforeEach(() => {
  localStorage.clear();
  setCurrentAccount("alice");
  writes = jest.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
    const before = this.getItem(key);
    if (used() - (before === null ? 0 : key.length + before.length) + key.length + value.length > LIMIT) throw new DOMException("full", "QuotaExceededError");
    real.call(this, key, value);
  });
});
afterEach(() => {
  jest.restoreAllMocks();
  localStorage.clear();
  setCurrentAccount(null);
});

const live = (path: string, owner = "alice") => filedKey(owner, scopedKeyFor("collaboration", "private", "ws-1", path));
const record = (more: object = {}) => JSON.stringify({ snapshot: "x".repeat(20_000), pending: [], ...more });

/** What a person with many notes ends up with: each one opened leaves its live-sync record. */
function fill(raw: (n: number) => string = () => record()): void {
  try {
    for (let n = 0; ; n += 1) localStorage.setItem(live(`n${n}.md`), raw(n));
  } catch {
    for (let size = 10_000; size >= 1; size = Math.floor(size / 2)) {
      try {
        for (let n = 0; ; n += 1) localStorage.setItem(`other-${size}-${n}`, "y".repeat(size));
      } catch {
        // The next smaller one.
      }
    }
  }
}

test("a meeting is recorded and written down in a browser full of saved copies", async () => {
  fill();
  const store = openStoreAs("alice");
  expect(store.durable).toBe(true);
  const { controller } = await harness({ store });
  const id = await controller.start({ title: "Call" });
  await settle();
  expect(controller.getSnapshot()).toMatchObject({ durable: true, durabilityReason: null, captureError: null, typedOnly: false });
  expect(await openStoreAs("alice").get(meetingKey("ws-1", id))).toContain("Call");
});

test("a browser that fills up later still takes the next write", async () => {
  const store = openStoreAs("alice");
  fill();
  const key = meetingKey("ws-1", "mtg_1");
  await store.set(key, "m".repeat(100_000));
  expect(await store.get(key)).toHaveLength(100_000);
  // Some copies are left: it frees what is needed and some to spare, not all.
  expect(Object.keys(localStorage).filter((each) => each.includes("collaboration")).length).toBeGreaterThan(50);
});

test("what waits to be sent is never dropped, whoever it belongs to", async () => {
  const kept = {
    [live("typed.md")]: record({ pending: [{ id: "1", update: "AA" }] }),
    [live("recovered.md", "bob")]: record({ recovery: { desired: "words" } }),
    [live("unreadable.md")]: `{${"z".repeat(30_000)}`,
    [filedKey("alice", keyFor("draft", "ws-1", "d.md"))]: "d".repeat(30_000),
    [filedKey("bob", keyFor("outbox", "ws-1"))]: "o".repeat(30_000),
    [filedKey("alice", meetingKey("ws-1", "mtg_old"))]: "m".repeat(30_000),
  };
  for (const [key, raw] of Object.entries(kept)) localStorage.setItem(key, raw);
  fill();
  const store = openStoreAs("alice");
  for (let n = 0; n < 40; n += 1) await store.set(meetingKey("ws-1", `mtg_${n}`), "m".repeat(100_000));
  for (const [key, raw] of Object.entries(kept)) expect(localStorage.getItem(key)).toBe(raw);
});

test("a synced record stays while its note has a queued edit or a draft, which are sent by it", async () => {
  const outbox = enqueue(emptyOutbox("ws-1"), { path: "queued.md", text: "words", baseEtag: "e1", now: 1 });
  localStorage.setItem(filedKey("alice", keyFor("outbox", "ws-1")), JSON.stringify(outbox));
  localStorage.setItem(filedKey("alice", keyFor("draft", "ws-1", "drafted.md")), "{}");
  // The largest, so they would be the first to go.
  for (const path of ["queued.md", "drafted.md"]) localStorage.setItem(live(path), record({ snapshot: "x".repeat(40_000) }));
  fill();
  const store = openStoreAs("alice");
  for (let n = 0; n < 40; n += 1) await store.set(meetingKey("ws-1", `mtg_${n}`), "m".repeat(100_000));
  for (const path of ["queued.md", "drafted.md"]) expect(localStorage.getItem(live(path))).not.toBeNull();
});

test("the first queued edit of a note keeps the note's synced record, though it is what filled the browser", async () => {
  const store = openStoreAs("alice");
  localStorage.setItem(live("queued.md"), record({ snapshot: "x".repeat(40_000) }));
  fill();
  const outbox = enqueue(emptyOutbox("ws-1"), { path: "queued.md", text: "w".repeat(100_000), baseEtag: "e1", now: 1 });
  await store.set(keyFor("outbox", "ws-1"), JSON.stringify(outbox));
  expect(localStorage.getItem(live("queued.md"))).not.toBeNull();
});

test("a write too big for any room drops nothing", async () => {
  const store = openStoreAs("alice");
  fill();
  const before = { ...localStorage };
  await expect(store.set(meetingKey("ws-1", "mtg_1"), "m".repeat(LIMIT))).rejects.toThrow("full");
  expect({ ...localStorage }).toEqual(before);
  // And it stops nobody else's write.
  await store.set(meetingKey("ws-1", "mtg_2"), "m".repeat(100_000));
});

test("in the desktop app nothing it keeps a second copy of goes until the two are compared", async () => {
  const desk = window as unknown as { desktop?: unknown };
  let answer: (rows: unknown[]) => void = () => {};
  const none = async () => null as never;
  const rest = { readIndex: none, writeIndex: none, readBody: none, writeBody: none, readNote: none, removeBody: none, roots: none, forgetWorkspace: none, clearAll: none };
  const offlineStore = { ...rest, unsentRows: () => new Promise((done) => (answer = done)), setUnsent: async () => {}, forgetUnsent: async () => {} };
  desk.desktop = Object.freeze({ ...fakeDesktopBridge().bridge, offlineStore });
  try {
    await jest.isolateModulesAsync(async () => {
      (require("../features/offline/account") as typeof import("../features/offline/account")).setCurrentAccount("alice");
      const web = require("../features/offline/store.web") as typeof import("../features/offline/store.web");
      const store = web.openStoreAs("alice");
      fill();
      const before = Object.keys(localStorage).length;
      await expect(store.set(meetingKey("ws-1", "mtg_1"), "m".repeat(100_000))).rejects.toThrow("full");
      expect(Object.keys(localStorage)).toHaveLength(before);
      answer([]);
      await settle();
      await store.set(meetingKey("ws-1", "mtg_1"), "m".repeat(100_000));
      expect(Object.keys(localStorage).length).toBeLessThan(before);
    });
  } finally {
    delete desk.desktop;
  }
});

test("full of nothing but unsent work, a write still says so", async () => {
  const store = openStoreAs("alice");
  fill(() => record({ pending: [{ id: "1", update: "AA" }] }));
  const before = { ...localStorage };
  // Nothing to drop is remembered for five seconds, which are over before the next test.
  jest.spyOn(Date, "now").mockReturnValue(1);
  await expect(store.set(meetingKey("ws-1", "mtg_1"), "m".repeat(100_000))).rejects.toThrow("full");
  expect({ ...localStorage }).toEqual(before);
});
