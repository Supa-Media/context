/**
 * Keeping and finding the browser's copies of opened pages. The rules, the queue and the forgetting are in
 * `pageCopies.ts`; this half loads with the folder page (`../console/files/workspaceViews.ts`), never in the first load.
 */

import { MAX_AGE_MS } from "./cache";
import { currentEpoch } from "./epoch";
import { PREFIX, SESSION, forgets, forgotSince, inTurn, nameOf, pageCopiesUnclear, retryPageCopyClears, type PageCopyKey, type pageCopySession } from "./pageCopies";
import { openPageCopyStore, type PageCopyStore } from "./pageCopyStore";
import { cleanUpOwed } from "./savedCopies";

/** Pages kept in one browser, at most; the ones opened longest ago go first. */
export const MAX_PAGES = 40;
/** A page bigger than this is not kept. */
export const MAX_PAGE_BYTES = 1_500_000;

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
  if (pageCopiesUnclear()) void retryPageCopyClears();
  return inTurn(async () => {
    // A clear that failed is still owed: nothing saved is shown or added to until it has run (`savedCopies.ts`).
    if (cleanUpOwed() || pageCopiesUnclear()) return null;
    const store = await open();
    if (store === null) return null;
    const kept = parse(await store.get(nameOf(key)));
    if (forgotSince(asked, key) || kept === null || now - kept.at > MAX_AGE_MS) return null;
    return kept.page as T;
  }).catch(() => null);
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
  if (pageCopiesUnclear()) void retryPageCopyClears();
  await inTurn(async () => {
    const [store, under] = await Promise.all([open(), session]);
    if (cleanUpOwed() || pageCopiesUnclear() || store === null || under === null || epoch !== currentEpoch() || forgotSince(asked, key)) return;
    const text = JSON.stringify({ at: now, page });
    if (text.length > MAX_PAGE_BYTES) return store.remove(nameOf(key));
    if (await store.setWhile(nameOf(key), text, SESSION, under.mark)) await bound(store, now);
  }).catch(() => {});
}

async function bound(store: PageCopyStore, now: number): Promise<void> {
  const names = (await store.keys()).filter((name) => name.startsWith(PREFIX));
  if (names.length <= MAX_PAGES) return;
  const aged = await Promise.all(names.map(async (name) => ({ name, at: parse(await store.get(name))?.at ?? 0 })));
  aged.sort((a, b) => b.at - a.at);
  for (const [index, each] of aged.entries()) {
    if (index >= MAX_PAGES || now - each.at > MAX_AGE_MS) await store.remove(each.name);
  }
}
