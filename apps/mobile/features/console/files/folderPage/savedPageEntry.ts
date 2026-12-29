/**
 * What the first load holds of `savedPage.ts`: the browser session a page is opened in, noted at once, and the way to
 * draw the page's copy. The rest arrives with the folder page that draws it (`../workspaceViews.ts`), so a first load
 * that opens no page carries none of it. The flag is written inline so Metro folds it (`../../../app/lazyView.tsx`).
 */

import { pageCopySession, pageCopySessionVersion } from "../../../offline/pageCopies";
import type { FolderListSource } from "../listBlock/model";
import { baseOf } from "./sourceBase";

const sessions = new WeakMap<FolderListSource, { readonly version: number; readonly session: ReturnType<typeof pageCopySession> }>();

/**
 * The browser session `source` reads in, noted the first time a page of it is opened rather than when one is saved: a
 * tab that has not heard of a sign-out in another would otherwise save under the session after it.
 */
export function sessionOf(source: FolderListSource): ReturnType<typeof pageCopySession> {
  const base = baseOf(source);
  const version = pageCopySessionVersion();
  const held = sessions.get(base);
  if (held !== undefined && held.version === version) return held.session;
  const session = pageCopySession();
  sessions.set(base, { version, session });
  return session;
}

const loadDraw = async (): Promise<typeof import("./savedPage").drawSavedPage> =>
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? (await import("../workspaceViews")).drawSavedPage
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("./savedPage") as typeof import("./savedPage")).drawSavedPage;

/**
 * Draw `folder` from its saved copy, from code in the first load. Best effort: where the chunk can't be fetched nothing
 * is drawn here, and the page itself asks for the same chunk and handles its loss (`../../../app/lazyChunk.ts`).
 */
export async function openSavedPage(source: FolderListSource, folder: string): Promise<void> {
  // Now, not once the chunk lands: another tab may sign out while it is on its way.
  void sessionOf(source);
  const draw = await loadDraw().catch(() => null);
  await draw?.(source, folder);
}
