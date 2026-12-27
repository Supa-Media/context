/**
 * The workspace views' chunk once it is here (`prefetchWorkspaceViews.ts`), so a view opened after that is drawn in the
 * same frame. Through `import()` alone even a chunk already downloaded answers a moment later, and that moment is an
 * empty page (SUPA-430).
 */

type WorkspaceViews = typeof import("./workspaceViews");

let here: WorkspaceViews | null = null;

export function workspaceViewsArrived(views: WorkspaceViews): WorkspaceViews {
  here = views;
  return views;
}

export const workspaceViewsNow = (): WorkspaceViews | null => here;
