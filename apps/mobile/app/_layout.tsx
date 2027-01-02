import { clearReturns } from "../features/observability/timing/pagePerformance";
import { Slot, useUnstableGlobalHref } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Text, View } from "react-native";
import { requireOptionalNativeModule } from "expo";
import { trial } from "../features/auth/AccountConnection";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { ErrorBoundary } from "../features/app/ErrorBoundary";
import { Observability } from "../features/observability/Observability";
import { noteNobodySignedIn } from "../features/observability/client";
import { timeConvex } from "../features/observability/timing/requests";
import { RootShellTitleBand } from "../features/app/ShellTitleBandView";
import { holdSplash, releaseSplash } from "../features/app/splash";
import { AccountConnection } from "../features/auth/AccountConnection";
import { shouldHandleCodeHere } from "../features/auth/handleCode";
import { useSignInDevice } from "../features/auth/useSignInDevice";
// Kept before the first link push replaces the URL: where this browser first came from (`firstTouch.ts`).
import "../features/auth/firstTouch";
// Before the router first draws, which is when it starts its record of steps.
import "../features/app/browserSteps";
import { ensureFontsLoaded } from "../features/design/fonts";
import { HoverLabel } from "../features/design/components/HoverLabel";
import { listenForHoverNames } from "../features/design/hoverNames";
import { listenForLinkKeys } from "../features/design/linkKeys";
import { keepAppShellOffline } from "../features/offline/appShell";
import { useColors, useScheme } from "../features/design/theme";
import { useConvex, useConvexAuth } from "convex/react";
import { useEffect, useMemo, useState } from "react";
import { appearanceLoaded } from "../features/design/appearance";
import { useAccountAppearanceSync } from "../features/design/useAccountAppearanceSync";
import { useSpellingSync } from "../features/console/files/spelling/useSpellingSync";
import { SiteRoot } from "../features/site/SiteRoot";
import { EmailProofHost } from "../features/account/EmailProofDialog";
import { AlertTaps } from "../features/notifications/alerts/AlertTaps";
import { RenderLanding } from "../features/renderPage/RenderPassScreen";
import { watchConsoleManifest } from "../features/app/homeScreen";
import { siteHostname } from "../features/site/host";

/** Read once: a page does not change host. */
const SITE_HOSTNAME = siteHostname();

function ConsoleManifest() {
  // Subscribe to query-only changes too. The browser owns the exact address.
  const href = useUnstableGlobalHref();
  useEffect(() => {
    if (typeof document !== "undefined") return watchConsoleManifest(window, href);
  }, [href]);
  return null;
}

/**
 * Root layout for Context.
 *
 * `AccountConnection` provides both the Convex client and auth context
 * (it wraps @convex-dev/auth's ConvexAuthProvider with platform-aware secure
 * token storage). Route groups under `(app)` and `(auth)` handle gating.
 *
 * The Convex URL is passed explicitly from app code: Expo only inlines
 * `EXPO_PUBLIC_*` env vars in app code, NOT inside node_modules (where
 * @supa-media/core lives), so the provider can't read it on its own.
 *
 * `ensureFontsLoaded` is a no-op on native and idempotent on web —
 * `public/index.html` already links the faces, and this covers a host that
 * serves its own shell.
 * It runs during module evaluation rather than in an effect so the stylesheet
 * request starts before the first paint.
 *
 * `ErrorBoundary` sits *inside* the Convex provider and *around* every route,
 * which is the only placement that works: the throws it exists to catch come
 * from `useQuery`, which re-throws a failed query during render, and those
 * hooks live in the route tree below here. Without it a single failed query —
 * an auth blip, a deploy — unmounts the whole app to a blank dark page with no
 * message and no way back. See `features/app/ErrorBoundary.tsx`.
 */
ensureFontsLoaded();
listenForLinkKeys();
listenForHoverNames();

/*
  Before anything renders, and beside the fonts for the same reason: what both
  of these are avoiding is a frame that has already been painted by the time an
  effect could run. `splash.ts` has the account — in short, Expo dismisses the
  launch image when the *bundle* is ready, and the app has nothing to show
  until the *session* is, which is a round trip later.
*/
holdSplash();

/*
  And the app shell, which is neither of the above: it is for the *next* load
  rather than this one.

  At module scope beside them because it costs nothing here — `appShell.web.ts`
  waits for `load` before it registers anything, precisely so it does not take
  network from the bundle or the first round trip on the load somebody is
  actually waiting on. Native is a no-op. See `features/offline/appShell.web.ts`
  for why a browser needs a service worker before any of `features/offline` can
  run at all.
*/
keepAppShellOffline();

function Trial() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const found = ["ExpoSQLite", "ExpoShareIntentModule", "ExpoContacts"].map((name) => name + ":" + (requireOptionalNativeModule(name) !== null));
  return <Text style={{ position: "absolute", top: 60, left: 8, right: 8, fontSize: 11, color: "#a00" }}>{JSON.stringify({ isLoading, isAuthenticated, keychain: trial.keychain, found })}</Text>;
}

export default function RootLayout() {
  return (
    <Observability>
        <KeyboardProvider>
          <SafeAreaProvider>
          {/*
            `shouldHandleCode` keeps ConvexAuthProvider's hands off the `?code=`
            that a storage provider (any /connect/ callback) sends back — left
            to its default, it redeems that foreign code as a login code, gets
            `tokens: null`, and stores the sign-out. See features/auth/handleCode.

            `unsavedChangesWarning={false}` turns off Convex's own reload
            prompt, which asks "Changes you made may not be saved" whenever any
            action is in flight — reads included, and this app reads through
            actions — so it fired on nearly every refresh with nothing unsaved.
            The console owns that question: `useUnsavedGuard` prompts only for
            a conflict or a failed save, and flushes everything else.
          */}
            <AccountConnection
              url={process.env.EXPO_PUBLIC_CONVEX_URL}
              shouldHandleCode={shouldHandleCodeHere}
              unsavedChangesWarning={false}
            >
              <AppGround />
            </AccountConnection>
          </SafeAreaProvider>
        </KeyboardProvider>
    </Observability>
  );
}

/**
 * The ground under every route, and the status bar over it.
 *
 * A component of its own rather than the body of `RootLayout`, because both
 * read the theme and `RootLayout` is what installs the provider — reading it
 * there would work today only because the hooks fall back to the system, and
 * would quietly ignore a user's pinned appearance the moment one exists.
 */
function AppGround() {
  const colors = useColors();
  const scheme = useScheme();
  const client = useConvex();
  // Before any route draws, so its first calls are timed; a client is only ever timed once.
  useMemo(() => timeConvex(client), [client]);
  useAccountAppearanceSync();
  useSignInDevice(); // which device this session signed in from (sign-in alerts, SUPA-5)
  // The note editor's spelling settings and added words, from the account.
  useSpellingSync();

  /*
    The launch image comes down when there is something behind it.

    Here rather than in `(app)/_layout` because that layout is one route group:
    somebody launching to `/login`, to an invitation or to the landing page
    would be left staring at a launch image until the deadline. This sits under
    the Convex provider and above every route, which is the one place that is
    true for all of them. `releaseSplash` is idempotent and the deadline is its
    own backstop, so a session that never resolves is still bounded.
  */
  const { isAuthenticated, isLoading } = useConvexAuth();
  /*
    And the person's Light / Dark choice (Dev2, 2026-10-14). On web it is read
    synchronously before the first render, so this is already settled; on
    native it is one AsyncStorage read, and holding the launch image for it is
    what stops a pinned Light from painting the device's dark first.
  */
  const [appearanceReady, setAppearanceReady] = useState(false);
  useEffect(() => {
    let live = true;
    void appearanceLoaded().then(() => {
      if (live) setAppearanceReady(true);
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (!isLoading && appearanceReady) releaseSplash();
  }, [isLoading, appearanceReady]);

  // An expired or remotely-revoked session has no sign-out button to run its
  // cleanup. Clear vendor identity as soon as Convex resolves that state, so a
  // later account on the same device cannot inherit the previous user's ID.
  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      clearReturns();
      noteNobodySignedIn();
    }
  }, [isAuthenticated, isLoading]);

  return (
    <>
      {/*
        `style` names the colour of the status bar's *content*, so it is the
        opposite of the ground behind it. Derived from the app's own scheme
        rather than expo-status-bar's `"auto"`, which reads the system directly
        and would disagree with the app the moment an appearance can be pinned.
      */}
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      {/* One opaque ground under every route, so nothing flashes the host's. */}
      <View style={{ flex: 1, backgroundColor: colors.ground }}>
        {/*
          Absent everywhere but a Mac inside the desktop shell — see
          `ShellTitleBand`. Above every route rather than inside `(app)` or
          `(auth)` alone, because it has to appear identically on both: the
          shell hosts the sign-in screen before there is a session and the
          console after, and the offline mirror `apps/desktop` serves from
          disk is this same bundle. In normal flow, not `position:
          "absolute"`, so it shifts the route below down rather than floating
          over it — nothing under it for a stray click to land on instead.

          `RootShellTitleBand` rather than the band itself, because a route
          whose own chrome is tall enough to hold the buttons takes the job
          and this stands down for it — the console at a pointer density does,
          the sign-in screen and the phone layout do not. `topChrome.ts` is
          the handshake and the argument for it.
        */}
        <RootShellTitleBand />
        <View testID="performance-route" style={{ flex: 1, minHeight: 0 }}>
          <ErrorBoundary>
            {/*
              A customer's domain gets the site and never the route tree, so
              no console, sign-in or settings screen can render on somebody
              else's origin. See `features/site/SiteRoot.tsx`.
            */}
            {SITE_HOSTNAME !== null ? (
              <SiteRoot hostname={SITE_HOSTNAME} />
            ) : (
              <>
                <ConsoleManifest />
                <Slot />
                {/* "Check it's you" for big changes, from any screen. See `features/account/emailProofGate.ts`. */}
                <EmailProofHost />
                {/* A tapped phone alert opens its thread, signed in or not. Nothing in a browser. */}
                <AlertTaps />
                {/* The page-picture browser's landing page says it is drawn. See `features/renderPage/renderPass.ts`. */}
                <RenderLanding />
                {/* What an icon button does, while the pointer rests on it. See `features/design/hoverNames.ts`. */}
                <HoverLabel />
                <Trial />
              </>
            )}
          </ErrorBoundary>
        </View>
      </View>
    </>
  );
}
