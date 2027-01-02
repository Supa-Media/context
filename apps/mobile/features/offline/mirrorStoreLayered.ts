import type { CacheScope } from "./keys";
import { emptyIndex, INTERRUPTED_LIST, parseIndex, serialiseIndex } from "./mirrorIndex";
import { KEPT_LISTS_PATH, type MirrorRoot, type RawMirrorStore } from "./mirrorStoreCore";

interface Pending extends MirrorRoot {
  copy: Set<string>;
  remove: Set<string>;
  removing: boolean;
}

/** Both stores share the outer guard, so copying a file cannot race a save or a clear. */
export function layeredStore(next: RawMirrorStore, old: RawMirrorStore): RawMirrorStore {
  let pending: Pending[] | undefined;

  async function both(work: (store: RawMirrorStore) => Promise<void>): Promise<void> {
    const results = await Promise.allSettled([next, old].map(async (store) => work(store)));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }

  /**
   * The one record an older app kept of every title and first paragraph: taken
   * apart into the database and gone from the files, which nothing tidies now.
   */
  async function adoptLists(scope: CacheScope, ws: string): Promise<void> {
    if (next.writeFacts === undefined) return;
    const text = await old.readBody(scope, ws, "lists", KEPT_LISTS_PATH);
    if (text === null) return;
    try {
      const saved = JSON.parse(text) as { v?: unknown; notes?: { etag: string; note: { path: string } }[] };
      const facts = saved.v === 1 && Array.isArray(saved.notes) ? saved.notes : [];
      await next.writeFacts(scope, ws, facts.flatMap(({ etag, note }) => (typeof note?.path === "string" ? [{ path: note.path, etag, note }] : [])));
    } catch {
      // Read again from the notes' own words, as they are asked for.
    }
    await old.removeBody(scope, ws, "lists", KEPT_LISTS_PATH);
  }

  async function fileIndex(scope: CacheScope, ws: string) {
    const index = parseIndex(await old.readIndex(scope, ws));
    return index && serialiseIndex(index);
  }

  async function readIndex(scope: CacheScope, ws: string): Promise<string | null> {
    const saved = await next.readIndex(scope, ws);
    if (saved !== null) return saved;
    const json = await fileIndex(scope, ws);
    if (json === null) return null;
    try {
      await next.writeIndex(scope, ws, json);
      await adoptLists(scope, ws);
    } catch {
      // The files can still answer. A subsequent delta must retry the whole copy.
    }
    return json;
  }

  const applyIndex: NonNullable<RawMirrorStore["applyIndex"]> = async (scope, ws, ...delta) => {
    // SQLite refuses a delta on a missing list. The common path need not
    // materialize the entire index to check that it exists.
    if (await next.applyIndex!(scope, ws, ...delta)) return true;
    const json = await fileIndex(scope, ws);
    if (json === null) return false;
    await next.writeIndex(scope, ws, json);
    await adoptLists(scope, ws);
    return next.applyIndex!(scope, ws, ...delta);
  };

  // Keep the original list as a restart log until all its bodies are safe.
  // Only current note bodies migrate. Ancestors and pictures can be irreplaceable.
  async function plan(blocked: (id: string) => boolean): Promise<Pending[]> {
    const roots: Pending[] = [];
    for (const { scope, workspaceId } of await old.roots()) {
      if (blocked(workspaceId)) continue;
      const index = parseIndex(await old.readIndex(scope, workspaceId));
      if (index && await next.readIndex(scope, workspaceId) === null) {
        await next.writeIndex(scope, workspaceId, serialiseIndex(index));
      }
      await adoptLists(scope, workspaceId);
      if (!index) continue;
      const copy = new Set<string>();
      for (const entry of index.entries.values()) if (entry.body) copy.add(entry.path);
      if (index.entries.size || index.folders.size || index.listedComplete !== false) {
        // A previous run may have stopped halfway through removal, after
        // clearing every body flag. The paths are still the cleanup list.
        roots.push({ scope, workspaceId, copy, remove: new Set(index.entries.keys()), removing: false });
      }
    }
    return roots;
  }

  function finished(scope: CacheScope, ws: string, path: string) {
    const root = pending?.find((item) => item.scope === scope && item.workspaceId === ws);
    root?.copy.delete(path);
    root?.remove.delete(path);
  }

  // Consult the latest row, never the old file list. A save or removal may
  // have landed since the move began. Drop sync shortcuts that skip downloads.
  async function missing(scope: CacheScope, ws: string, path: string): Promise<boolean> {
    const index = parseIndex(await next.readIndex(scope, ws));
    const entry = index?.entries.get(path);
    if (!index || !entry?.body) return false;
    const { entries, folders, changes: _changes, said: _said, ...rest } = index;
    const meta = { ...rest, folders: [...folders], complete: false, incomplete: "read-failed" as const };
    const put = { ...entry, body: false };
    if (next.applyIndex) return next.applyIndex(scope, ws, [put], [], JSON.stringify(meta));
    entries.set(path, put);
    await next.writeIndex(scope, ws, serialiseIndex({ ...meta, folders, entries }));
    return true;
  }

  const carry: NonNullable<RawMirrorStore["carry"]> = async (limit, changed, blocked = () => false) => {
    pending ??= await plan(blocked);
    let budget = Math.max(0, Math.floor(limit));
    while (pending.length) {
      const root = pending[pending.length - 1]!;
      const { scope, workspaceId, copy, remove } = root;
      if (blocked(workspaceId)) {
        pending.pop();
        continue;
      }
      for (const path of copy) {
        if (!budget) break;
        if (await next.readBody(scope, workspaceId, "current", path) === null) {
          const text = await old.readBody(scope, workspaceId, "current", path);
          if (text !== null) await next.writeBody(scope, workspaceId, "current", path, text);
          else {
            if (await missing(scope, workspaceId, path)) changed?.(scope, workspaceId);
            remove.delete(path);
          }
        }
        copy.delete(path);
        budget -= 1;
      }
      if (copy.size) break;
      if (!root.removing && remove.size) {
        // A files-only restart must download the same versions again. Keep
        // the paths so another opening can finish removing their files.
        const index = parseIndex(await old.readIndex(scope, workspaceId));
        if (!index) throw new Error("Cannot mark the file list for cleanup");
        for (const entry of index.entries.values()) entry.body = false;
        await old.writeIndex(scope, workspaceId, serialiseIndex({
          ...INTERRUPTED_LIST, v: index.v, folders: index.folders, entries: index.entries,
        }));
        root.removing = true;
      }
      for (const path of remove) {
        if (!budget) break;
        await old.removeBody(scope, workspaceId, "current", path);
        remove.delete(path);
        budget -= 1;
      }
      if (remove.size) break;
      // A zero-body root still needs retiring, even at the batch boundary.
      await old.writeIndex(scope, workspaceId, serialiseIndex({ ...emptyIndex(), ...INTERRUPTED_LIST }));
      pending.pop();
    }
    return pending.reduce((count, root) => count + root.copy.size + root.remove.size, 0);
  };

  return {
    kind: next.kind,
    alone: true,
    wholeFirst: true,
    carry,
    readIndex,
    // A list still only in the files is `null` here: the whole read moves it, and the next one is answered.
    ...(next.readFolders ? { readFolders: next.readFolders.bind(next) } : {}),
    ...(next.readNames ? { readNames: next.readNames.bind(next) } : {}),
    ...(next.readNotes && next.writeFacts ? { readNotes: next.readNotes.bind(next), writeFacts: next.writeFacts.bind(next) } : {}),
    ...(next.searchNotes ? {
      async searchNotes(...args) {
        // Words still in the files are not in the database to be found.
        if (pending?.length !== 0) throw new Error("Search the file copy too");
        return next.searchNotes!(...args);
      },
    } : {}),
    writeIndex: (...args) => next.writeIndex(...args),
    ...(next.applyIndex ? { applyIndex } : {}),
    ...(next.tidy ? { tidy: next.tidy.bind(next) } : {}),
    async readBody(...args) {
      if (args[2] === "pictures" || args[2] === "base") return old.readBody(...args);
      return (await next.readBody(...args)) ?? old.readBody(...args);
    },
    async writeBody(scope, ws, slot, path, text) {
      if (slot === "pictures" || slot === "base") return old.writeBody(scope, ws, slot, path, text);
      await next.writeBody(scope, ws, slot, path, text);
      await old.removeBody(scope, ws, slot, path);
      if (slot === "current") finished(scope, ws, path);
    },
    async removeBody(scope, ws, slot, path) {
      if (slot === "pictures" || slot === "base") return old.removeBody(scope, ws, slot, path);
      await both((store) => store.removeBody(scope, ws, slot, path));
      if (slot === "current") finished(scope, ws, path);
    },
    async readNote(scope, ws, path) {
      const finished = pending?.length === 0;
      const found = await next.readNote?.(scope, ws, path);
      if (found === undefined || (!finished && !found)) throw new Error("Check the file copy");
      // The database can answer an owner with a team copy while the owner's
      // own version is still on disk. Let the ordinary lookup check it first.
      if (!finished && scope === "private" && await next.readBody(scope, ws, "current", path) === null) {
        throw new Error("Check the owner's file copy");
      }
      return found;
    },
    async roots() {
      const roots = new Map<string, MirrorRoot>();
      for (const root of [...await next.roots(), ...await old.roots()]) {
        roots.set(`${root.scope}\u001f${root.workspaceId}`, root);
      }
      return [...roots.values()];
    },
    async forgetWorkspace(ws) {
      await both((store) => store.forgetWorkspace(ws));
      pending = pending?.filter((root) => root.workspaceId !== ws);
    },
    async clearAll() {
      await both((store) => store.clearAll());
      pending = [];
    },
  };
}
