/**
 * The browser's copy of the project, bot and folder pages a person opened (`app.browser-copy`, SUPA-272 option C).
 *
 * One record per opened page, holding what the page was drawn from. A copy is only ever shown read-only until the
 * current page arrives (`folderPage/pageCache.ts`, `useFolderPage.ts`); this file only keeps, finds and forgets them.
 *
 * Filed by workspace **and clearance**, as every other copy is, so a page read as an owner is never drawn for a
 * session that reads as a member. Bounded by age, count and size. Every operation runs in one queue, and a write
 * checks the session epoch inside it, so a page read before a sign-out is never filed after the clear.
 *
 * The queue and the epoch are one tab's. For the others there is `SESSION`, a mark in the store itself: a sign-out
 * replaces it before it removes anything, and a save is written only while the mark is the one its page was opened
 * under, checked in the write's own transaction. So no tab saves a page of a session any tab has ended.
 */

import { currentEpoch } from "./epoch";
import { MAX_AGE_MS } from "./cache";
import { openPageCopyStore, type PageCopyStore } from "./pageCopyStore";

const PREFIX = "page.v1:";
/** The browser session's mark: a random word, replaced by every sign-out, and nothing about whose session it was. */
const SESSION = "session.v1";
/** Pages kept in one browser, at most; the ones opened longest ago go first. */
export const MAX_PAGES = 40;
/** A page bigger than this is not kept. */
export const MAX_PAGE_BYTES = 1_500_000;

export interface PageCopyKey {
  readonly workspaceId: string;
  readonly scope: string;
  readonly folder: string;
}

let queue: Promise<unknown> = Promise.resolve();
/** Every forget asked for, in order: a read or a save asked for before one that covers its page is dropped. */
const forgets: ((workspaceId: string, folder: string) => boolean)[] = [];
const forgotSince = (asked: number, key: PageCopyKey) => forgets.slice(asked).some((leaves) => leaves(key.workspaceId, key.folder));

function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

const nameOf = (key: PageCopyKey) => `${PREFIX}${JSON.stringify([key.workspaceId, key.scope, key.folder])}`;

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

interface Kept {
  readonly at: number;
  readonly page: unknown;
}

function parse(raw: string | null): Kept | null {
  if (raw === null) return null;
  try {
    const kept = JSON.parse(raw) as Partial<Kept> | null;
    return typeof kept?.at === "number" && kept.page !== undefined ? (kept as Kept) : null;
  } catch {
    return null;
  }
}

/** The page last kept under `key`, or null: never kept, too old, unreadable, or no store here. */
export async function getPageCopy<T>(key: PageCopyKey, now = Date.now(), open = openPageCopyStore): Promise<T | null> {
  const asked = forgets.length;
  return inTurn(async () => {
    const store = await open();
    if (store === null) return null;
    const kept = parse(await store.get(nameOf(key)));
    if (forgotSince(asked, key) || kept === null || now - kept.at > MAX_AGE_MS) return null;
    return kept.page as T;
  }).catch(() => null);
}

/** The browser session now, for `putPageCopy`: `mark` null where nobody has signed out here, all of it null with no store. */
export async function pageCopySession(open = openPageCopyStore): Promise<{ readonly mark: string | null } | null> {
  try {
    const store = await open();
    return store === null ? null : { mark: await store.get(SESSION) };
  } catch {
    return null;
  }
}

/**
 * Keep one opened page, read in `session` (`pageCopySession`, taken when the page was opened). Best effort: a browser
 * that refuses draws from the server, as before.
 */
export async function putPageCopy(
  key: PageCopyKey,
  page: unknown,
  session: ReturnType<typeof pageCopySession>,
  now = Date.now(),
  open = openPageCopyStore,
): Promise<void> {
  const epoch = currentEpoch();
  const asked = forgets.length;
  await inTurn(async () => {
    const [store, under] = await Promise.all([open(), session]);
    if (store === null || under === null || epoch !== currentEpoch() || forgotSince(asked, key)) return;
    const text = JSON.stringify({ at: now, page });
    if (text.length > MAX_PAGE_BYTES) return store.remove(nameOf(key));
    if (await store.setWhile(nameOf(key), text, SESSION, under.mark)) await bound(store, now);
  }).catch(() => {});
}

const newMark = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

async function bound(store: PageCopyStore, now: number): Promise<void> {
  const names = (await store.keys()).filter((name) => name.startsWith(PREFIX));
  if (names.length <= MAX_PAGES) return;
  const aged = await Promise.all(names.map(async (name) => ({ name, at: parse(await store.get(name))?.at ?? 0 })));
  aged.sort((a, b) => b.at - a.at);
  for (const [index, each] of aged.entries()) {
    if (index >= MAX_PAGES || now - each.at > MAX_AGE_MS) await store.remove(each.name);
  }
}

/**
 * Forget the pages of every workspace `leaves` names (all of them by default), at every clearance, and say how many
 * are still there. Throws where the store cannot be listed, for `forget.ts`'s reason: a clear nobody could check is
 * not reported as one. All of them is a sign-out, so it also ends the session for every other tab (`SESSION`), and
 * throws, after removing what is here, where that could not be written.
 */
export function forgetPageCopies(only?: (workspaceId: string) => boolean, open = openPageCopyStore): Promise<number> {
  const leaves = only ?? (() => true);
  forgets.push(leaves);
  return inTurn(async () => {
    const store = await open();
    if (store === null) return 0;
    const mine = async () => (await store.keys()).filter((name) => {
      const workspace = pageOf(name)?.workspace ?? null;
      return workspace !== null && (workspace === "" || leaves(workspace));
    });
    // First, so another tab's save is either already here to be removed or refused.
    const ended = only !== undefined || (await store.set(SESSION, newMark()).then(() => true, () => false));
    for (const name of await mine()) await store.remove(name);
    const left = (await mine()).length;
    if (!ended) throw new Error("page_copies_session_not_ended");
    return left;
  });
}

/**
 * Forget every copy that holds something of `folder`, which the server now says holds nothing: its own page, those of
 * the folders inside it, and any other of the workspace (a page above it) whose words name a path in it. At every
 * clearance, as a refusal does.
 */
export function forgetFolderCopies(workspaceId: string, folder: string, open = openPageCopyStore): Promise<void> {
  const inside = (at: string) => at === folder || at.startsWith(`${folder}/`);
  // One on its way when this was asked is dropped unread, so a page above the folder counts whatever it holds.
  forgets.push((workspace, at) => workspace === workspaceId && (inside(at) || folder.startsWith(`${at}/`)));
  // As the copy's JSON writes a path in the folder: the opening quote, so no other folder's name can end this way.
  const named = JSON.stringify(`${folder}/`).slice(0, -1);
  return inTurn(async () => {
    const store = await open();
    if (store === null) return;
    for (const name of await store.keys()) {
      const page = pageOf(name);
      if (page?.workspace !== workspaceId) continue;
      if (inside(page.folder) || (await store.get(name))?.includes(named) === true) await store.remove(name);
    }
  });
}
