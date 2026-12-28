/**
 * What the page-picture browser hands the app's `/render` page (`infra/site-shots/src/appShot.ts`): a one-time pass
 * and the console page to show once signed in. It arrives as `window.__CONTEXT_RENDER__`, set by the browser before
 * the app's first script runs and only on the app's own origin, never in the address.
 *
 * The page answers on `window.__contextRender`: its `state` (`signing-in`, `signed-in`, then `shown` once the asked-for
 * page has loaded signed in, or `refused`), and `signOut`, which the browser calls after the picture.
 *
 * `/render` goes on to the page by a real page load, not the router: a client-side jump made while the tree is still
 * being built drops the address's query (`features/auth/landing.ts` measured it), and every picture came out as the
 * workspace's front page. The browser sets the same marker on the new page, which is how that page knows to answer.
 */

export const RENDER_PASS_PROVIDER = "render-pass";
/** The console, and Agent Mail and the Organization app over it. */
const OURS = /^\/(?:console|mail|org)\//;
const PASS_SHAPE = /^[0-9a-f]{64}$/;

export interface RenderPass {
  pass: string;
  to: string;
}

export type RenderState = "signing-in" | "signed-in" | "shown" | "refused";

/** A console path on this origin, or null: the browser built it, and it still may not lead anywhere else. */
export function consolePath(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2_000) return null;
  if (!OURS.test(value) || value.includes("\\") || [...value].some((ch) => ch.charCodeAt(0) < 0x20)) return null;
  return value;
}

/** The pass the browser left, taken off the window so it is read once. */
export function takeRenderPass(scope: { __CONTEXT_RENDER__?: unknown } | undefined): RenderPass | null {
  if (scope === undefined) return null;
  const raw = scope.__CONTEXT_RENDER__ as { pass?: unknown; to?: unknown } | undefined;
  try {
    delete scope.__CONTEXT_RENDER__;
  } catch {
    scope.__CONTEXT_RENDER__ = undefined;
  }
  if (!raw || typeof raw !== "object") return null;
  const to = consolePath(raw.to);
  if (typeof raw.pass !== "string" || !PASS_SHAPE.test(raw.pass) || to === null) return null;
  return { pass: raw.pass, to };
}

/**
 * Whether this page is the one the page-picture browser went on to: the browser's marker is on it, it is a console
 * page, the session is in, and nothing has answered yet. A person's own browser never carries the marker.
 */
export function isRenderLanding(
  scope: { __CONTEXT_RENDER__?: unknown; __contextRender?: unknown } | undefined,
  pathname: string,
  signedIn: boolean,
): boolean {
  if (scope === undefined || !signedIn || scope.__contextRender !== undefined) return false;
  if (!OURS.test(pathname)) return false;
  const raw = scope.__CONTEXT_RENDER__ as { to?: unknown } | undefined;
  return !!raw && typeof raw === "object" && consolePath(raw.to) !== null;
}
