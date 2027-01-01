import type { CacheScope } from "./keys";
import { emptyIndex, parseIndex, serialiseIndex } from "./mirrorIndex";
import type { MirrorRoot, RawMirrorStore } from "./mirrorStoreCore";

interface Pending extends MirrorRoot {
  bodies: { slot: "current" | "base"; path: string }[];
}

/** Both stores share the outer guard, so copying a file cannot race a save or a clear. */
export function layeredStore(next: RawMirrorStore, old: RawMirrorStore): RawMirrorStore {
  let pending: Pending[] | undefined;

  async function both(work: (store: RawMirrorStore) => Promise<void>): Promise<void> {
    const results = await Promise.allSettled([next, old].map(async (store) => work(store)));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }

  async function readIndex(scope: CacheScope, ws: string): Promise<string | null> {
    const saved = await next.readIndex(scope, ws);
    if (saved !== null) return saved;
    const original = await old.readIndex(scope, ws);
    const index = parseIndex(original);
    if (!index) return null;
    // Only copy rows the mirror understands. A damaged line need not cost the other notes.
    const json = serialiseIndex(index);
    try {
      await next.writeIndex(scope, ws, json);
    } catch {
      // The file still answers this read. The next carry retries the copy.
    }
    return json;
  }

  // The original list remains the restart log until its last named body is safe.
  // Other files, including ancestors of unsent edits with no list, stay readable.
  async function plan(): Promise<Pending[]> {
    const roots: Pending[] = [];
    for (const { scope, workspaceId } of await old.roots()) {
      const index = parseIndex(await old.readIndex(scope, workspaceId));
      if (!index) continue;
      if (await next.readIndex(scope, workspaceId) === null) {
        await next.writeIndex(scope, workspaceId, serialiseIndex(index));
      }
      const bodies: Pending["bodies"] = [];
      for (const entry of index.entries.values()) {
        if (entry.body) bodies.push({ slot: "current", path: entry.path });
        if (entry.base !== undefined) bodies.push({ slot: "base", path: entry.path });
      }
      if (bodies.length) roots.push({ scope, workspaceId, bodies });
    }
    return roots;
  }

  async function carry(limit: number): Promise<number> {
    pending ??= await plan();
    let budget = Math.floor(limit);
    while (pending.length && budget > 0) {
      const { scope, workspaceId, bodies } = pending[pending.length - 1]!;
      while (bodies.length && budget > 0) {
        const { slot, path } = bodies[bodies.length - 1]!;
        const text = await old.readBody(scope, workspaceId, slot, path);
        if (text !== null) {
          if (await next.readBody(scope, workspaceId, slot, path) === null) {
            await next.writeBody(scope, workspaceId, slot, path, text);
          }
          await old.removeBody(scope, workspaceId, slot, path);
          budget -= 1;
        }
        bodies.pop();
      }
      if (!bodies.length) {
        await old.writeIndex(scope, workspaceId, serialiseIndex(emptyIndex()));
        pending.pop();
      }
    }
    return pending.reduce((count, root) => count + root.bodies.length, 0);
  }

  return {
    kind: next.kind,
    alone: true,
    carry,
    readIndex,
    writeIndex: (...args) => next.writeIndex(...args),
    ...(next.applyIndex ? { applyIndex: next.applyIndex.bind(next) } : {}),
    async readBody(...args) {
      // A pasted picture and its pending upload record in .index can be the
      // only copies. Keep the entire slot together outside disposable SQLite.
      if (args[2] === "pictures") return old.readBody(...args);
      return (await next.readBody(...args)) ?? old.readBody(...args);
    },
    async writeBody(scope, ws, slot, path, text) {
      if (slot === "pictures") return old.writeBody(scope, ws, slot, path, text);
      await next.writeBody(scope, ws, slot, path, text);
      await old.removeBody(scope, ws, slot, path);
    },
    removeBody: (...args) => both((store) => store.removeBody(...args)),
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
