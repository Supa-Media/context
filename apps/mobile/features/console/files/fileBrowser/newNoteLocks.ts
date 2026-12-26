/**
 * Which new notes another tab of this browser is writing right now.
 *
 * A tab holds a lock for each new note from the press until its first save
 * lands. The browser drops it when the tab closes, which is what tells a note
 * being typed from one left behind. Without Web Locks (the apps, tests) there
 * is no other tab to ask about.
 */
interface Locks {
  request: (name: string, options: { mode: "shared" }, run: () => Promise<void>) => Promise<unknown>;
  query: () => Promise<{ held?: { name?: string }[] }>;
}

const PREFIX = "context:new-note:";
const mine = new Map<string, number>();

const locks = (): Locks | undefined => (globalThis as { navigator?: { locks?: Locks } }).navigator?.locks;

/** Hold `path` until the returned function is called. */
export function holdNewNote(workspaceId: string, path: string): () => void {
  const name = `${PREFIX}${workspaceId}:${path}`;
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  mine.set(name, (mine.get(name) ?? 0) + 1);
  void locks()?.request(name, { mode: "shared" }, () => held).catch(() => {});
  return () => {
    mine.set(name, (mine.get(name) ?? 1) - 1);
    release();
  };
}

/** Paths another tab holds. */
export async function heldElsewhere(workspaceId: string): Promise<Set<string>> {
  const prefix = `${PREFIX}${workspaceId}:`;
  const state = await locks()?.query().catch(() => undefined);
  const names = (state?.held ?? []).map((lock) => lock.name ?? "");
  return new Set(
    names.filter((name) => name.startsWith(prefix) && (mine.get(name) ?? 0) <= 0).map((name) => name.slice(prefix.length)),
  );
}
