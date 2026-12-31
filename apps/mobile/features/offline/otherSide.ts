import { clearDraft, getDraft, getOutbox, putOutbox, type Draft } from "./cache";
import { keptTypingIn } from "../console/collaboration/record";
import { parseKey } from "./keys";
import type { KeyValueStore } from "./memory";
import { claimedPaths, within } from "./outboxPaths";
import { find, isEmpty, opsOf, type Outbox, type PendingState, type PendingWrite } from "./outbox";
import { claimQueue } from "./queuePasses";
import { onThisMac } from "./thisMac";

/**
 * Words typed on one side of a workspace's move, brought to the side it lives on now (SUPA-544).
 *
 * Unsent typing is filed by where it belongs: `<id>` goes to the cloud, `this-mac.<id>` to the Mac. When the workspace
 * moves, what was waiting under the other name would never be sent, nor shown. So opening it takes that over, into the
 * queue, where the person sees it.
 *
 * Nothing is overwritten by it. An entry keeps the version it was typed on, which this side never gave, so its save is
 * answered as a conflict and the person chooses. A path already claimed here keeps what is here, and the other entry
 * stays filed where it was, for the next time.
 */
export type NotesSide = "cloud" | "mac";

/** The queue of the live console: what it holds now, and the way to change it. */
export interface LiveQueue {
  now: () => Outbox;
  commit: (next: Outbox) => void;
  /** Whether this session may still write here. */
  mine: () => boolean;
}

/** Asked again of the new side: what the old one refused says nothing about this one. */
const askedAgain = <T extends { state: PendingState; attempts: number }>(entry: T): T =>
  ({ ...entry, state: "pending", attempts: 0, conflict: undefined, rejection: undefined, lastError: undefined });

const touches = (path: string, at: string) => within(path, at) || within(at, path);

/** Drafts folded into the edits they belong with, as `enqueue` folds typing: the last text over one version wins. */
function withDrafts(from: Outbox, drafts: readonly Draft[]): { from: Outbox; folded: Draft[] } {
  let writes = from.writes;
  const folded = drafts.filter((draft) => {
    const base = draft.baseEtag || null;
    const queued = find(from, draft.path);
    if (queued === undefined) {
      if (draft.text === "" && base === null) return false;
      writes = [...writes, { path: draft.path, text: draft.text, baseEtag: base, queuedAt: draft.savedAt, updatedAt: draft.savedAt, state: "pending", attempts: 0 }];
      return true;
    }
    if (draft.text === queued.text) return true;
    if (base !== queued.baseEtag || draft.savedAt < queued.updatedAt) return false;
    writes = writes.map((write) => (write === queued ? { ...write, text: draft.text, updatedAt: draft.savedAt } : write));
    return true;
  });
  return { from: { ...from, writes }, folded };
}

/**
 * What waited on the other side, laid behind what waits here. With nothing here it all comes. Otherwise only an edit
 * of a note neither queue has another claim on: a rename and what was typed behind it make sense only together.
 * `typing`: paths with a draft here already.
 */
export function takeOver(into: Outbox, other: Outbox, drafts: readonly Draft[], typing: ReadonlySet<string> = new Set()): { into: Outbox; left: Outbox; taken: Draft[] } {
  const { from, folded } = withDrafts(other, drafts);
  const whole = isEmpty(into) && ![...claimedPaths(from)].some((path) => typing.has(path));
  const claimed = [...claimedPaths(into), ...typing, ...claimedPaths({ ...from, writes: [] })];
  const comes = (path: string) => whole || !claimed.some((at) => touches(path, at));
  const asked = from.writes.filter((write) => comes(write.path)).map((write): PendingWrite => askedAgain(write));
  return {
    into: { ...into, writes: [...into.writes, ...asked], ops: whole ? opsOf(from).map(askedAgain) : opsOf(into) },
    left: { ...other, writes: other.writes.filter((write) => !comes(write.path)), ops: whole ? [] : opsOf(other) },
    taken: folded.filter((draft) => comes(draft.path)),
  };
}

export async function takeOtherSide(store: KeyValueStore, workspaceId: string, side: NotesSide, live: LiveQueue): Promise<void> {
  const mac = onThisMac(workspaceId);
  const [here, there] = side === "mac" ? [mac, workspaceId] : [workspaceId, mac];
  const names = await store.keys();
  const keys = names.map(parseKey);
  if (!keys.some((key) => key?.workspaceId === there && (key.kind === "outbox" || key.kind === "draft" || key.kind === "collaboration"))) return;
  // Being sent just now: what is left of it is taken the next time.
  const release = claimQueue(there);
  if (release === null) return;
  try {
    const drafts: Draft[] = [];
    for (const key of keys) {
      const draft = key?.kind === "draft" && key.workspaceId === there ? await getDraft(store, there, key.path) : null;
      if (draft !== null) drafts.push(draft);
    }
    // Typed together with others, and not sent: the shared document stayed behind, and these are its words.
    const other = await getOutbox(store, there);
    const records = new Map<string, string>();
    for (const [index, key] of keys.entries()) {
      if (key?.kind !== "collaboration" || key.workspaceId !== there || key.path.includes("::superseded::")) continue;
      const kept = keptTypingIn(await store.get(names[index]!));
      const waits = drafts.find(({ path }) => path === key.path) ?? find(other, key.path);
      // Nobody can say which is newer: this one stays where it is until the other has landed.
      if (kept === null || (waits !== undefined && waits.text !== kept.text)) continue;
      records.set(key.path, names[index]!);
      if (waits === undefined || waits === find(other, key.path)) drafts.push({ path: key.path, text: kept.text, baseEtag: kept.etag, savedAt: Date.now() });
    }
    const typing = new Set(keys.flatMap((key) => (key?.kind === "draft" && key.workspaceId === here ? [key.path] : [])));
    // Another workspace is on screen by now, or somebody else.
    if (!live.mine() || live.now().workspaceId !== here) return;
    const moved = takeOver(live.now(), other, drafts, typing);
    live.commit(moved.into);
    // Written down where it is going before it leaves where it was: a crash between the two leaves it twice, never lost.
    await putOutbox(store, moved.into);
    if (!live.mine()) return;
    await putOutbox(store, moved.left);
    for (const { path } of moved.taken) {
      await clearDraft(store, there, path);
      if (records.has(path)) await store.remove(records.get(path)!);
    }
  } finally {
    release();
  }
}
