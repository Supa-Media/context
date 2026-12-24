import type { KeyValueStore } from "./memory";

/** The store opened pages are kept in, shared by every tab of the browser. */
export interface PageCopyStore extends KeyValueStore {
  /**
   * Write `key` only while `guard` still holds `expected` (null: holds nothing), checked and written in one step that
   * no other tab's write can land inside. False where it held something else, and nothing was written.
   */
  setWhile(key: string, value: string, guard: string, expected: string | null): Promise<boolean>;
}

/**
 * Where opened folder pages are kept across a reload: nowhere, in the apps. They keep a mirror of the workspace
 * (`mirrorStore.ts`), and a page is drawn from that. The browser's half is `pageCopyStore.web.ts`.
 */
export function openPageCopyStore(): Promise<PageCopyStore | null> {
  return Promise.resolve(null);
}
