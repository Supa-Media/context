import { chunkIdFor } from "./chunks.js";
import { byMeetingThenIndex, spoolChanged, type AudioSpool, type SpooledChunk } from "./spoolShared";
import { encodeBase64, wavFile } from "./wav";

/** The index lives in the key, so launch never has to load a whole recording. */
type Entry = SpooledChunk & { part?: number };
function keyFor(chunk: Omit<Entry, "key" | "chunkId">): string {
  const { account, meetingId, index, offsetMs, durationMs, mimeType } = chunk;
  return JSON.stringify({
    account, meetingId, index, offsetMs, durationMs, mimeType,
    ...(chunk.browserFirst ? { browserFirst: true } : {}),
    ...(chunk.localOnly ? { localOnly: true } : {}),
    ...(chunk.part === undefined ? {} : { part: chunk.part }),
  });
}

function parse(isMeetingId: (id: string) => boolean, key: IDBValidKey): Entry | null {
  if (typeof key !== "string") return null;
  try {
    const row = JSON.parse(key);
    if (!isMeetingId(row.meetingId) || typeof row.account !== "string" ||
      ![row.index, row.offsetMs, row.durationMs].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      (row.part !== undefined && (!Number.isSafeInteger(row.part) || row.part < 0 || !row.localOnly || !row.browserFirst)) ||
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
export function createBrowserSpool(
  { currentAccount, currentTypingEpoch, homeOf, isMeetingId, OtherAccountError, database }:
    import("./spoolShared").SpoolScope & { OtherAccountError: new () => Error; database: string },
  factory: IDBFactory | null = browserStorage()): AudioSpool {
  const held = new Map<string, SpooledChunk>();
  const memory = new Map<string, Uint8Array>();
  const writes = new Map<string, Promise<boolean>>();
  // Only unsealed files have parts. A complete MediaRecorder file supersedes
  // every part of the same slice in the very transaction that writes it.
  const pending = new Map<string, string[]>();
  const recovered = new Map<string, string[]>();
  const identity = (account: string, meetingId: string, index: number) =>
    JSON.stringify([account, meetingId, index]);
  let connection: Promise<IDBDatabase> | undefined;
  function open(): Promise<IDBDatabase> {
    if (!factory) return Promise.reject(new Error("Site storage unavailable"));
    if (connection) return connection;
    let blocked = false;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(database, 1);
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
      const transaction = mode === "readwrite"
        ? db.transaction("chunks", mode, { durability: "strict" })
        : db.transaction("chunks", mode);
      transaction.onabort = () => reject(transaction.error);
      const request = issue(transaction.objectStore("chunks"));
      transaction.oncomplete = () => resolve(request.result);
    });
  }

  function remove(key: string) {
    recovered.delete(key);
    held.delete(key);
    memory.delete(key);
    writes.delete(key);
    spoolChanged();
  }

  // Walk the database itself even when consent is withdrawn before restore.
  async function clear(account: string, meetingId?: string, into?: string, cloudOnly = false): Promise<void> {
    const matches = (row: SpooledChunk) =>
      (!cloudOnly || !row.localOnly) && row.account === account && (meetingId === undefined || row.meetingId === meetingId);
    const rows = [...held.values()].filter(matches);
    if (factory) await run("readwrite", (store) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        for (const key of keys.result) {
          const row = parse(isMeetingId, key);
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
    for (const row of rows) {
      if (held.get(row.key) !== row) continue;
      if (into !== undefined) {
        const key = keyFor({ ...parse(isMeetingId, row.key)!, account: into });
        const group = recovered.get(row.key);
        if (group) recovered.set(key, group.map(part => keyFor({ ...parse(isMeetingId, part)!, account: into })));
        held.set(key, { ...row, account: into, key });
        const bytes = memory.get(row.key);
        if (bytes) memory.set(key, bytes);
      }
      remove(row.key);
    }

  }

  return {
    async restore(elsewhere, eligible) {
      const account = currentAccount();
      if (!account || !factory) return;
      const epoch = currentTypingEpoch();
      const keys = await run("readonly", (store) => store.getAllKeys());
      if (account !== currentAccount() || epoch !== currentTypingEpoch()) return;
      const groups = new Map<string, Entry[]>();
      for (const key of keys) {
        const row = parse(isMeetingId, key);
        if (row?.account !== account || elsewhere?.has(row.meetingId)) continue;
        if (eligible && !eligible(row.meetingId, row.part !== undefined)) continue;
        if (row.part === undefined) {
          held.set(row.key, row);
          continue;
        }
        const id = identity(account, row.meetingId, row.index);
        if (pending.has(id)) continue;
        const rows = groups.get(id) ?? [];
        rows.push(row);
        groups.set(id, rows);
      }
      for (const rows of groups.values()) {
        rows.sort((a, b) => a.part! - b.part!);
        const first = rows[0]!;
        const key = first.key;
        recovered.set(key, rows.map(row => row.key));
        held.set(key, { ...first, durationMs: rows.length * 100 });
      }
    },
    async checkpoint(placement, part, pcm, epoch) {
      const account = currentAccount();
      if (!account || account !== placement.account || epoch !== currentTypingEpoch() ||
          pcm.byteLength !== 3200 || !isMeetingId(placement.meetingId)) return false;
      const id = identity(account, placement.meetingId, placement.index);
      const key = keyFor({ ...placement, account, browserFirst: true, localOnly: true,
        part, durationMs: 100, mimeType: "audio/wav" });
      const keys = pending.get(id) ?? [];
      keys.push(key);
      pending.set(id, keys);
      try {
        await run("readwrite", store => store.put(pcm, key));
        return true;
      } catch {
        return false;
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
      const id = identity(account, placement.meetingId, placement.index);
      const parts = pending.get(id);
      const write = run("readwrite", store => {
        const saved = store.put(source.bytes, key);
        for (const part of parts ?? []) store.delete(part);
        return saved;
      }).then(() => {
        pending.delete(id);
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
      const group = recovered.get(chunk.key);
      if (group) {
        const pcm = new Uint8Array(group.length * 3200);
        await run("readonly", store => {
          const reads = group.map((key, i) => {
            const read = store.get(key);
            read.onsuccess = () => {
              if (read.result?.byteLength !== 3200) return store.transaction.abort();
              pcm.set(read.result, i * 3200);
            };
            return read;
          });
          return reads[0]!;
        });
        if (held.get(chunk.key)?.account !== currentAccount()) throw new OtherAccountError();
        return encodeBase64(wavFile(pcm, { sampleRate: 16000, bitDepth: 16, channels: 1, dataOffset: 44 }));
      }
      const bytes = memory.get(chunk.key) ?? await run("readonly", (store) => store.get(chunk.key));
      if (!bytes?.length || held.get(chunk.key)?.account !== currentAccount()) throw new OtherAccountError();
      return encodeBase64(bytes);
    },
    async confirm(chunk) {
      if (held.get(chunk.key)?.account !== currentAccount()) return;
      const id = identity(chunk.account!, chunk.meetingId, chunk.index);
      const durable = await writes.get(chunk.key);
      const parts = recovered.get(chunk.key) ?? pending.get(id);
      if (durable !== false || parts?.length) await run("readwrite", store => {
        for (const key of parts ?? []) store.delete(key);
        return store.delete(chunk.key);
      });
      pending.delete(id);
      remove(chunk.key);
    },
    async forgetMeeting(meetingId) {
      const account = currentAccount();
      if (!account) throw Error("Recording account unavailable");
      await clear(account, meetingId);
    },
    moveAccount: (from, into) => clear(from, undefined, into),
    async forgetAll(account, cloudOnly = false) {
      if (account !== null) await clear(account, undefined, undefined, cloudOnly);
      return { left: 0 };
    },
  };
}
