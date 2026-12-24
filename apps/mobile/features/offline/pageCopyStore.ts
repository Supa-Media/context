import type { KeyValueStore } from "./memory";

/**
 * Where opened folder pages are kept across a reload: nowhere, in the apps. They keep a mirror of the workspace
 * (`mirrorStore.ts`), and a page is drawn from that. The browser's half is `pageCopyStore.web.ts`.
 */
export function openPageCopyStore(): Promise<KeyValueStore | null> {
  return Promise.resolve(null);
}
