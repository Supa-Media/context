/**
 * Keeping and finding the browser's copies of opened pages. The rules, the queue and the forgetting are in
 * `pageCopies.ts`; this half loads with the folder page (`../console/files/workspaceViews.ts`), never in the first load.
 */

import { MAX_AGE_MS } from "./cache";
import { currentEpoch } from "./epoch";
import { PREFIX, SESSION, forgets, forgotSince, inTurn, nameOf, oweKeysInQueue, pageCopiesUnclear, retryPageCopyClears, storeHasOwedClear, type PageCopyKey, type pageCopySession } from "./pageCopies";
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

const strictGet = (store: { getOrThrow?: (key: string) => Promise<string | null>; get: (key: string) => Promise<string | null> }, key: string) =>
  store.getOrThrow !== undefined ? store.getOrThrow(key) : store.get(key);

/** The page last kept under `key`, or null: never kept, too old, unreadable, or no store here. */
export async function getPageCopy<T>(key: PageCopyKey, now = Date.now(), open = openPageCopyStore): Promise<T | null> {
  const asked = forgets.length;
  let retry = false;
  if (pageCopiesUnclear()) void retryPageCopyClears(open);
  const answer = await inTurn(async () => {
    // A clear that failed is still owed: nothing saved is shown or added to until it has run (`savedCopies.ts`).
    if (cleanUpOwed() || pageCopiesUnclear()) return null;
    const store = await open();
    if (store === null) return null;
    let blocked: boolean;
    try {
      blocked = await storeHasOwedClear(store);
    } catch {
      return null;
    }
    if (blocked) {
      retry = true;
      return null;
    }
    const kept = parse(await strictGet(store, nameOf(key)).catch(() => null));
    if (forgotSince(asked, key) || kept === null || now - kept.at > MAX_AGE_MS) return null;
    return kept.page as T;
  }).catch(() => null);
  if (retry) void retryPageCopyClears(open);
  return answer;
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
  let retry = false;
  if (pageCopiesUnclear()) void retryPageCopyClears(open);
  await inTurn(async () => {
    if (cleanUpOwed() || pageCopiesUnclear()) return;
    const [store, under] = await Promise.all([open(), session]);
    if (store === null || under === null || epoch !== currentEpoch() || forgotSince(asked, key)) return;
    try {
      if (await storeHasOwedClear(store)) {
        retry = true;
        return;
      }
    } catch {
      return;
    }
    const text = JSON.stringify({ at: now, page });
    if (text.length > MAX_PAGE_BYTES) {
      const name = nameOf(key);
      try {
        await store.remove(name);
      } catch {
        await oweKeysInQueue(store, [name], "oversized page-copy clear");
      }
      return;
    }
    try {
      if (await store.setWhile(nameOf(key), text, SESSION, under.mark)) await bound(store, now);
    } catch {
      // A write the store could not make leaves the page to the server, as before.
    }
  }).catch(() => {});
  if (retry) void retryPageCopyClears(open);
}

async function bound(store: PageCopyStore, now: number): Promise<void> {
  const names = (await store.keys()).filter((name) => name.startsWith(PREFIX));
  if (names.length <= MAX_PAGES) return;
  const aged = await Promise.all(
    names.map(async (name) => {
      let at = 0;
      try {
        at = parse(await strictGet(store, name))?.at ?? 0;
      } catch {
        // Unreadable entry ages out first; its removal failure is recorded below if the delete fails too.
        at = 0;
      }
      return { name, at };
    }),
  );
  aged.sort((a, b) => b.at - a.at);
  const failed: string[] = [];
  for (const [index, each] of aged.entries()) {
    if (index < MAX_PAGES && !(now - each.at > MAX_AGE_MS)) continue;
    try {
      await store.remove(each.name);
    } catch {
      failed.push(each.name);
    }
  }
  if (failed.length > 0) await oweKeysInQueue(store, failed, "page-copy eviction");
}
