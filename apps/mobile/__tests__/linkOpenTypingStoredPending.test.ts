/**
 * @jest-environment jsdom
 */

/**
 * SUPA-392: early typing over a stored shared snapshot that also holds unconfirmed pending updates must send them
 * once and keep newer server words. The gateway is the real `@context/collaboration` merge.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import * as Y from "yjs";
import { commitUpdate, readDocument, replaceText } from "@context/collaboration";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import { scopedKeyFor } from "../features/offline/keys";
import { fromBase64 } from "../features/console/presence/sharedDoc";
import type { Persisted } from "../features/console/collaboration/record";
import { DurableCollaborationController, type CollaborationResponse } from "../features/console/collaboration/durable";

const PATH = "notes/a.md";
const KEY = scopedKeyFor("collaboration", "private", "workspace", PATH);
const INITIAL = "# Topic\n\nbase";

function snapshotText(snapshot: string): string {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, fromBase64(snapshot));
    return doc.getText("note").toString();
  } finally {
    doc.destroy();
  }
}

type Body = { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string; unseen?: boolean } };

class Bucket {
  capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  objects = new Map<string, { etag: string; text: string }>();
  sequence = 0;
  async get(key: string) {
    const object = this.objects.get(key);
    return object === undefined ? null : { etag: object.etag, text: async () => object.text };
  }
  async put(key: string, value: string | Uint8Array | ArrayBuffer, options: { onlyIf?: { etagMatches?: string; absent?: boolean } } = {}) {
    const current = this.objects.get(key);
    if (options.onlyIf?.etagMatches !== undefined && current?.etag !== options.onlyIf.etagMatches) return null;
    if (options.onlyIf?.absent && current) return null;
    const etag = `e${(this.sequence += 1)}`;
    this.objects.set(key, { etag, text: typeof value === "string" ? value : new TextDecoder().decode(value) });
    return { etag };
  }
  async delete(key: string) { this.objects.delete(key); }
  async list({ prefix = "" } = {}) {
    return { objects: [...this.objects].filter(([key]) => key.startsWith(prefix)).map(([key, { etag }]) => ({ key, etag })), truncated: false };
  }
}

const running: DurableCollaborationController[] = [];
afterEach(() => { for (const one of running.splice(0)) one.stop(); });
beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
});

async function until(condition: () => boolean, ms = 2000) {
  const started = Date.now();
  while (!condition() && Date.now() - started < ms) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  expect(condition()).toBe(true);
}

/** A device store whose read waits for the test, like an async device bridge. */
function delayedReadStore(inner: KeyValueStore) {
  let markAsked: (() => void) | null = null;
  let releaseGate: (() => void) | null = null;
  const asked = new Promise<void>((resolve) => { markAsked = resolve; });
  const gate = new Promise<void>((resolve) => { releaseGate = resolve; });
  const store: KeyValueStore = {
    ...inner,
    get: async (key) => {
      markAsked?.();
      await gate;
      return inner.get(key);
    },
  };
  return { store, asked, release: () => releaseGate?.() };
}

/** A device record of a shared note with local edits saved as a snapshot plus unconfirmed pending updates. */
async function storedWithPending(bucket: Bucket, store: KeyValueStore): Promise<Persisted> {
  const etag = (await readDocument(bucket, PATH)).etag;
  let online = true;
  const first = new DurableCollaborationController({
    workspaceId: "workspace", path: PATH, scope: "private", initialText: INITIAL,
    base: () => ({ text: INITIAL, etag }),
    draftWaitMs: 0, dropEarlyDraftOnRevoked: true,
    transport: {
      mint: async () => "grant",
      request: async (_token, body) => {
        const call = body as Body;
        const answer = call.replacement !== undefined
          ? await replaceText(bucket, PATH, call.replacement)
          : call.update !== undefined
            ? await commitUpdate(bucket, PATH, { documentId: call.documentId!, update: call.update })
            : await readDocument(bucket, PATH);
        return answer as CollaborationResponse;
      },
    },
    store, online: () => online, onText: () => {}, onState: () => {},
  });
  running.push(first);
  await first.start();
  expect(first.state.ready).toBe(true);
  online = false;
  first.changeForHook(`${INITIAL} offline`);
  await until(() => first.state.pending === 1);
  await first.settled();
  first.stop();
  const stored = JSON.parse((await store.get(KEY))!) as Persisted;
  expect(stored.pending).toHaveLength(1);
  expect(stored.recovery).toBeUndefined();
  expect(snapshotText(stored.snapshot)).toBe(`${INITIAL} offline`);
  return stored;
}

async function reopenWithEarlyTyping(bucket: Bucket, store: KeyValueStore, stored: Persisted, seedEtag: string | null) {
  const baseText = snapshotText(stored.snapshot);
  const delayed = delayedReadStore(store);
  const reopened = new DurableCollaborationController({
    workspaceId: "workspace", path: PATH, scope: "private", initialText: baseText,
    base: () => ({ text: baseText, etag: seedEtag }),
    draftWaitMs: 0, dropEarlyDraftOnRevoked: true,
    transport: {
      mint: async () => "grant",
      request: async (_token, body) => {
        const call = body as Body;
        const answer = call.replacement !== undefined
          ? await replaceText(bucket, PATH, call.replacement)
          : call.update !== undefined
            ? await commitUpdate(bucket, PATH, { documentId: call.documentId!, update: call.update })
            : await readDocument(bucket, PATH);
        return answer as CollaborationResponse;
      },
    },
    store: delayed.store, online: () => true, onText: () => {}, onState: () => {},
  });
  running.push(reopened);
  const started = reopened.start();
  await delayed.asked;
  reopened.changeForHook(`${baseText} early`);
  delayed.release();
  await started;
  await until(() => reopened.state.ready && reopened.state.status === "saved" && reopened.state.recovery === undefined && reopened.state.pending === 0);
  return reopened;
}

describe("SUPA-392: early typing over a stored snapshot with pending updates", () => {
  test("server unchanged: the pending words are sent once, not duplicated", async () => {
    const bucket = new Bucket();
    await bucket.put(PATH, INITIAL);
    const store = memoryStore();
    const stored = await storedWithPending(bucket, store);

    // The seed etag differs from the stored record: the accepted replacement must anchor on the gateway read answer.
    const reopened = await reopenWithEarlyTyping(bucket, store, stored, "c2.doc-1.r9");
    const final = (await readDocument(bucket, PATH)).text;
    expect(final).toBe(`${INITIAL} offline early`);
    expect(final.split("offline")).toHaveLength(2);
    expect(final.split("early")).toHaveLength(2);
    const record = JSON.parse((await store.get(KEY))!) as Persisted;
    expect(record.pending).toEqual([]);
    expect(record.recovery).toBeUndefined();
    expect(reopened.state.text).toBe(final);
  });

  test("server moved on: the note's newer server words are kept, and pending words appear once", async () => {
    const bucket = new Bucket();
    await bucket.put(PATH, INITIAL);
    const store = memoryStore();
    const stored = await storedWithPending(bucket, store);
    const moved = await replaceText(bucket, PATH, { expectedEtag: stored.etag!, text: `${INITIAL} server words` });

    // What the app used to seed: the kept snapshot text paired with the note's newer version.
    await reopenWithEarlyTyping(bucket, store, stored, moved.etag);
    const final = (await readDocument(bucket, PATH)).text;
    expect(final).toContain("server words");
    expect(final.split("offline")).toHaveLength(2);
    expect(final.split("early")).toHaveLength(2);
    const record = JSON.parse((await store.get(KEY))!) as Persisted;
    expect(record.pending).toEqual([]);
    expect(record.recovery).toBeUndefined();
  });

  test("pending update already applied on the server (lost ack): pending words appear once", async () => {
    const bucket = new Bucket();
    await bucket.put(PATH, INITIAL);
    const store = memoryStore();
    const stored = await storedWithPending(bucket, store);
    await commitUpdate(bucket, PATH, { documentId: stored.documentId!, update: stored.pending[0]!.update });
    expect((await readDocument(bucket, PATH)).text).toBe(`${INITIAL} offline`);
    const current = await readDocument(bucket, PATH);

    await reopenWithEarlyTyping(bucket, store, stored, current.etag);
    const final = (await readDocument(bucket, PATH)).text;
    expect(final).toBe(`${INITIAL} offline early`);
    expect(final.split("offline")).toHaveLength(2);
    expect(final.split("early")).toHaveLength(2);
    const record = JSON.parse((await store.get(KEY))!) as Persisted;
    expect(record.pending).toEqual([]);
    expect(record.recovery).toBeUndefined();
  });

  test("pending update applied and the note moved on: server words kept and pending word once", async () => {
    const bucket = new Bucket();
    await bucket.put(PATH, INITIAL);
    const store = memoryStore();
    const stored = await storedWithPending(bucket, store);
    await commitUpdate(bucket, PATH, { documentId: stored.documentId!, update: stored.pending[0]!.update });
    const current = await readDocument(bucket, PATH);
    await replaceText(bucket, PATH, { expectedEtag: current.etag, text: `${INITIAL} offline server words` });

    await reopenWithEarlyTyping(bucket, store, stored, stored.etag);
    const final = (await readDocument(bucket, PATH)).text;
    expect(final).toContain("server words");
    expect(final.split("offline")).toHaveLength(2);
    expect(final.split("early")).toHaveLength(2);
    const record = JSON.parse((await store.get(KEY))!) as Persisted;
    expect(record.pending).toEqual([]);
    expect(record.recovery).toBeUndefined();
  });
});
