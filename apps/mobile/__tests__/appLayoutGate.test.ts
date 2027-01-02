/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConvexError } from "convex/values";

// React only treats `act` as authoritative when this is set, and warns loudly on
// every call when it is not. Setting it keeps the suite's output readable and
// makes an update outside `act` a signal rather than background noise.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** jsdom's own, put back after a test has taken it away. */
const realLocation = window.location;

/**
 * The `(app)` gate, on a cold start.
 *
 * ## The crash this exists to prevent
 *
 * `AppLayout` asked for `listMyWorkspaces` unconditionally, above both the
 * "wait" and the "redirect" auth gates, on the reasoning that a subscription
 * nobody reads is harmless. It is not harmless: `listMyWorkspaces` calls
 * `requireAuth` and **throws** `NOT_AUTHENTICATED` for a client with no
 * identity, and Convex's `useQuery` re-throws a failed query *during render*.
 *
 * On a cold start the socket is live before the token has come back out of
 * SecureStore, so that subscription goes out unauthenticated and the error
 * lands in the render phase of the very layout that was about to redirect to
 * `/login`. There is no ErrorBoundary anywhere above it — not in `app/`, not in
 * `features/` — so the user gets expo-router's crash screen instead of the
 * sign-in page. The whole thing is invisible to a pure route-rule test, because
 * `resolveProtectedRoute` was always returning the right answer; the crash
 * happened before anybody could act on it.
 *
 * ## Why this file mocks what it mocks
 *
 * `useConvexAuth` reads a context only `ConvexProviderWithAuth` provides and
 * throws without one, so it is stubbed to whatever state the test is standing
 * in. `expo-router` is stubbed because a real router is not the thing under
 * test — where the layout decides to send you is. React Native itself needs no
 * stub: `jest.config.js` maps it to `react-native-web`.
 */

// `mock`-prefixed so `jest.mock`'s hoisted factories may close over them: the
// factory runs before the module body, and Jest only permits that for names it
// can see are deliberate.
let mockAuthState = { isLoading: true, isAuthenticated: false };
let mockPathname = "/console";
/**
 * The href including the query, which is what expo-router's own
 * `usePathname` deliberately throws away (`/acme?foo=bar` -> `/acme`).
 * Defaulted to the pathname so a test that does not care sets one thing.
 */
let mockHref: string | null = null;

jest.mock("expo-router", () => {
  const { createElement: h } = require("react") as typeof import("react");
  return {
    Redirect: ({ href }: { href: string }) =>
      h("div", { "data-testid": "redirect", "data-href": href }),
    Stack: () => h("div", { "data-testid": "stack" }),
    usePathname: () => mockPathname,
    useUnstableGlobalHref: () => mockHref ?? mockPathname,
    // The recording pill navigates to the meeting it is showing, so it asks for
    // a router on every render — including the ones where it draws nothing.
    useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  };
});

/*
  The layout mounts the persistent recording pill beside its `Stack` — one bar for
  the whole section, because a recording has to be visible from wherever
  somebody is. That needs the safe-area inset, and `useSafeAreaInsets` throws
  without a provider it is not this test's business to mount: the gate is what is
  under test, and a notched phone is `safeArea.test.ts`'s subject. Same numbers
  as that file uses, so the two do not describe different phones.
*/
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

jest.mock("convex/react", () => {
  const actual = jest.requireActual("convex/react") as Record<string, unknown>;
  return { ...actual, useConvexAuth: () => mockAuthState };
});

// What the layout hands it; what it does with that is `endedSession.test.ts`'s.
let mockRefused: boolean | null = null;
jest.mock("../features/auth/EndedSession", () => ({
  EndedSession: ({ refused }: { refused: boolean }) => {
    mockRefused = refused;
    return null;
  },
}));

let mockCalendar = false;
const mockShellOff: boolean[] = [];
jest.mock("../features/meetings/shellCalendar", () => ({
  ...(jest.requireActual("../features/meetings/shellCalendar") as object),
  setShellMeetingsOff: (off: boolean) => void mockShellOff.push(off),
}));
jest.mock("../features/meetings/scheduled", () => ({
  ...(jest.requireActual("../features/meetings/scheduled") as object),
  useScheduledMeetingsSource: ({ enabled }: { enabled: boolean }) => void (mockCalendar = enabled),
}));

// Imported after the mocks, which is what `jest.mock`'s hoisting is for.
/* eslint-disable @typescript-eslint/no-var-requires */
const { ConvexProvider } = require("convex/react") as typeof import("convex/react");
const AppLayout = (require("../app/(app)/_layout") as { default: () => unknown })
  .default as () => never;

/**
 * A client whose every query throws, the way an unauthenticated one does.
 *
 * `NOT_AUTHENTICATED` is what `requireAuth` raises. Convex's queries observer
 * catches a throw out of `localQueryResult` and hands the `Error` back as the
 * result, and `useQuery` then re-throws it during render — so a fake that
 * throws here reproduces the real crash exactly.
 */
function unauthenticatedClient() {
  let subscriptions = 0;
  const client = {
    watchQuery: () => {
      subscriptions++;
      return {
        localQueryResult: () => {
          throw new ConvexError({
            code: "NOT_AUTHENTICATED",
            message: "You must be signed in.",
          });
        },
        onUpdate: () => () => {},
        journal: () => undefined,
      };
    },
    watchPaginatedQuery: () => ({
      localQueryResult: () => undefined,
      onUpdate: () => () => {},
      journal: () => undefined,
    }),
    mutation: async () => undefined,
    action: async () => undefined,
    connectionState: () => ({ isWebSocketConnected: true }),
  };
  return { client: client as never, subscriptions: () => subscriptions };
}

/** A client that answers `listMyWorkspaces` normally. */
function signedInClient(workspaces: unknown[]) {
  const client = {
    watchQuery: () => ({
      localQueryResult: () => workspaces,
      onUpdate: () => () => {},
      journal: () => undefined,
    }),
    watchPaginatedQuery: () => ({
      localQueryResult: () => undefined,
      onUpdate: () => () => {},
      journal: () => undefined,
    }),
    mutation: async () => undefined,
    action: async () => undefined,
    connectionState: () => ({ isWebSocketConnected: true }),
  };
  return client as never;
}

/**
 * Run the next render as a platform with no browser URL — which is React
 * Native, where `window` exists and `window.location` does not.
 *
 * Restored in `afterEach` rather than by each caller, so a test that throws
 * cannot leave the rest of the file running against a location-less window.
 */
let locationHidden = false;
function withoutBrowserLocation(): void {
  locationHidden = true;
  Object.defineProperty(window, "location", { value: undefined, configurable: true });
}

afterEach(() => {
  if (locationHidden) {
    locationHidden = false;
    Object.defineProperty(window, "location", { value: realLocation, configurable: true });
  }
  // The gate reads the document's URL now, so a test that set one must not
  // leave it standing for the next.
  window.history.replaceState({}, "", "/");
  mockHref = null;
});

function render(client: never): { html: string; error: Error | null } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, {
    onUncaughtError: () => {},
    onCaughtError: () => {},
  });

  let error: Error | null = null;
  try {
    act(() => {
      root.render(createElement(ConvexProvider, { client }, createElement(AppLayout)));
    });
  } catch (thrown) {
    error = thrown as Error;
  }
  const html = container.innerHTML;
  try {
    act(() => root.unmount());
  } catch {
    // A root that already failed cannot always be unmounted cleanly.
  }
  container.remove();
  return { html, error };
}

describe("the (app) gate on a cold start", () => {
  test("does not subscribe while the stored token is still being restored", () => {
    mockAuthState = { isLoading: true, isAuthenticated: false };
    const { client, subscriptions } = unauthenticatedClient();

    const { error } = render(client);

    expect(error).toBeNull();
    // Not merely "did not crash": nothing was asked for at all. The socket is
    // live at this point, so a subscription here is a real request from a
    // client that has no identity yet.
    expect(subscriptions()).toBe(0);
  });

  test("redirects a signed-out visitor to sign in instead of crashing", () => {
    mockAuthState = { isLoading: false, isAuthenticated: false };
    // A bare `/login`, because the console is where a bare `/login` already
    // lands — `loginHref` says so — and there is nothing here worth carrying.
    window.history.replaceState({}, "", "/console");
    const { client, subscriptions } = unauthenticatedClient();

    const { html, error } = render(client);

    expect(error).toBeNull();
    expect(html).toContain('data-href="/login"');
    expect(subscriptions()).toBe(0);
  });

  test("carries the whole link, query included, into the sign-in it triggers", () => {
    /**
     * **A team link survived sign-in as the context and not the note.**
     *
     * `teamShareLink` hands somebody
     * `/console/@nora?note=3-resources/…md`, and the note is the entire
     * reason that URL exists rather than `/console/@nora`. Following one
     * without a session on that device — a link sent to a colleague, opened
     * on a phone — went to `/login?next=/console/@nora`, and they arrived
     * after signing in at the context's empty "choose a note" screen with no
     * way of knowing which note they had been sent.
     *
     * The cause was one hook: this gate passed `usePathname()`, and expo-router
     * documents that as returning the location **without search parameters**.
     * `safeNextRoute` was never the problem — it passes a query through
     * untouched — so nothing about the redirect rule was wrong, and no test of
     * it could have seen this.
     */
    mockAuthState = { isLoading: false, isAuthenticated: false };
    mockPathname = "/console/@nora";
    mockHref = "/console/@nora?note=3-resources/engineering/note.md";
    // The native half: React Native has a `window` and no `window.location`,
    // so the router's answer is all there is. jsdom always has one, so it is
    // taken away rather than assumed absent.
    withoutBrowserLocation();
    const { client } = unauthenticatedClient();

    const { html, error } = render(client);

    expect(error).toBeNull();
    expect(html).toContain(
      `data-href="/login?next=${encodeURIComponent(mockHref)}"`,
    );
  });

  test("reads the browser's real URL, not the router's reconstruction of it", () => {
    /**
     * **The live failure, with its measured values.**
     *
     * Following
     * `/console/@nora?note=3-resources%2Fengineering%2Fshipping-an-expo-app-safely.md`
     * signed out landed, after signing in, on `/console/@nora?slug=%40nora` —
     * the note gone and the `[slug]` path param re-emitted as a query
     * parameter.
     *
     * The cause is that `useUnstableGlobalHref` re-serializes a URL from React
     * Navigation's state rather than reading one, and this gate is the case
     * expo-router's own `routeInfo.ts` warns about: returning a `<Redirect>`
     * instead of a `<Stack>` means the tree below `(app)` never renders, so
     * the state is incomplete and the reconstruction is wrong in both
     * directions at once.
     *
     * So the mock returns that exact wrong value while the document holds the
     * real one. Passing means the gate ignored the reconstruction.
     */
    mockAuthState = { isLoading: false, isAuthenticated: false };
    const link = "/console/@nora?note=3-resources%2Fengineering%2Fshipping-an-expo-app-safely.md";
    window.history.replaceState({}, "", link);
    mockPathname = "/console/@nora";
    mockHref = "/console/@nora?slug=%40nora";
    const { client } = unauthenticatedClient();

    const { html, error } = render(client);

    expect(error).toBeNull();
    expect(html).toContain(`data-href="/login?next=${encodeURIComponent(link)}"`);
    // And not merely "carries the note": the wrong reconstruction must not
    // reach the URL at all, or a later change could satisfy the line above by
    // sending both.
    expect(html).not.toContain("slug");
  });

  test("an href that is not a rooted path is refused, not followed", () => {
    // `useUnstableGlobalHref` is expo-router's own private hook and its doc
    // comment says it "may change in the future to include the hostname". If
    // it ever does, `safeNextRoute` refuses it for not being rooted and this
    // gate falls back to a bare `/login` — which is exactly what it did before
    // the query was carried at all. The failure direction is the safe one, and
    // it is asserted rather than assumed.
    mockAuthState = { isLoading: false, isAuthenticated: false };
    mockPathname = "/console/@nora";
    mockHref = "https://context.lc/console/@nora?note=a.md";
    withoutBrowserLocation();
    const { client } = unauthenticatedClient();

    const { html, error } = render(client);

    expect(error).toBeNull();
    expect(html).toContain('data-href="/login"');
    expect(html).not.toContain("context.lc");
  });

  test("the persistent recording pill is mounted here, and draws nothing when idle", () => {
    /*
      One bar for the whole section — a recording has to be visible from
      wherever somebody is, and a bar mounted inside the meetings navigator is
      visible only on meetings screens. It is here, and this is the only place
      it is: mounting it in both layouts draws two bars over each other on every
      meetings screen, because that layout renders inside this one.

      What is asserted is that it costs this gate nothing while nothing is
      recording: no crash, and not a pixel of chrome over somebody's screen.
      The bar's own behaviour is `meetingsScreens.test.ts`'s.
    */
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console";

    const { html, error } = render(signedInClient([{ workspaceId: "w1", slug: "nora", kind: "personal", role: "owner" }]));
    expect(error).toBeNull();
    expect(html).toContain('data-testid="stack"');
    expect(html).not.toContain("recording-bar");
  });

  test("still reads the context list once there is a session", () => {
    // The skip must not cost the gate its actual job.
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console";

    const empty = render(signedInClient([]));
    expect(empty.error).toBeNull();
    expect(empty.html).toContain('data-href="/welcome"');

    const one = render(signedInClient([{ workspaceId: "w1", slug: "nora", kind: "personal", role: "owner" }]));
    expect(one.error).toBeNull();
    expect(one.html).toContain('data-testid="stack"');
  });
});

/**
 * A client that answers each query by name — `listMyWorkspaces`,
 * `listMyInvitations` and `getStorageBinding` each get their own reply. An
 * `Error` is a refusal: thrown, as the real client does.
 */
function routedClient(answers: Record<string, unknown>) {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const client = {
    watchQuery: (query: never) => ({
      localQueryResult: () => {
        const answer = answers[getFunctionName(query).split(":")[1]!];
        if (answer instanceof Error) throw answer;
        return answer;
      },
      onUpdate: () => () => {},
      journal: () => undefined,
    }),
    watchPaginatedQuery: () => ({
      localQueryResult: () => undefined,
      onUpdate: () => () => {},
      journal: () => undefined,
    }),
    mutation: async () => undefined,
    action: async () => undefined,
    connectionState: () => ({ isWebSocketConnected: true }),
  };
  return client as never;
}

test("a session the server says is over is looked into, and one it answers is left alone", () => {
  mockAuthState = { isLoading: false, isAuthenticated: true };
  mockPathname = "/console";
  const refusal = new ConvexError({ code: "NOT_AUTHENTICATED", message: "Not authenticated" });
  // What each of the layout's reads answers a session that has ended.
  const ended = render(
    routedClient({
      listMyWorkspaces: refusal,
      listMyInvitations: refusal,
      myMessageReads: null,
      myDomainWorkspaces: [],
      mySetup: null,
      myFlags: [],
    }),
  );
  expect(ended.error).toBeNull();
  expect(ended.html).toContain('data-testid="stack"');
  expect(mockRefused).toBe(true);

  render(signedInClient([{ workspaceId: "w1", slug: "nora", kind: "personal", role: "owner" }]));
  expect(mockRefused).toBe(false);
});

test("today's calendar is read for Join only where the person's own workspace has Meetings on, and the Mac app is told", async () => {
  const { forgetMeetingsOff, sayMeetingsOff, useMeetingsOff } = require("../features/meetings/switchedOff") as typeof import("../features/meetings/switchedOff");
  mockAuthState = { isLoading: false, isAuthenticated: true };
  mockPathname = "/console";
  mockShellOff.length = 0;
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(function Reads() { useMeetingsOff(); return null; })));
  const nora = () => signedInClient([{ workspaceId: "w1", slug: "nora", kind: "personal", role: "owner" }]);
  render(nora());
  expect(mockCalendar).toBe(true);
  act(() => sayMeetingsOff("w2", "shared"));
  render(nora());
  expect(mockCalendar).toBe(true);
  act(() => sayMeetingsOff("w1", "own"));
  render(nora());
  expect(mockCalendar).toBe(false);
  expect(mockShellOff).toEqual([false, false, true]);
  // Signed out, nothing is said: the Mac app keeps what it knows until somebody signs in.
  mockAuthState = { isLoading: false, isAuthenticated: false };
  render(nora());
  expect(mockShellOff).toHaveLength(3);
  act(() => { sayMeetingsOff("w1", null); sayMeetingsOff("w2", null); root.unmount(); });
  forgetMeetingsOff();
});

describe("an unfinished setup, at sign-in", () => {
  const { markResumeAsked, resetResumeAsked } =
    require("../features/onboarding/resume") as typeof import("../features/onboarding/resume");
  const OWNER = [{ workspaceId: "ws_mine", slug: "nora", kind: "personal", role: "owner" }];

  afterEach(() => {
    resetResumeAsked();
    window.localStorage.clear();
  });

  test("an owner with no storage is sent back to it — once", () => {
    resetResumeAsked();
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console";
    const client = routedClient({
      listMyWorkspaces: OWNER,
      listMyInvitations: [],
      myMessageReads: [],
      getStorageBinding: null,
    });
    // Held across re-renders: a subscription tick before the navigation runs
    // must not swap the redirect back out for the console.
    expect(render(client).html).toContain('data-href="/welcome?resume=storage"');
    expect(render(client).html).toContain('data-href="/welcome?resume=storage"');
    // `/welcome` records it once shown; "I'll do this later" lands back here.
    markResumeAsked();
    expect(render(client).html).toContain('data-testid="stack"');
  });

  test("asked on another device this week: not asked again here", () => {
    resetResumeAsked();
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console";
    const html = render(
      routedClient({
        listMyWorkspaces: OWNER,
        listMyInvitations: [],
        myMessageReads: [
          { message: "resume-storage", workspaceId: null, variant: null, seenAt: Date.now() - 60_000 },
        ],
        getStorageBinding: null,
      }),
    ).html;
    expect(html).toContain('data-testid="stack"');
    expect(html).not.toContain("resume=storage");
  });

  test("not sent anywhere before the account has said whether it was asked", () => {
    resetResumeAsked();
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console";
    const html = render(
      routedClient({ listMyWorkspaces: OWNER, listMyInvitations: [], getStorageBinding: null }),
    ).html;
    expect(html).not.toContain("resume=storage");
  });

  test("an owner with storage is left alone", () => {
    resetResumeAsked();
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console";
    const html = render(
      routedClient({
        listMyWorkspaces: OWNER,
        listMyInvitations: [],
        getStorageBinding: { status: "connected" },
      }),
    ).html;
    expect(html).toContain('data-testid="stack"');
    expect(html).not.toContain("resume=storage");
  });

  test("a followed link is followed, not redirected", () => {
    resetResumeAsked();
    mockAuthState = { isLoading: false, isAuthenticated: true };
    mockPathname = "/console/@nora";
    const html = render(
      routedClient({ listMyWorkspaces: OWNER, listMyInvitations: [], getStorageBinding: null }),
    ).html;
    expect(html).toContain('data-testid="stack"');
  });
});
