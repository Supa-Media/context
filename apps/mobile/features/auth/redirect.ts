/**
 * Where a session is allowed to be.
 *
 * Kept as pure functions rather than inline `if`s in the layouts so the rules
 * — including the one that stops a crafted `?next=` from bouncing a signed-in
 * user off-site — are testable without mounting a router.
 */

export const LANDING_ROUTE = "/";
export const LOGIN_ROUTE = "/login";
export const CONSOLE_ROUTE = "/console";
export const AUTHORIZE_ROUTE = "/authorize";
export const INVITE_ROUTE = "/invite";

/**
 * Send someone to sign in and bring them back to where they were.
 *
 * Two callers genuinely need it, and both for the same reason: the URL carries
 * something that exists nowhere else, so dropping it strands the person rather
 * than merely inconveniencing them. An AI client sent the browser to
 * `/authorize?request_id=…` and its OAuth attempt has nothing to retry
 * without that id; an invitation link carries a token no rail entry can
 * reproduce. Anywhere else — the console's own panes — a bare `/login` is
 * still the right answer, and passing nothing produces exactly that.
 *
 * The target is narrowed by `safeNextRoute` on the way in as well as on the way
 * out, so a link that would leave the app never even survives being built.
 */
export function loginHref(next?: string | null): string {
  const target = safeNextRoute(next);
  if (target === CONSOLE_ROUTE) return LOGIN_ROUTE;
  return `${LOGIN_ROUTE}?next=${encodeURIComponent(target)}`;
}

/** `/authorize?request_id=…` for a given parked request. */
export function authorizeHref(requestId: string): string {
  return `${AUTHORIZE_ROUTE}?request_id=${encodeURIComponent(requestId)}`;
}

/**
 * `/invite/<token>` for an invitation somebody was emailed.
 *
 * The token is a path segment rather than a query parameter because this URL
 * is the one thing in the product a stranger sees before they have an account,
 * and a path reads as a place while `?token=` reads as machinery.
 */
export function inviteHref(token: string): string {
  return `${INVITE_ROUTE}/${encodeURIComponent(token)}`;
}

/**
 * Is this URL the invitation flow — the bare list or a specific token?
 *
 * Matched the same way `isWelcomePath` matches: query and hash are not part of
 * the answer, and `/invitations` is not `/invite`.
 */
export function isInvitePath(pathname: string): boolean {
  const trimmed = pathname.split("?")[0]!.split("#")[0]!.replace(/\/+$/, "");
  return trimmed === INVITE_ROUTE || trimmed.startsWith(`${INVITE_ROUTE}/`);
}

export interface AuthState {
  /** True until @convex-dev/auth has finished restoring the stored token. */
  isLoading: boolean;
  isAuthenticated: boolean;
}

export type RouteDecision =
  /** Auth is still resolving — render nothing rather than flashing a screen. */
  | { action: "wait" }
  | { action: "render" }
  | { action: "redirect"; href: string };

/**
 * The `(app)` group. Anything under it needs a session; without one we send the
 * visitor to sign in.
 *
 * ## Why `attempted` exists now, having deliberately not existed before
 *
 * This used to drop the attempted URL on the floor, on the reasoning that the
 * console's panes are all reachable from its rail once you land, so a redirect
 * parameter would be an open-redirect surface bought for nothing. That
 * reasoning was right about the console and is wrong about a link somebody was
 * emailed: an invitation URL carries a token that exists nowhere else, and a
 * rail has no entry for a context you have not accepted yet. It is the second
 * thing, after `/authorize`, that cannot be recovered by clicking around.
 *
 * The surface is the same one `/authorize` already relies on and no wider:
 * `loginHref` narrows through `safeNextRoute` on the way out and
 * `resolveAuthRoute` narrows again on the way back, so a target that would
 * leave the app never survives being built, let alone followed. Passing
 * nothing still produces a bare `/login`, which is every caller that has no
 * particular place to return to.
 *
 * ## `rememberedSession`, and why waiting is not the safe answer offline
 *
 * `isLoading` is not "the token is being read off the device" — that part is
 * local. It is "the socket has not come back yet", because `@convex-dev/auth`
 * only calls a session authenticated once the server has said so. With no
 * network that never happens, so `wait` never ends, and this gate renders
 * `null` for as long as the app is open. A relaunch on a train is therefore an
 * app that will not start, on a device holding a complete offline copy of the
 * notes somebody wanted to read.
 *
 * `rememberedSession` is the caller's answer to "is there a session on this
 * device that got far enough to write its context list down", and it is only
 * ever consulted while the server has not answered **and** the device says it
 * is offline. It cannot manufacture reach: sign-out clears that list with
 * everything else in `features/offline`, so a signed-out device remembers
 * nothing and this returns `wait` exactly as it does today.
 *
 * What it deliberately does *not* do is claim the session is authenticated.
 * The decision is `render`, and `isAuthenticated` is still false — the layout
 * keeps its subscriptions off the same boolean it always did, so nothing here
 * subscribes on behalf of an identity the server has not confirmed. This gate
 * decides whether a person sees their app, and the server decides what it may
 * contain.
 */
export function resolveProtectedRoute(
  state: AuthState,
  attempted?: string | null,
  rememberedSession = false,
): RouteDecision {
  if (state.isLoading) return rememberedSession ? { action: "render" } : { action: "wait" };
  if (!state.isAuthenticated) return { action: "redirect", href: loginHref(attempted) };
  return { action: "render" };
}

/**
 * The `(auth)` group. A signed-in visitor has no business on the sign-in
 * screen; bounce them to the console, or to `next` when it is safe.
 */
/**
 * `/`, which is two different places depending on what you are holding.
 *
 * On the web it is the landing page and stays the landing page, signed in or
 * not: it is the product's front door, and the CTA changes rather than the page
 * redirecting out from under somebody who deliberately navigated there.
 *
 * **On a phone it is nothing of the sort.** A native app that opens on "Create
 * your workspace / Read the architecture / Also on your phone: iOS · Android" is
 * pitching the app to somebody who has already installed it, and offering them
 * a download link for the thing they are looking at. There is no front door to
 * be at on a device you had to install this from a store to reach — so `/` is
 * the console, or sign-in when there is no session.
 *
 * It sends people to `/console` rather than to a context, because
 * `app/(app)/(workspace)/console/index.tsx` already owns "which context does this account
 * open on" and answers it from the rail's own order. Deciding it twice is how
 * the two answers come to disagree.
 *
 * `rememberedSession` is the same escape `resolveProtectedRoute` takes, and
 * this gate needs it for the same reason: every native launch lands here
 * first, so a bare `wait` in front of the console's own gate made that one
 * unreachable from a cold start. Offline, `isLoading` never ends, and `/`
 * rendered `null` — a blank ground — for as long as the app was open. The
 * console's gate still decides what renders; this only stops standing in
 * front of it.
 */
export function resolveRootRoute(
  state: AuthState,
  web: boolean,
  rememberedSession = false,
): RouteDecision {
  if (web) return { action: "render" };
  if (state.isLoading) {
    return rememberedSession ? { action: "redirect", href: CONSOLE_ROUTE } : { action: "wait" };
  }
  return { action: "redirect", href: state.isAuthenticated ? CONSOLE_ROUTE : LOGIN_ROUTE };
}

export function resolveAuthRoute(state: AuthState, next?: string): RouteDecision {
  if (state.isLoading) return { action: "wait" };
  if (!state.isAuthenticated) return { action: "render" };
  return { action: "redirect", href: safeNextRoute(next) };
}

/**
 * Narrows a caller-supplied redirect target to a same-origin path.
 *
 * Anything that could leave the app — an absolute URL, a protocol-relative
 * `//evil.example`, a `javascript:` payload, a backslash that some parsers
 * normalise to a slash — falls back to the console. This repository is public
 * and the sign-in flow is the highest-value place to plant an open redirect.
 */
export function safeNextRoute(next: string | undefined | null): string {
  if (typeof next !== "string") return CONSOLE_ROUTE;

  const trimmed = next.trim();
  if (trimmed.length === 0) return CONSOLE_ROUTE;
  // Must be a rooted path…
  if (!trimmed.startsWith("/")) return CONSOLE_ROUTE;
  // …but not a protocol-relative URL, nor one disguised with backslashes.
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return CONSOLE_ROUTE;
  if (trimmed.includes("\\")) return CONSOLE_ROUTE;
  // No control characters (a `\n` can smuggle a second header or split a URL).
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return CONSOLE_ROUTE;

  return trimmed;
}

/** Just enough of `window.location` to name the URL that is on screen. */
export interface BrowserLocation {
  pathname?: string | null;
  search?: string | null;
}

/**
 * The URL somebody actually followed, for `/login?next=…`.
 *
 * ## Why this is not expo-router's own hook
 *
 * `useUnstableGlobalHref` does not read the URL. It **re-serializes** one from
 * React Navigation's state — and that state is incomplete precisely here.
 * `routeInfo.ts` says so in its own words: "If React Navigation didn't render
 * the entire tree (e.g it was interrupted in a layout) then the state maybe
 * incomplete." The `(app)` gate *is* that interruption: refusing a signed-out
 * visitor means returning a `<Redirect>` instead of its `<Stack>`, so nothing
 * below the group ever renders, and the rest of the route is left sitting in
 * `params.screen` / `params.params` rather than as routes.
 *
 * Measured on the live site, following
 * `/console/@seyi?note=3-resources%2Fengineering%2Fshipping-an-expo-app-safely.md`
 * signed out: the reconstruction came back as `/console/@seyi?slug=%40seyi`.
 * Both halves are wrong in the same breath — the `note` the link exists for is
 * **gone**, and `[slug]`, which belongs in the path, is re-emitted as a query
 * parameter because the interrupted state never classified it as one.
 *
 * So this is not a bug to route around; it is the documented limit of a hook
 * whose name says `unstable`. A gate that reads a reconstruction is asking the
 * router what it *would* render. What is wanted is what the person clicked.
 *
 * ## What it reads instead
 *
 * `window.location`, which on the web is the document's real URL: not derived
 * from anything, unable to drop a query parameter, and unable to invent one.
 * React Native has a `window` and no `window.location`, so native falls back to
 * the router's answer — the same fallback `shouldHandleCodeHere` already makes,
 * and the narrower case, since a native deep link has no browser URL to read.
 */
export function attemptedHrefFrom(
  browser: BrowserLocation | null | undefined,
  routerHref: string,
  recoverLostConsolePath = false,
): string {
  const pathname = browser?.pathname;
  // A rooted pathname is the whole test for "there is a real URL here".
  // Anything else — no window, React Native's location-less window, a host
  // that hands back an empty string — is not a URL and must not be dressed up
  // as one; `safeNextRoute` would then narrow it to the console, and the note
  // would be lost the quiet way rather than the loud one.
  if (typeof pathname !== "string" || !pathname.startsWith("/")) return routerHref;
  // The document is only ahead of the router on a cold load. A click inside
  // the app is the other way round: expo-router renders the new route before
  // it writes the address bar, so this gate reads the page somebody is
  // *leaving*. Following the homepage's `/workspace/new` link signed out sent
  // `/login?next=/` and signed them in back onto the homepage (the owner's
  // report of 2026-09-27). The router's path is right even where its query is
  // not, so a document that names a different path is stale, not truer.
  // The exception is a session that ends on a note (SUPA-443): the router then
  // rebuilds `/?slug=…`, which is no page anybody was on.
  const lost = recoverLostConsolePath && isLostConsoleRoute(pathname, routerHref);
  if (!lost && !samePath(pathname, routerHref)) return routerHref;
  const search = typeof browser?.search === "string" ? browser.search : "";
  return `${pathname}${search}`;
}

/**
 * Whether the router put a console page's `[slug]` on `/` as a query, for the
 * same workspace the address bar is in. The home page takes no `slug`, so no
 * click inside the app looks like this.
 */
function isLostConsoleRoute(pathname: string, routerHref: string): boolean {
  const [path, query = ""] = routerHref.split("#")[0]!.split("?");
  const slug = new URLSearchParams(query).get("slug");
  if (path !== "/" || !slug) return false;
  const [, area, workspace = ""] = pathname.split("/");
  // Clean addresses drop the `@`, and either side may carry it encoded.
  const bare = (name: string) => name.replace(/^(@|%40)/i, "");
  return area === "console" && bare(workspace) === bare(slug);
}

/** Whether two hrefs name the same path, ignoring query, hash, encoding and a trailing slash. */
function samePath(a: string, b: string): boolean {
  const path = (href: string) => {
    const raw = href.split("#")[0]!.split("?")[0]!;
    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      // A malformed escape compares as written.
    }
    return decoded.length > 1 ? decoded.replace(/\/+$/, "") : decoded;
  };
  return path(a) === path(b);
}
