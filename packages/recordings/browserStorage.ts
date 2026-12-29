import { createRecordingSDK } from "./index.js";
import { createBrowserHost, type BrowserJournal } from "./browserHost";
import { createBrowserSpool } from "./browserSpool";
import { deviceStorage, scopeKey, validTrack, type Documents, type RecordingScope } from "./storage";

export function indexedDocuments(name: string): Documents {
  let db: Promise<IDBDatabase> | undefined;
  async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
    db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("entries");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    }).catch(error => { db = undefined; throw error; });
    const database = await db;
    return new Promise<T>((resolve, reject) => {
      const tx = mode === "readwrite"
        ? database.transaction("entries", mode, { durability: "strict" })
        : database.transaction("entries", mode);
      const request = work(tx.objectStore("entries"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? Error("Recording storage failed"));
    });
  }
  return {
    keys: async () => (await run("readonly", store => store.getAllKeys())).map(String),
    get: key => run("readonly", store => store.get(key)),
    async put(key, value) {
      if (!key.startsWith("text-")) {
        await run("readwrite", store => store.put(value, key));
        return;
      }
      // A second decoder may hear silence on replay. The first receipt wins.
      try { await run("readwrite", store => store.add(value, key)); }
      catch (error) {
        if ((error as Error)?.name !== "ConstraintError" ||
            typeof await run("readonly", store => store.get(key)) !== "string") throw error;
      }
    },
    remove: key => run("readwrite", store => store.delete(key)),
  };
}

export function createBrowserStorage(scope: RecordingScope) {
  const name = "context.recordings.v1." + scopeKey(scope);
  const spool = scope.attachment?.spool ?? createBrowserSpool({
    currentAccount: () => scope.isCurrent() ? scope.ownerId : null,
    currentTypingEpoch: () => scope.isCurrent() ? 0 : -1, homeOf: id => id,
    isMeetingId: validTrack, OtherAccountError: Error, database: name + ".audio",
  });
  const docs = indexedDocuments(name);
  const storage = deviceStorage(scope, spool, docs);
  // A second tab must never promote a live checkpoint to a final slice.
  // The browser releases the recording lock automatically on renderer death.
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  const prefix = name + ".live.";
  const releases = new Map<string, () => void>();
  function release(id: string) {
    releases.get(id)?.();
    releases.delete(id);
    storage.interrupted(id);
  }
  const journal: BrowserJournal = {
    ...storage,
    async begin(recording) {
      if (locks) await new Promise<void>((resolve, reject) => {
        void locks.request(prefix + recording.id, () => new Promise<void>(unlock => {
          releases.set(recording.id, unlock);
          resolve();
        })).catch(reject);
      });
      try { await storage.begin(recording); }
      catch (error) { release(recording.id); throw error; }
    },
    interrupted: release,
    async finish(recording) {
      try { await storage.finish(recording); } finally { release(recording.id); }
    },
    async discard(recording) {
      try { await storage.discard(recording); } finally { release(recording.id); }
    },
    async pending() {
      if (scope.attachment) return [];
      // The recorder holds its lock before publishing its unique journal ID.
      // Snapshot candidates first. New recordings cannot enter this scan.
      const keys = new Set(await docs.keys());
      const held = (await locks?.query())?.held ?? [];
      const active = new Set(held.flatMap(lock =>
        lock.name?.startsWith(prefix) ? [lock.name.slice(prefix.length)] : []));
      return storage.pending(active, keys, id => !!locks || keys.has("stop-" + id));
    },
    async checkpoint(recording, position, part, bytes) {
      if (!spool.checkpoint) return;
      const ok = await spool.checkpoint({ meetingId: storage.track(recording.id, position.source),
        index: position.sequence, offsetMs: position.startMs, durationMs: 100, account: scope.ownerId }, part, bytes, scope.attachment?.epoch ?? 0);
      if (!ok) throw Error("Audio checkpoint failed");
    },
    async save(recording, slice, blob) {
      const meetingId = storage.track(recording.id, slice.source);
      const row = spool.keep({ meetingId, index: slice.sequence, offsetMs: slice.startMs,
        durationMs: slice.endMs - slice.startMs, account: scope.ownerId, browserFirst: true,
        localOnly: recording.policy.mode !== "local-first" },
        { kind: "bytes", bytes: new Uint8Array(await blob.arrayBuffer()), mimeType: slice.mimeType }, scope.attachment?.epoch ?? 0);
      if (!row) throw Error("Audio storage failed");
      const localHandle = meetingId + "-" + slice.sequence;
      storage.claim(row);
      if (spool.written && !await spool.written(row)) {
        storage.settled({ localHandle });
        throw Error("Audio storage failed");
      }
      return localHandle;
    },
    async read(chunk) {
      const binary = atob(await storage.readBase64(chunk));
      return new Blob([Uint8Array.from(binary, c => c.charCodeAt(0))], { type: chunk.mimeType });
    },
  };
  return { ...storage, ...journal };
}

export function connectBrowserDriver(scope: RecordingScope) {
  const store = createBrowserStorage(scope);
  return { ...createRecordingSDK(createBrowserHost(store, scope)), transcript: store.transcript, readBase64: store.readBase64 };
}
