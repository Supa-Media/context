// SUPA-224 flag-off twin marker (never-merge PR #1012); stripped from the bundle.
/**
 * Load a code-split chunk, and recover once when it is gone.
 *
 * After a deploy, a tab opened on the previous version still asks for that
 * version's chunk files. If one has gone, its `import()` rejects. The first
 * time that happens in a tab, the page reloads silently and picks up the new
 * entry. If it fails again inside the window, the error is thrown so the
 * existing error state (`ErrorBoundary`) shows, never a blank pane or a reload
 * loop (projects/app-code-split brief, "Chunk failure").
 *
 * The clock, the store and the reload are passed in so the rule is tested
 * without a browser. `browserChunkEnv()` is the real one: `sessionStorage`
 * keeps the mark for this tab only, and native (no `window.location`) gets
 * `null`, which means "never reload, just throw".
 */

/** The `sessionStorage` key holding when this tab last reloaded for a lost chunk. */
export const CHUNK_RELOAD_KEY = "context.chunkReloadAt";

/** A second failure within this long of the reload is shown, not reloaded again. */
export const CHUNK_RELOAD_WINDOW_MS = 60_000;

export interface ChunkEnv {
  now(): number;
  read(): string | null;
  write(value: string): void;
  reload(): void;
}

/** True when a failed chunk load should reload the page rather than throw. */
export function shouldReloadForChunk(lastReloadAt: string | null, now: number): boolean {
  if (lastReloadAt === null) return true;
  const last = Number(lastReloadAt);
  if (!Number.isFinite(last)) return true;
  return now - last > CHUNK_RELOAD_WINDOW_MS || now < last;
}

export function browserChunkEnv(): ChunkEnv | null {
  if (typeof window === "undefined" || typeof window.location?.reload !== "function") return null;
  let storage: Storage | null = null;
  try {
    storage = window.sessionStorage ?? null;
  } catch {
    // Storage blocked (private mode, sandboxed frame): without a mark a reload could loop, so throw instead.
    return null;
  }
  if (storage === null) return null;
  const store = storage;
  return {
    now: () => Date.now(),
    read: () => {
      try {
        return store.getItem(CHUNK_RELOAD_KEY);
      } catch {
        return null;
      }
    },
    write: (value) => {
      store.setItem(CHUNK_RELOAD_KEY, value);
    },
    reload: () => window.location.reload(),
  };
}

/**
 * Run `load`. On failure, reload the page once per window; the promise then
 * never settles, since the page is going away. A second failure rejects with
 * the original error.
 */
export function loadChunk<T>(load: () => Promise<T>, env: ChunkEnv | null = browserChunkEnv()): Promise<T> {
  return load().catch((error: unknown) => {
    if (env === null) throw error;
    const now = env.now();
    if (!shouldReloadForChunk(env.read(), now)) throw error;
    try {
      env.write(String(now));
    } catch {
      // No mark means the next failure could not tell it already reloaded. Show the error instead of looping.
      throw error;
    }
    env.reload();
    return new Promise<T>(() => {});
  });
}
