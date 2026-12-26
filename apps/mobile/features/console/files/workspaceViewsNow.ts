/**
 * The workspace views' chunk once it is here (`prefetchWorkspaceViews.ts`), so a view opened after that is drawn in the
 * same frame. Through `import()` alone even a chunk already downloaded answers a moment later, and that moment is an
 * empty page (SUPA-430).
 */

type WorkspaceViews = typeof import("./workspaceViews");

let here: WorkspaceViews | null = null;
let allowed = false;

/** `app.no-empty-frame`, as `usePrefetchWorkspaceViews` hears it: off until the person's flags are known. */
export const NO_EMPTY_FRAME_FLAG = "app.no-empty-frame";
export function drawArrivedViewsAtOnce(on: boolean): void {
  allowed = on;
}

export function workspaceViewsArrived(views: WorkspaceViews): WorkspaceViews {
  here = views;
  return views;
}

/** Whether a view may be drawn at once: for a build that carries its views whole, as the phone apps do. */
export const drawsArrivedViewsAtOnce = (): boolean => allowed;

export const workspaceViewsNow = (): WorkspaceViews | null => (allowed ? here : null);
