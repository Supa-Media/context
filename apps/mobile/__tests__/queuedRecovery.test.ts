import { expect, test } from "@jest/globals";
import { putOutbox } from "../features/offline/cache";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import type { Outbox } from "../features/offline/outbox";
import type { Recovery } from "../features/console/collaboration/offlineDraft";
import { captureQueuedRecovery, queuedRecovery } from "../features/console/collaboration/queuedRecovery";

const PATH = "1-projects/note.md";
const BASE = "# Note\n\nbase\n";
const ETAG = "c2.doc-1.r1";

const outbox = (text: string, baseEtag: string | null = ETAG, state: "pending" | "conflicted" = "pending"): Outbox => ({
  version: 1,
  workspaceId: "w1",
  ops: [],
  writes: [{ path: PATH, text, baseEtag, queuedAt: 1, updatedAt: 1, state, attempts: 0 }],
});

const recovery = (desired: string, baseEtag: string | null = ETAG): Recovery => ({ baseline: BASE, desired, baseEtag, offline: true });

test("a matching queued copy is adopted", async () => {
  const store = memoryStore();
  await putOutbox(store, outbox(`${BASE}same`));
  expect(await queuedRecovery(store, "w1", PATH, recovery(`${BASE}same`))).toEqual({ text: `${BASE}same`, baseEtag: ETAG });
});

test("a diverged queued copy whose words are all in the recovery draft is adopted", async () => {
  const store = memoryStore();
  await putOutbox(store, outbox(`${BASE}w0 w1 `));
  expect(await queuedRecovery(store, "w1", PATH, recovery(`${BASE}w0 w1 w2`))).toEqual({ text: `${BASE}w0 w1 `, baseEtag: ETAG });
});

test("an independently diverged queued copy is left alone", async () => {
  const store = memoryStore();
  await putOutbox(store, outbox(`${BASE}independent word`));
  expect(await queuedRecovery(store, "w1", PATH, recovery(`${BASE}w0 w1 w2`))).toBeUndefined();
});

test("a queued copy on another base or not pending is left alone", async () => {
  const store = memoryStore();
  await putOutbox(store, outbox(`${BASE}same`, "c2.doc-1.r0"));
  expect(await queuedRecovery(store, "w1", PATH, recovery(`${BASE}same`))).toBeUndefined();
  await putOutbox(store, outbox(`${BASE}same`, ETAG, "conflicted"));
  expect(await queuedRecovery(store, "w1", PATH, recovery(`${BASE}same`))).toBeUndefined();
});

test("the startup lookup retries when typing changes the draft while the queue is read", async () => {
  const backing = memoryStore();
  await putOutbox(backing, outbox(`${BASE}old`));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  const store: KeyValueStore = {
    ...backing,
    get: async (key) => {
      if (first) {
        first = false;
        await gate;
      }
      return backing.get(key);
    },
  };
  let current: Recovery | undefined = recovery(`${BASE}old`);
  const found = captureQueuedRecovery(store, "w1", PATH, () => current);
  current = recovery(`${BASE}old new`);
  release();
  expect(await found).toEqual({
    recovery: current,
    adopt: { text: `${BASE}old`, baseEtag: ETAG },
  });
});

test("the startup lookup drops a stale match if the newer draft no longer carries the queued words", async () => {
  const backing = memoryStore();
  await putOutbox(backing, outbox(`${BASE}old words`));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  const store: KeyValueStore = {
    ...backing,
    get: async (key) => {
      if (first) {
        first = false;
        await gate;
      }
      return backing.get(key);
    },
  };
  let current: Recovery | undefined = recovery(`${BASE}old words`);
  const found = captureQueuedRecovery(store, "w1", PATH, () => current);
  current = recovery(`${BASE}different words`);
  release();
  expect(await found).toBeUndefined();
});
