/**
 * The browser's copy of the project, bot and folder pages a person opened (`app.browser-copy`, SUPA-272 option C).
 *
 * One record per opened page, holding what the page was drawn from. A copy is only ever shown read-only until the
 * current page arrives (`folderPage/pageCache.ts`, `useFolderPage.ts`); this file forgets them, and
 * `pageCopiesKept.ts` keeps and finds them. Forgetting is in the first load, so no sign-out or refusal waits for a chunk.
 *
 * Filed by workspace **and clearance**, as every other copy is, so a page read as an owner is never drawn for a
 * session that reads as a member. Bounded by age, count and size. Every operation runs in one queue, and a write
 * checks the session epoch inside it, so a page read before a sign-out is never filed after the clear.
 *
 * The queue and the epoch are one tab's. For the others there is `SESSION`, a mark in the store itself: every clear
 * replaces it before it removes anything — a refusal and an emptied folder too, not only a sign-out — and a save is
 * written only while the mark is the one its page was opened under, checked in the write's own transaction. So no tab
 * saves a page of anything any tab has refused, found emptied, left or signed out, even if its timer was already due.
 *
 * A clear is verified by listing again after its removals, retried, and reported. Until a failed clear succeeds, no
 * copy is shown or added to (`pageCopiesUnclear`); the next read or save tries it again.
 */

import { openPageCopyStore } from "./pageCopyStore";

export const PREFIX = "page.v1:";
/** The browser session's mark: a random word, replaced by every clear, and nothing about whose session it was. */
export const SESSION = "session.v1";

export interface PageCopyKey {
  readonly workspaceId: string;
  readonly scope: string;
  readonly folder: string;
}

type WorkspaceLeaves = (workspaceId: string) => boolean;
type KeyLeaves = (workspaceId: string, folder: string) => boolean;

let queue: Promise<unknown> = Promise.resolve();
/** Every forget asked for, in order: a read or a save asked for before one that covers its page is dropped. */
export const forgets: KeyLeaves[] = [];
export const forgotSince = (asked: number, key: PageCopyKey) => forgets.slice(asked).some((leaves) => leaves(key.workspaceId, key.folder));

export function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

export const nameOf = (key: PageCopyKey) => `${PREFIX}${JSON.stringify([key.workspaceId, key.scope, key.folder])}`;

/** The workspace and folder in a page's name: null for anything else kept here, both empty where it can't be read. */
function pageOf(name: string): { workspace: string; folder: string } | null {
  if (!name.startsWith(PREFIX)) return null;
  try {
    const parts: unknown = JSON.parse(name.slice(PREFIX.length));
    if (Array.isArray(parts) && typeof parts[0] === "string") return { workspace: parts[0], folder: String(parts[2] ?? "") };
  } catch {
    // Named by nothing this file writes.
  }
  return { workspace: "", folder: "" };
}

let sessionVersion = 0;
/** Changes every time a clear is asked for here, so a page opened after it reads the new session mark. */
export const pageCopySessionVersion = (): number => sessionVersion;
/** The last clear asked for in this tab: a new page session waits for the mark it writes. */
let lastClear: Promise<unknown> = Promise.resolve();

/** The browser session now, for `putPageCopy`: `mark` null where nobody has signed out here, all of it null with no store. */
export async function pageCopySession(open = openPageCopyStore): Promise<{ readonly mark: string | null } | null> {
  try {
    // A clear already asked for here rotates the mark first, so a page opened after it sees the new one.
    await lastClear;
    const store = await open();
    return store === null ? null : { mark: await store.get(SESSION) };
  } catch {
    return null;
  }
}

const newMark = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** Everything a clear leaves unresolved: retried on the next read or save, and blocking both until it succeeds. */
const pendingClears: { readonly label: string; readonly run: () => Promise<number> }[] = [];
const CLEAR_ATTEMPTS = 3;

/** Whether a clear could not be verified; no copy is shown or added to until one succeeds. */
export const pageCopiesUnclear = (): boolean => pendingClears.length > 0;

/**
 * Try every clear that is still owed. A failed clear stays owed; a successful one is dropped. Callers use this before
 * showing or adding to a copy, so a recovered store starts working again without another open.
 */
export async function retryPageCopyClears(): Promise<void> {
  for (const job of [...pendingClears]) {
    let left = -1;
    try {
      left = await job.run();
    } catch {
      left = -1;
    }
    if (left === 0) {
      const at = pendingClears.indexOf(job);
      if (at !== -1) pendingClears.splice(at, 1);
    }
  }
}

async function endSession(store: Awaited<ReturnType<typeof openPageCopyStore>>): Promise<void> {
  if (store === null) return;
  try {
    await store.set(SESSION, newMark());
  } catch {
    throw new Error("page_copies_session_not_ended");
  }
}

async function trackedClear(label: string, run: () => Promise<number>): Promise<number> {
  let left = -1;
  let failure: unknown;
  for (let attempt = 0; attempt < CLEAR_ATTEMPTS; attempt += 1) {
    try {
      left = await run();
      if (left === 0) return 0;
    } catch (error) {
      failure = error;
      left = -1;
    }
  }
  pendingClears.push({ label, run });
  console.warn(
    `[offline] ${label}: ${left > 0 ? `${left} page copy(ies)` : "page copies (count unknown)"} could not be removed from this device`,
  );
  if (left > 0) return left;
  throw failure instanceof Error ? failure : new Error("page_copies_clear_failed");
}

async function forgetNow(leaves: WorkspaceLeaves, open = openPageCopyStore): Promise<number> {
  return inTurn(async () => {
    const store = await open();
    if (store === null) return 0;
    // First, so another tab's save is either already here to be removed or refused.
    await endSession(store);
    const mine = async () => (await store.keys()).filter((name) => {
      const workspace = pageOf(name)?.workspace ?? null;
      return workspace !== null && (workspace === "" || leaves(workspace));
    });
    for (const name of await mine()) await store.remove(name);
    return (await mine()).length;
  });
}

/**
 * Forget the pages of every workspace `leaves` names (all of them by default), at every clearance, and say how many
 * are still there. Every clear replaces `SESSION`, so no other tab's pending save can land after it. A failed listing
 * or removal is retried, reported and blocks copies until a retry succeeds; the count returned is what the final
 * listing still holds (or 1 where it could not be counted).
 */
export function forgetPageCopies(only?: WorkspaceLeaves, open = openPageCopyStore): Promise<number> {
  const leaves = only ?? (() => true);
  forgets.push(leaves);
  sessionVersion += 1;
  const clearing = trackedClear(only === undefined ? "sign-out clear" : "refusal clear", () => forgetNow(leaves, open));
  lastClear = clearing.catch(() => undefined);
  return clearing;
}

async function forgetFolderNow(workspaceId: string, folder: string, open = openPageCopyStore): Promise<number> {
  const inside = (at: string) => at === folder || at.startsWith(`${folder}/`);
  // As the copy's JSON writes a path in the folder: the opening quote, so no other folder's name can end this way.
  const named = JSON.stringify(`${folder}/`).slice(0, -1);
  return inTurn(async () => {
    const store = await open();
    if (store === null) return 0;
    // First, so another tab's pending save of a page above or inside it is refused.
    await endSession(store);
    const matches = async () => {
      const found: string[] = [];
      for (const name of await store.keys()) {
        const page = pageOf(name);
        if (page?.workspace !== workspaceId) continue;
        if (inside(page.folder) || (await store.get(name))?.includes(named) === true) found.push(name);
      }
      return found;
    };
    for (const name of await matches()) await store.remove(name);
    return (await matches()).length;
  });
}

/**
 * Forget every copy that holds something of `folder`, which the server now says holds nothing: its own page, those of
 * the folders inside it, and any other of the workspace (a page above it) whose words name a path in it. At every
 * clearance, as a refusal does. Returns how many matching copies the final listing still holds (or 1 if unknown).
 */
export function forgetFolderCopies(workspaceId: string, folder: string, open = openPageCopyStore): Promise<number> {
  const inside = (at: string) => at === folder || at.startsWith(`${folder}/`);
  // One on its way when this was asked is dropped unread, so a page above the folder counts whatever it holds.
  forgets.push((workspace, at) => workspace === workspaceId && (inside(at) || folder.startsWith(`${at}/`)));
  sessionVersion += 1;
  const clearing = trackedClear("emptied-folder clear", () => forgetFolderNow(workspaceId, folder, open));
  lastClear = clearing.catch(() => undefined);
  return clearing;
}
