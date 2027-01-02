import type { NotesAsk } from "@context/offline-store";
import { currentEpoch } from "./epoch";
import type { CacheScope } from "./keys";
import { memoryStore, type KeyValueStore } from "./memory";

/**
 * Where the mirror keeps every note body, as a port with three implementations.
 *
 * `KeyValueStore` is the wrong shape for this and the wrong size: it is
 * `localStorage` on the web, which caps at about five megabytes for the whole
 * origin, and `AsyncStorage` on native, whose Android database defaults to six.
 * A context of a thousand notes does not fit in either, and a store that fills
 * up throws on the next write — which, in `KeyValueStore`, is the write that
 * queues somebody's typing. So the mirror has storage of its own:
 *
 *  - **native** (`mirrorStore.ts`): files under the app's document directory,
 *    one per note body, through `expo-file-system` — `core` in
 *    `native-deps.json`, so no gate and no `runtimeVersion` bump;
 *  - **web** (`mirrorStore.web.ts`): IndexedDB, through a wrapper small enough
 *    to read in one sitting, because a dependency would be a second React-shaped
 *    risk in `apps/mobile` for four calls;
 *  - **memory** (here): the same key layout over a `Map`, for tests.
 *
 * `null` from `openMirrorStore` means "no mirror on this device" — a browser
 * with IndexedDB blocked — and the console then says so rather than pretending;
 * the bounded read cache in `cache.ts` still serves what was opened.
 *
 * ## The barrier lives in the store
 *
 * `epoch.ts` is how sign-out stays a sign-out while writes are still in
 * flight, and the mirror is the worst case for it: a sync is minutes of
 * `readNotes` round trips, each followed by a write. Checking the epoch in the
 * caller before each write narrows the window without closing it — the check
 * and the write are separate steps. So every **write** here takes the epoch
 * its caller belongs to, and `guardMirror` compares it *inside one serial
 * queue that `clearAll` also runs through*. `forgetLocalCopies` ends the epoch
 * before it enqueues the clear, so every write the queue reaches after that
 * point is from a session that has ended and is dropped; every one it reached
 * before is removed by the clear. There is no gap between the two.
 *
 * Removals take no epoch: removing something after a sign-out is what a
 * sign-out wants.
 */

/** A body slot: the note as the bucket last had it, an ancestor held for a merge, a picture kept here (`devicePictures.ts`), or what the lists read out of the notes (`mirrorLists.ts`). */
export type MirrorSlot = "current" | "base" | "pictures" | "lists";

/** Where the `lists` slot keeps its one record (`mirrorLists.ts`). */
export const KEPT_LISTS_PATH = "notes.json";

const keptListsDropped = new Set<string>();

/** Whether a removed body took the kept lists with it since this was last asked. Asking clears it. */
export function takeKeptListsDropped(scope: CacheScope, workspaceId: string): boolean {
  return keptListsDropped.delete(`${scope}\u001f${workspaceId}`);
}

/** What one version of a note says of itself. */
export interface NoteFact {
  path: string;
  etag: string;
  note: unknown;
}

export interface MirrorRoot {
  scope: CacheScope;
  workspaceId: string;
}

/** A note as a store that keeps one row a file answers it: the index's own entry, and the text at the version it names. */
export interface StoredNote {
  /** One element of the index's `entries`, as `serialiseIndex` wrote it. Checked by `mirror.ts` like any other. */
  entry: unknown;
  text: string;
}

/** The port. Strings in and out; `mirror.ts` owns what they mean. */
export interface MirrorStore {
  readonly kind: "files" | "indexeddb" | "memory";
  /** Unlike the desktop bridge, SQLite only applies deltas to existing lists. */
  readonly wholeFirst?: true;
  tidy?(): Promise<void>;
  /** Never throws: an index that cannot be read is an index we do not have. */
  readIndex(scope: CacheScope, workspaceId: string): Promise<string | null>;
  /** `false` when the session this write belongs to has ended. */
  writeIndex(epoch: number, scope: CacheScope, workspaceId: string, json: string, expectedRevision?: number): Promise<boolean>;
  /**
   * Change some rows of an index without sending the rest. `meta`, when given,
   * is the index without its entries. SQLite refuses a missing list.
   */
  applyIndex?(
    epoch: number,
    scope: CacheScope,
    workspaceId: string,
    put: readonly unknown[],
    remove: readonly string[],
    meta: string | null,
    expectedRevision?: number,
  ): Promise<boolean>;
  /**
   * Moves whenever this index was written or cleared, so a parsed copy knows
   * it is out of date (`mirrorHeld.ts`). Only for a store one page has to
   * itself: another tab's write would not move it.
   */
  revision?(scope: CacheScope, workspaceId: string): number;
  /** Distinguish a workspace being forgotten from a list repair we can retry. */
  clearRevision?(workspaceId: string): number | null;
  readBody(
    scope: CacheScope,
    workspaceId: string,
    slot: MirrorSlot,
    path: string,
  ): Promise<string | null>;
  writeBody(
    epoch: number,
    scope: CacheScope,
    workspaceId: string,
    slot: MirrorSlot,
    path: string,
    text: string,
  ): Promise<boolean>;
  removeBody(scope: CacheScope, workspaceId: string, slot: MirrorSlot, path: string): Promise<void>;
  /**
   * One note from the best copy `scope` may read, without the whole index.
   *
   * Only a store with an index of its own has it (the desktop app's, in
   * Rust). The others leave it out and the note is found by reading the whole
   * list, which for a large workspace is most of the time opening one takes.
   * `null` is "not on this device"; a rejection is "ask the slow way".
   *
   * Deliberately outside `guardMirror`'s queue, so opening a note does not
   * wait behind a sync. The row and its text are one read inside the store.
   */
  readNote?(scope: CacheScope, workspaceId: string, path: string): Promise<StoredNote | null>;
  /**
   * The index with only the notes directly in `folders`, plus `beneath`: the first note of each
   * folder that holds one, with what it inherits. Only the SQLite copy has it, so a screen asks for the folders it
   * shows and never reads a whole workspace (Dev, 2027-01-01). `null` is no such list; a rejection is "ask the slow
   * way". Outside the queue, as `readNote` is.
   */
  readFolders?(scope: CacheScope, workspaceId: string, folders: readonly string[]): Promise<string | null>;
  /** Every note's path and the folders the list names, as JSON: `{ paths, folders: [path, visibility][], listedAt }`, the last null while the list is not whole. */
  readNames?(scope: CacheScope, workspaceId: string): Promise<string | null>;
  /**
   * The notes a screen asks about and what each says of itself, as JSON:
   * `{ listedComplete: 0 | 1 | null, notes: [row, fact | null][] }`. Read through `mirrorNotes.ts`.
   */
  readNotes?(scope: CacheScope, workspaceId: string, ask: NotesAsk): Promise<string | null>;
  /** The notes that carry every word, among the next `limit` past `after`, as JSON. Read through `mirrorSearchAsked.ts`. A rejection is "ask the slow way". */
  searchNotes?(scope: CacheScope, workspaceId: string, words: readonly (readonly [string, string])[], after: string, limit: number): Promise<string | null>;
  /** Keep what was read out of notes. The store drops it with the words it was read from. */
  writeFacts?(epoch: number, scope: CacheScope, workspaceId: string, facts: readonly NoteFact[]): Promise<boolean>;
  /**
   * Every (scope, workspace) holding anything. Rejects when it cannot list —
   * the same stance `KeyValueStore.keys` takes, for the same reason: every
   * caller is a clear or its verification, and "nothing" means *done* to them.
   */
  roots(): Promise<MirrorRoot[]>;
  /** How many bodies still await transfer, or null if the requesting session ended. */
  carry?(epoch: number, limit: number): Promise<number | null>;
  forgetWorkspace(workspaceId: string): Promise<void>;
  clearAll(): Promise<void>;
}

/** What a platform implements. `guardMirror` adds the queue and the barrier. */
export type RawMirrorStore = {
  readonly kind: MirrorStore["kind"];
  /** The list cannot be changed by another page. */
  readonly alone?: true;
  readonly wholeFirst?: true;
  tidy?(): Promise<void>;
  readIndex: MirrorStore["readIndex"];
  writeIndex(scope: CacheScope, workspaceId: string, json: string): Promise<void>;
  /** Only for a store no other page writes. */
  applyIndex?(
    scope: CacheScope,
    workspaceId: string,
    put: readonly unknown[],
    remove: readonly string[],
    meta: string | null,
  ): Promise<boolean>;
  readFolders?: MirrorStore["readFolders"];
  readNames?: MirrorStore["readNames"];
  readNotes?: MirrorStore["readNotes"];
  searchNotes?: MirrorStore["searchNotes"];
  writeFacts?(scope: CacheScope, workspaceId: string, facts: readonly NoteFact[]): Promise<void>;
  readBody: MirrorStore["readBody"];
  writeBody(
    scope: CacheScope,
    workspaceId: string,
    slot: MirrorSlot,
    path: string,
    text: string,
  ): Promise<void>;
  removeBody: MirrorStore["removeBody"];
  readNote?: MirrorStore["readNote"];
  roots: MirrorStore["roots"];
  carry?(
    limit: number,
    changed?: (scope: CacheScope, workspaceId: string) => void,
    blocked?: (workspaceId: string) => boolean,
  ): Promise<number>;
  forgetWorkspace: MirrorStore["forgetWorkspace"];
  clearAll: MirrorStore["clearAll"];
};

/**
 * One queue for every operation, and the epoch compared inside it.
 *
 * One queue rather than one per workspace because `clearAll` has to be ordered
 * against *everything*, and a per-workspace queue would let a write for a
 * workspace the clear has already walked past land behind it. The cost is that
 * a note being opened waits behind a sync's write in progress — one file write
 * or one IndexedDB put, which is milliseconds.
 */
export function guardMirror(raw: RawMirrorStore): MirrorStore {
  interface Job {
    start(): Promise<void>;
    /** Only a body change may be passed, and only by a read of a different body. */
    changes?: readonly string[];
  }
  const waiting: Job[] = [];
  let running = false;
  const drain = async () => {
    while (waiting.length > 0) await waiting.shift()!.start();
    running = false;
  };
  const run = <T>(work: () => Promise<T>, changes?: readonly string[], read?: string): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      let at = waiting.length;
      if (read !== undefined) {
        while (at > 0) {
          const ahead = waiting[at - 1]!.changes;
          if (!ahead || ahead.includes(read)) break;
          at -= 1;
        }
      }
      waiting.splice(at, 0, {
        changes,
        async start() {
          try {
            resolve(await work());
          } catch (error) {
            reject(error);
          }
        },
      });
      if (!running) {
        running = true;
        // Defer even the first epoch check until this turn has ended.
        void Promise.resolve().then(drain);
      }
    });
  // A failed database clear leaves the old rows on disk. Refuse access
  // through this handle until the next opening processes the reset marker.
  let blockedAll = false;
  const blockedIds = new Set<string>();
  const blocked = (id: string) => blockedAll || blockedIds.has(id);
  const gated = (epoch: number, id: string, work: () => Promise<void | boolean>, changes?: readonly string[]): Promise<boolean> =>
    run(async () => {
      if (epoch !== currentEpoch() || blocked(id)) return false;
      return (await work()) !== false;
    }, changes);

  // Forgetting a workspace invalidates its two clearances, not other workspaces.
  let clears = 0;
  const forgotten = new Map<string, number>();
  const clearRevision = (id: string) => clears + (forgotten.get(id) ?? 0);
  const writes = new Map<string, number>();
  const revision = (scope: CacheScope, workspaceId: string) =>
    clearRevision(workspaceId) + (writes.get(`${scope}${SEP}${workspaceId}`) ?? 0);
  const wrote = (scope: CacheScope, workspaceId: string) => {
    const key = `${scope}${SEP}${workspaceId}`;
    writes.set(key, (writes.get(key) ?? 0) + 1);
  };
  // Counted before and after, so nothing read while it runs is taken for what it left.
  const clearing = (work: () => Promise<void>, id?: string): Promise<void> => {
    const invalidate = () => {
      if (id === undefined) clears += 1;
      else forgotten.set(id, (forgotten.get(id) ?? 0) + 1);
    };
    invalidate();
    return run(async () => {
      try {
        await work();
      } catch (error) {
        if (raw.wholeFirst) {
          if (id === undefined) blockedAll = true;
          else blockedIds.add(id);
        }
        throw error;
      } finally {
        invalidate();
      }
    });
  };
  const { applyIndex } = raw;
  /** One read outside the queue. What a clear was taking away while it ran is not handed out. */
  const direct = async <T>(id: string, read: () => Promise<T | null>): Promise<T | null> => {
    if (blocked(id)) return null;
    const before = clearRevision(id);
    const found = await read();
    return before === clearRevision(id) ? found : null;
  };

  return {
    kind: raw.kind,
    ...(raw.wholeFirst ? { wholeFirst: true as const } : {}),
    ...(raw.tidy ? { tidy: () => run(() => raw.tidy!()) } : {}),
    ...(applyIndex !== undefined || raw.alone
      ? { revision, clearRevision: (id: string) => blocked(id) ? null : clearRevision(id) }
      : {}),
    ...(applyIndex === undefined
      ? {}
      : {
          applyIndex: (epoch, scope, workspaceId, put, remove, meta, expected) =>
            gated(epoch, workspaceId, () => {
              if (expected !== undefined && expected !== revision(scope, workspaceId)) return Promise.resolve(false);
              wrote(scope, workspaceId);
              return applyIndex(scope, workspaceId, put, remove, meta);
            }),
        }),
    ...(raw.carry === undefined ? {} : {
      carry: (epoch: number, limit: number) => run(async () => {
        if (epoch !== currentEpoch() || blockedAll) return null;
        const left = await raw.carry!(limit, wrote, blocked).catch((error) => {
          if (epoch !== currentEpoch()) return null;
          throw error;
        });
        return epoch === currentEpoch() ? left : null;
      }),
    }),
    ...(raw.readNote === undefined ? {} : {
      readNote: (scope: CacheScope, id: string, path: string) => direct(id, () => raw.readNote!(scope, id, path)),
    }),
    ...(raw.readFolders === undefined ? {} : {
      readFolders: (scope: CacheScope, id: string, folders: readonly string[]) => direct(id, () => raw.readFolders!(scope, id, folders)),
    }),
    ...(raw.readNames === undefined ? {} : {
      readNames: (scope: CacheScope, id: string) => direct(id, () => raw.readNames!(scope, id)),
    }),
    ...(raw.searchNotes === undefined ? {} : {
      searchNotes: (scope: CacheScope, id: string, words: readonly (readonly [string, string])[], after: string, limit: number) => direct(id, () => raw.searchNotes!(scope, id, words, after, limit)),
    }),
    ...(raw.readNotes === undefined || raw.writeFacts === undefined ? {} : {
      readNotes: (scope: CacheScope, id: string, ask: NotesAsk) => direct(id, () => raw.readNotes!(scope, id, ask)),
      writeFacts: (epoch: number, scope: CacheScope, id: string, facts: readonly NoteFact[]) =>
        gated(epoch, id, () => raw.writeFacts!(scope, id, facts)),
    }),
    readIndex: (scope, workspaceId) =>
      run(async () => blocked(workspaceId) ? null : raw.readIndex(scope, workspaceId)).catch(() => null),
    writeIndex: (epoch, scope, workspaceId, json, expected) =>
      gated(epoch, workspaceId, () => {
        if (expected !== undefined && expected !== revision(scope, workspaceId)) return Promise.resolve(false);
        wrote(scope, workspaceId);
        return raw.writeIndex(scope, workspaceId, json);
      }),
    readBody: (scope, workspaceId, slot, path) =>
      run(async () => blocked(workspaceId) ? null : raw.readBody(scope, workspaceId, slot, path),
        undefined, bodyKey(scope, workspaceId, slot, path))
        .catch(() => null),
    writeBody: (epoch, scope, workspaceId, slot, path, text) =>
      gated(epoch, workspaceId, () => raw.writeBody(scope, workspaceId, slot, path, text), [bodyKey(scope, workspaceId, slot, path)]),
    /*
      A note whose words go takes what the lists read out of them with it, now
      and here, so no caller that removes a body can forget to. The whole
      record rather than one line of it: a note is removed because it was
      sealed, deleted or sent back online-only, and "its title is still on
      disk until somebody opens Home" is the thing this must not be. The lists
      write it again from what they still hold (`mirrorLists.ts`).
    */
    removeBody: (scope, workspaceId, slot, path) => {
      // Removing a current body also removes the kept list, so it is a multi-body barrier.
      const changes = slot === "current" ? undefined : [bodyKey(scope, workspaceId, slot, path)];
      return run(async () => {
        await raw.removeBody(scope, workspaceId, slot, path);
        if (slot !== "current" && slot !== "lists") return;
        keptListsDropped.add(`${scope}${SEP}${workspaceId}`);
        if (slot === "current") await raw.removeBody(scope, workspaceId, "lists", KEPT_LISTS_PATH);
      }, changes);
    },
    roots: () => run(() => raw.roots()),
    forgetWorkspace: (workspaceId) => clearing(() => raw.forgetWorkspace(workspaceId), workspaceId),
    clearAll: () => clearing(() => raw.clearAll()),
  };
}

/*
  The key layout over a key-value store, used by IndexedDB on the web and by a
  `Map` in tests. `U+001F` separates segments for the reason `keys.ts` gives: a
  bucket path cannot contain it, and a workspace id is a Convex id. A key-value
  store has no directories, so there is nothing for a path to escape — the
  encoding `mirrorPath.ts` does for the filesystem has no counterpart here.
*/
const SEP = "\u001f";

function indexKey(scope: CacheScope, workspaceId: string): string {
  return ["index", scope, workspaceId].join(SEP);
}

function bodyKey(scope: CacheScope, workspaceId: string, slot: MirrorSlot, path: string): string {
  return ["body", scope, workspaceId, slot, path].join(SEP);
}

const SCOPES: ReadonlySet<string> = new Set<CacheScope>(["private", "team"]);

function parse(key: string): { scope: CacheScope; workspaceId: string } | null {
  const parts = key.split(SEP);
  if (parts[0] === "index" && parts.length === 3 && SCOPES.has(parts[1]!)) {
    return { scope: parts[1] as CacheScope, workspaceId: parts[2]! };
  }
  if (parts[0] === "body" && parts.length === 5 && SCOPES.has(parts[1]!)) {
    return { scope: parts[1] as CacheScope, workspaceId: parts[2]! };
  }
  return null;
}

/** The mirror over any `KeyValueStore`. `kind` says which one, for the status line. */
export function kvMirrorStore(kv: KeyValueStore, kind: MirrorStore["kind"]): MirrorStore {
  return guardMirror({
    kind,
    readIndex: async (scope, workspaceId) => kv.get(indexKey(scope, workspaceId)),
    writeIndex: (scope, workspaceId, json) => kv.set(indexKey(scope, workspaceId), json),
    readBody: async (scope, workspaceId, slot, path) =>
      kv.get(bodyKey(scope, workspaceId, slot, path)),
    writeBody: (scope, workspaceId, slot, path, text) =>
      kv.set(bodyKey(scope, workspaceId, slot, path), text),
    removeBody: (scope, workspaceId, slot, path) =>
      kv.remove(bodyKey(scope, workspaceId, slot, path)),
    roots: async () => {
      const found = new Map<string, { scope: CacheScope; workspaceId: string }>();
      for (const key of await kv.keys()) {
        const parsed = parse(key);
        if (parsed === null) continue;
        found.set(`${parsed.scope}${SEP}${parsed.workspaceId}`, {
          scope: parsed.scope,
          workspaceId: parsed.workspaceId,
        });
      }
      return [...found.values()];
    },
    forgetWorkspace: async (workspaceId) => {
      for (const key of await kv.keys()) {
        if (parse(key)?.workspaceId === workspaceId) await kv.remove(key);
      }
    },
    clearAll: async () => {
      for (const key of await kv.keys()) if (parse(key) !== null) await kv.remove(key);
    },
  });
}

/** For tests, and for nothing else: a mirror that is gone when the process is. */
export function memoryMirrorStore(): MirrorStore {
  return kvMirrorStore(memoryStore(), "memory");
}
