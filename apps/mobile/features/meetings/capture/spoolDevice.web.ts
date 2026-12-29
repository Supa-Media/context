import { currentAccount, homeOf, OtherAccountError } from "../../offline/account";
import { currentTypingEpoch } from "../../offline/epoch";
import { isMeetingId } from "../protocol";
import { chunkIdFor } from "./segments";
import { byMeetingThenIndex, spoolChanged, type AudioSpool, type SpooledChunk } from "./spoolShared";
import { encodeBase64 } from "./wav";

/** The index lives in the key, so launch never has to load a whole recording. */
function keyFor(chunk: Omit<SpooledChunk, "key" | "chunkId">): string {
  const { account, meetingId, index, offsetMs, durationMs, mimeType } = chunk;
  return JSON.stringify({
    account, meetingId, index, offsetMs, durationMs, mimeType,
    ...(chunk.browserFirst ? { browserFirst: true } : {}),
    ...(chunk.localOnly ? { localOnly: true } : {}),
  });
}

function parse(key: IDBValidKey): SpooledChunk | null {
  if (typeof key !== "string") return null;
  try {
    const row = JSON.parse(key);
    if (!isMeetingId(row.meetingId) || typeof row.account !== "string" ||
      ![row.index, row.offsetMs, row.durationMs].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      typeof row.mimeType !== "string" || keyFor(row) !== key) return null;
    return { ...row, key, chunkId: chunkIdFor(row.meetingId, row.index) };
  } catch {
    return null;
  }
}

function browserStorage(): IDBFactory | null {
  try { return globalThis.indexedDB ?? null; } catch { return null; }
}

/**
 * Only untranscribed chunks. Start the write on rotation and keep the bytes in
 * memory until commit. A blocked database or quota failure leaves a usable
 * in-tab queue, and written() lets the recorder warn against closing that tab.
 */
export function createDeviceSpool(factory: IDBFactory | null = browserStorage()): AudioSpool {
  const held = new Map<string, SpooledChunk>();
  const memory = new Map<string, Uint8Array>();
  const writes = new Map<string, Promise<boolean>>();
  let connection: Promise<IDBDatabase> | undefined;
  function open(): Promise<IDBDatabase> {
    if (!factory) return Promise.reject(new Error("Site storage unavailable"));
    if (connection) return connection;
    let blocked = false;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open("context.lc.meetings.pending", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("chunks");
      request.onblocked = () => {
        blocked = true;
        reject(new Error("Close other tabs to finish opening meeting storage"));
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (blocked) { db.close(); return; }
        db.onversionchange = () => { db.close(); connection = undefined; };
        db.onclose = () => { connection = undefined; };
        resolve(db);
      };
    });
    connection = opening;
    void opening.catch(() => { if (connection === opening) connection = undefined; });
    return opening;
  }

  async function run<T>(mode: IDBTransactionMode, issue: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction("chunks", mode);
      transaction.onabort = () => reject(transaction.error);
      const request = issue(transaction.objectStore("chunks"));
      transaction.oncomplete = () => resolve(request.result);
    });
  }

  function remove(key: string) {
    held.delete(key);
    memory.delete(key);
    writes.delete(key);
    spoolChanged();
  }

  // Walk the database itself even when consent is withdrawn before restore.
  async function clear(account: string, meetingId?: string, into?: string, cloudOnly = false): Promise<void> {
    const matches = (row: SpooledChunk) =>
      (!cloudOnly || !row.localOnly) && row.account === account && (meetingId === undefined || row.meetingId === meetingId);
    for (const row of held.values()) {
      if (!matches(row)) continue;
      if (into !== undefined) {
        const key = keyFor({ ...row, account: into });
        held.set(key, { ...row, account: into, key });
        const bytes = memory.get(row.key);
        if (bytes) memory.set(key, bytes);
      }
      remove(row.key);
    }
    if (!factory) return;
    await run("readwrite", (store) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result) {
          const row = parse(key);
          if (!row || !matches(row)) continue;
          if (into !== undefined) {
            const read = store.get(key);
            read.onsuccess = () => store.put(read.result, keyFor({ ...row, account: into }));
          }
          store.delete(key);
        }
      };
      return keys;
    });
  }

  return {
    async restore(elsewhere) {
      const account = currentAccount();
      if (!account || !factory) return;
      const epoch = currentTypingEpoch();
      const keys = await run("readonly", (store) => store.getAllKeys());
      if (account !== currentAccount() || epoch !== currentTypingEpoch()) return;
      for (const key of keys) {
        const row = parse(key);
        if (row?.account === account && !elsewhere?.has(row.meetingId)) held.set(row.key, row);
      }
    },
    keep(placement, source, epoch) {
      const account = homeOf(placement.account === undefined ? currentAccount() : placement.account);
      if (!account || account !== currentAccount() || epoch !== currentTypingEpoch() ||
        source.kind !== "bytes" || !isMeetingId(placement.meetingId)) return null;
      const row = { ...placement, account, mimeType: source.mimeType };
      const key = keyFor(row);
      const chunk = { ...row, key, chunkId: chunkIdFor(row.meetingId, row.index) };
      held.set(key, chunk);
      memory.set(key, source.bytes);
      const write = run("readwrite", (store) => store.put(source.bytes, key)).then(() => {
        memory.delete(key);
        return true;
      }, () => false);
      writes.set(key, write);
      spoolChanged();
      return chunk;
    },
    written: (chunk) => writes.get(chunk.key) ?? Promise.resolve(!memory.has(chunk.key)),
    list: () => [...held.values()].filter((row) => row.account === currentAccount()).sort(byMeetingThenIndex),
    async read(chunk) {
      if (held.get(chunk.key)?.account !== currentAccount()) throw new OtherAccountError();
      const bytes = memory.get(chunk.key) ?? await run("readonly", (store) => store.get(chunk.key));
      if (!bytes?.length || held.get(chunk.key)?.account !== currentAccount()) throw new OtherAccountError();
      return encodeBase64(bytes);
    },
    async confirm(chunk) {
      if (held.get(chunk.key)?.account !== currentAccount()) return;
      if (await writes.get(chunk.key) !== false) await run("readwrite", (store) => store.delete(chunk.key));
      remove(chunk.key);
    },
    async forgetMeeting(meetingId) {
      const account = currentAccount();
      if (account) await clear(account, meetingId);
    },
    moveAccount: (from, into) => clear(from, undefined, into),
    async forgetAll(account, cloudOnly = false) {
      if (account !== null) await clear(account, undefined, undefined, cloudOnly);
      return { left: 0 };
    },
  };
}

export const deviceSpool = typeof window === "undefined" ? null : createDeviceSpool();
