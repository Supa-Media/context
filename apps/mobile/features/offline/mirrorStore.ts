import { during } from "../observability/timing/stalls";
import { Directory, File, Paths } from "expo-file-system";
import { currentEpoch } from "./epoch";
import { layeredStore } from "./mirrorStoreLayered";
import { damaged, openPhoneDatabase } from "./phoneDatabase";
import { breathe } from "./breathe";
import type { CacheScope } from "./keys";
import { bodyFileName, segmentName, segmentValue } from "./mirrorPath";
import { guardMirror, type MirrorRoot, type MirrorSlot, type MirrorStore, type RawMirrorStore } from "./mirrorStoreCore";

/**
 * Native storage uses SQLite when available. Older builds keep one file per note body.
 *
 * ```
 * <document>/context-offline/v1/<scope>/<workspaceId>/index.json
 * <document>/context-offline/v1/<scope>/<workspaceId>/current/<encoded path>
 * <document>/context-offline/v1/<scope>/<workspaceId>/base/<encoded path>
 * ```
 *
 * **The document directory, not the cache directory.** The cache directory is
 * the OS's to empty under storage pressure, silently, and a mirror that
 * vanishes on a train is exactly the failure this feature exists to remove.
 * Note copies are disposable derivatives (non-negotiable #3) — each one
 * is rebuilt by the next sync — but *we* decide when they go: sign-out, leaving,
 * losing a context, and the prune after a complete sync. The document
 * directory is included in device backups by default, as `AsyncStorage`'s
 * store already is; nothing here is a credential. Pending pictures stay in
 * these files because the server may not have their bytes yet.
 *
 * **Every segment is encoded** (`mirrorPath.ts`), and that is the security
 * property of this file: a bucket key is untrusted input, and `..` in one must
 * not become a directory climb. The escape character is `_`, not `%`, so the
 * name on disk is the encoded name however many times `expo-file-system`'s
 * URI layer percent-decodes it — see "Why the escape is `_`" in `mirrorPath.ts`.
 *
 * **`expo-file-system` is `core`** in `native-deps.json`, so this is a static
 * import with no `NativeModules` gate and no `runtimeVersion` bump —
 * `packages/recordings/expo/spool.ts` already uses the same `File`/`Directory`
 * API on every build.
 *
 * **No directory listing decides what a file *is*.** A listed entry comes back
 * with a URI the native side built, whose escaping need not match the one the
 * JS side builds, so comparing names from a listing against `bodyFileName` is a
 * comparison that could come out "nothing matches" on one platform — and a
 * prune that believed it would delete every body. Bodies are therefore removed
 * by name, from the index's own diff. The one listing here is `roots()`, whose
 * names are scopes and Convex ids: letters and digits, which no escaping
 * changes. A body orphaned by a crash between its write and the index write is
 * unreachable (every read goes through the index) and goes with its workspace.
 */

const ROOT_NAME = ["context-offline", "v1"] as const;

const SCOPES: readonly CacheScope[] = ["private", "team"];

function root(): Directory {
  return new Directory(Paths.document, ...ROOT_NAME);
}

function workspaceDir(scope: CacheScope, workspaceId: string): Directory {
  return new Directory(root(), segmentName(scope), segmentName(workspaceId));
}

function slotDir(scope: CacheScope, workspaceId: string, slot: MirrorSlot): Directory {
  return new Directory(workspaceDir(scope, workspaceId), slot);
}

function ensure(directory: Directory): void {
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
}

// The guard turns failed reads into misses. Migration must see errors and retry
// instead of counting an unreadable file as already moved.
async function readText(file: File): Promise<string | null> {
  return file.exists ? file.text() : null;
}

function removeIfThere(entry: File | Directory): void {
  if (entry.exists) entry.delete();
}

function decodedName(name: string): string | null {
  // The native side may hand the name back URI-escaped; scope names and Convex
  // ids are letters and digits either way, so decoding is harmless when it is
  // not needed.
  let plain = name;
  try {
    plain = decodeURIComponent(name);
  } catch {
    return null;
  }
  return segmentValue(plain);
}

/** The raw file store, guarded. Exported for its own test; use `openMirrorStore`. */
export function fileMirrorStore(): MirrorStore {
  return guardMirror(rawFiles());
}

function rawFiles(afterClear?: () => void): RawMirrorStore {
  return {
    kind: "files",
    alone: true,
    // Every call that touches the disk synchronously breathes first
    // (`breathe.ts`): a sync's run of them must not hold every tap.
    readIndex: async (scope, workspaceId) =>
      readText(new File(workspaceDir(scope, workspaceId), "index.json")),
    writeIndex: async (scope, workspaceId, json) => {
      await breathe();
      const directory = workspaceDir(scope, workspaceId);
      ensure(directory);
      during("list-write", () => new File(directory, "index.json").write(json));
    },
    readBody: async (scope, workspaceId, slot, path) =>
      readText(new File(slotDir(scope, workspaceId, slot), bodyFileName(path))),
    writeBody: async (scope, workspaceId, slot, path, text) => {
      await breathe();
      const directory = slotDir(scope, workspaceId, slot);
      ensure(directory);
      const write = () => new File(directory, bodyFileName(path)).write(text);
      if (slot === "lists") during("titles-write", write);
      else during("note-write", write);
    },
    removeBody: async (scope, workspaceId, slot, path) => {
      await breathe();
      removeIfThere(new File(slotDir(scope, workspaceId, slot), bodyFileName(path)));
    },
    roots: async () => {
      const found: MirrorRoot[] = [];
      for (const scope of SCOPES) {
        const directory = new Directory(root(), segmentName(scope));
        // Deliberately unguarded past `exists`: a listing that fails has to
        // reach the clear's verification as a failure, not as "empty".
        if (!directory.exists) continue;
        for (const entry of directory.list()) {
          if (!(entry instanceof Directory)) continue;
          const workspaceId = decodedName(entry.name);
          if (workspaceId !== null && workspaceId !== "") found.push({ scope, workspaceId });
        }
      }
      return found;
    },
    forgetWorkspace: async (workspaceId) => {
      for (const scope of SCOPES) removeIfThere(workspaceDir(scope, workspaceId));
      afterClear?.();
    },
    clearAll: async () => {
      removeIfThere(root());
      afterClear?.();
    },
  };
}

function moveFiles(store: MirrorStore, epoch: number): void {
  let retries = 0;
  const batch = async () => {
    try {
      const left = await store.carry!(epoch, 8);
      if (left !== null && left > 0) setTimeout(batch, 50);
    } catch {
      if (epoch === currentEpoch() && retries++ < 5) setTimeout(batch, 3000);
    }
  };
  setTimeout(batch, 50);
}

let opened: Promise<MirrorStore | null> | null = null;

/** Whether this runtime keeps an offline copy at all: the phone apps always do. */
export function mirrorSupported(): boolean {
  return true;
}

/**
 * The one mirror store for the life of the app.
 *
 * One, because every operation on it runs through `guardMirror`'s single
 * queue, and that queue is what orders a sign-out's clear against a sync's
 * writes. Two handles would be two queues, and the clear in one would not wait
 * for a write in the other. `null` if the platform refuses — a build whose
 * file system cannot be reached — and the console then says there is no
 * mirror on this device rather than claiming one.
 */
export function openMirrorStore(): Promise<MirrorStore | null> {
  opened ??= (async () => {
    try {
      const epoch = currentEpoch();
      // Touch the document directory once, so a platform that cannot reach it
      // answers `null` here rather than failing on every write later.
      during("list-read", () => root().exists);
      // This marker must outlive both a file-store sign-out and a workspace
      // removal. A failed SQLite deletion may leave the old account's rows
      // intact. Never expose that connection until a verified clear succeeds.
      const reset = new File(Paths.document, "offline-notes-reset");
      const mark = () => {
        if (!reset.exists) reset.write("1");
      };
      const failed = (error: unknown): never => {
        // A full disk may prevent the marker too. Report the original failure.
        try { mark(); } catch { /* reported below */ }
        throw error;
      };
      let available = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // Only a committed replacement or removal schedules cleanup. A busy
      // checkpoint leaves the log dirty for the next burst or opening.
      const scheduleTidy = () => {
        clearTimeout(timer);
        timer = setTimeout(() => void store.tidy!().catch(() => {}), 1000);
      };
      const database = await openPhoneDatabase(async (driver) => {
        const { openSqlNotes } = during("list-read", () =>
          // eslint-disable-next-line @typescript-eslint/no-require-imports -- only an app with the database loads it.
          require("@context/offline-store") as typeof import("@context/offline-store"));
        const notes = await openSqlNotes({
          run: (steps) => driver.run(steps).catch((error) => {
            if (damaged(error)) failed(error);
            throw error;
          }),
        }, scheduleTidy, damaged);
        if (reset.exists) {
          await notes.clearAll();
          reset.delete();
        }
        // Even a transient clear failure can leave another account's rows.
        return {
          ...notes,
          clearAll: () => notes.clearAll().catch(failed),
          forgetWorkspace: (ws: string) => notes.forgetWorkspace(ws).catch(failed),
        };
      }, () => { available = true; });
      if (database === null) {
        try {
          mark();
        } catch {
          // A build without SQLite has no database to invalidate. Otherwise
          // finish removing files before retrying the marker on each clear.
          if (available) return guardMirror(rawFiles(mark));
        }
        return fileMirrorStore();
      }
      const store: MirrorStore = guardMirror(layeredStore(database, rawFiles()));
      moveFiles(store, epoch);
      return store;
    } catch {
      return null;
    }
  })();
  return opened;
}
