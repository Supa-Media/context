import type { CacheScope } from "./keys";
import { emptyIndex, INTERRUPTED_LIST, parseIndex, serialiseIndex } from "./mirrorIndex";
import type { MirrorRoot, RawMirrorStore } from "./mirrorStoreCore";

interface Pending extends MirrorRoot {
  copy: Set<string>;
  remove: Set<string>;
}

/** Both stores share the outer guard, so copying a file cannot race a save or a clear. */
export function layeredStore(next: RawMirrorStore, old: RawMirrorStore): RawMirrorStore {
  let pending: Pending[] | undefined;

  async function both(work: (store: RawMirrorStore) => Promise<void>): Promise<void> {
    const results = await Promise.allSettled([next, old].map(async (store) => work(store)));
    for (const result of results) if (result.status === "rejected") throw result.reason;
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
    return next.applyIndex!(scope, ws, ...delta);
  };

  // Keep the original list as a restart log until all its bodies are safe.
  // Only current note bodies migrate. Ancestors and pictures can be irreplaceable.
  async function plan(): Promise<Pending[]> {
    const roots: Pending[] = [];
    for (const { scope, workspaceId } of await old.roots()) {
      const index = parseIndex(await old.readIndex(scope, workspaceId));
      if (!index) continue;
      if (await next.readIndex(scope, workspaceId) === null) {
        await next.writeIndex(scope, workspaceId, serialiseIndex(index));
      }
      const copy = new Set<string>();
      for (const entry of index.entries.values()) if (entry.body) copy.add(entry.path);
      if (index.entries.size || index.folders.size || index.listedComplete !== false) {
        roots.push({ scope, workspaceId, copy, remove: new Set(copy) });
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
    const { entries, folders, changes, said, ...rest } = index;
    const meta = { ...rest, folders: [...folders], complete: false, incomplete: "read-failed" as const };
    const put = { ...entry, body: false };
    if (next.applyIndex) return next.applyIndex(scope, ws, [put], [], JSON.stringify(meta));
    entries.set(path, put);
    await next.writeIndex(scope, ws, serialiseIndex({ ...meta, folders, entries }));
    return true;
  }

  const carry: NonNullable<RawMirrorStore["carry"]> = async (limit, changed) => {
    pending ??= await plan();
    let budget = Math.max(0, Math.floor(limit));
    while (pending.length) {
      const { scope, workspaceId, copy, remove } = pending[pending.length - 1]!;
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
      // No file goes until the entire workspace has been copied.
      for (const path of remove) {
        if (!budget) break;
        await old.removeBody(scope, workspaceId, "current", path);
        remove.delete(path);
        budget -= 1;
      }
      if (copy.size || remove.size) break;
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
