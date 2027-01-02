import { useEffect, useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, Stack, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useConvexAuth, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useColors } from "../../features/design/theme";
import { SpeechContext } from "../../features/voice/phone/speechPort";
import { useLiveSpeech } from "../../features/voice/phone/useAccountSpeech";
import { bindDraftSpeech } from "../../features/voice/messageDictation";
import { FloatingRecordingPill } from "../../features/meetings/host/RecordingPill";
import { StrandedBar } from "../../features/meetings/host/StrandedBar";
import { FeedbackHost } from "../../features/feedback/FeedbackHost";
import { useSignupChannel } from "../../features/auth/useSignupChannel";
import { AlertsHost } from "../../features/notifications/alerts/AlertsHost";
import { MessagesBackupCard } from "../../features/messagesBackup/MessagesBackupCard";
import { EndedSession } from "../../features/auth/EndedSession";
import { PhoneCheckScreen } from "../../features/auth/PhoneCheckScreen";
import { EmailGate } from "../../features/auth/gmailFirst/EmailGate";
import { DomainJoin } from "../../features/auth/DomainJoin";
import { domainJoinFor, type JoinableWorkspace } from "../../features/auth/domainJoin";
import { InvitationNotice } from "../../features/invite/InvitationNotice";
import type { WaitingInvitation } from "../../features/invite/invitationOffer";
import { ToastHost } from "../../features/design/components/Toast";
import { joinedNotice } from "../../features/console/settings/panels/organization";
import { blocksForPhone } from "../../features/auth/phoneCheck";
import { AccountSetupScreen } from "../../features/auth/AccountSetupScreen";
import { setupNeeded, type SetupAnswer } from "../../features/auth/accountSetupModel";
import { MessagesProvider } from "../../features/messages/MessagesProvider";
import { accountAnswer, readsFrom } from "../../features/messages/rules";
import { useMeetingsSetup } from "../../features/meetings/useMeetings";
import { useRecordingsHost } from "../../features/recordings/useRecordingsHost";
import { useKeptDictationNo } from "../../features/voice/dictationAnswer";
import { useScheduledMeetingsSource } from "../../features/meetings/scheduled";
import { setShellMeetingsOff } from "../../features/meetings/shellCalendar";
import { useMeetingsOff } from "../../features/meetings/switchedOff";
import { useOwnSwitchAgain } from "../../features/meetings/useOwnSwitchAgain";
import { useMeetingJoinPreferencesSource } from "../../features/meetings/joinPreferences";
import { useAttemptedHref } from "../../features/auth/attemptedHref";
import { useRememberedContexts } from "../../features/offline/useRememberedContexts";
import { useCardKey } from "../../features/cards/useCardKey";
import { usePrefetchWorkspaceViews } from "../../features/console/files/prefetchWorkspaceViews";
import { BusyPart, STARTING } from "../../features/observability/timing/busy";
import { resolveProtectedRoute } from "../../features/auth/redirect";
import { isNotAuthenticated } from "../../features/share/share";
import { EMPTY_QUERY_SPEC } from "../../features/console/querySpec";
import {
  needsOnboarding,
  standingFrom,
  type WorkspaceStandingRow,
} from "../../features/onboarding/route";
import {
  ownPersonalWorkspace,
  resumeAsked,
  resumeAtLogin,
  sessionEntry,
  type ResumeWorkspaceRow,
} from "../../features/onboarding/resume";

/**
 * Everything under `(app)` needs a session, and an account with nowhere to go
 * needs sending somewhere before any of it means anything.
 *
 * Two gates, in order, both pure functions so they are testable without
 * mounting a router. Auth state comes from `@convex-dev/auth` via
 * `useConvexAuth`; the standing comes from the same `listMyWorkspaces`
 * subscription the console already reads plus `listMyInvitations`, both of
 * which Convex dedupes — this does not add a round trip the app was not
 * already making.
 *
 * ## Why the invitation list is up here at all
 *
 * Because "you have no contexts" and "there is nothing here for you" are not
 * the same sentence, and this layout used to say the first when it meant the
 * second. Somebody who was invited into a context and has not accepted yet has
 * zero workspaces, so the old gate sent them to `/welcome` — and the
 * invitation that brought them to the product in the first place was never
 * shown to them. See `features/onboarding/route.ts` for the full rule.
 *
 * ## The subtlety worth keeping
 *
 * Either query is `undefined` until its first round trip lands, and that is
 * **not** the same as an empty list. `standingFrom` returns `undefined` unless
 * both have landed, and `needsOnboarding` renders rather than redirects while
 * it is unresolved, so a signed-in user with contexts is never thrown into
 * onboarding on a cold load. It also never redirects away from `/welcome` or
 * `/invite` — those screens' own gates own that.
 *
 * ## The recording pill is mounted here, and this is the only place it is
 *
 * A recording has to be visible from wherever somebody is — "a recording
 * session with no visible indicator is a bug, not a mode"
 * (`docs/decisions/meetings.md`) — and one mounted inside the meetings
 * navigator is visible only on meetings screens. Here it is above every route
 * in the section.
 *
 * It costs this layout nothing: the pill renders `null` while nothing is
 * recording, and the recording lives in an external store rather than a
 * provider, so no context is added and no screen has to know the feature
 * exists. It is mounted **after** the `Stack` because later siblings paint over
 * earlier ones — every react-native-web `View` opens a stacking context, so a
 * `zIndex` set inside the stack would mean nothing out here
 * (`docs/decisions/app-and-console.md`).
 *
 * `useRecordingsHost` is here for exactly the same reason, and it was not:
 * it lived in `useMeetingsSetup`, in the meetings navigator, which unmounts the
 * moment somebody leaves that section — so leaving mid-meeting switched
 * transcription off for the rest of it while the pill went on drawing a live
 * timer. A recording that is visible from anywhere has to be *working* from
 * anywhere. See `features/recordings/useRecordingsHost.ts`.
 *
 * ## Why `useQueries` and not two `useQuery` calls
 *
 * This layout used to hold a single `useQuery` guarded by the `"skip"`
 * sentinel, for a reason worth restating: `listMyWorkspaces` calls
 * `requireAuth`, so it **throws** `NOT_AUTHENTICATED` for a client that has no
 * identity yet — and `useQuery` re-throws a failed query *during render*. On a
 * cold start the socket connects before the token comes back out of
 * SecureStore, so the subscription goes out unauthenticated and the error lands
 * in the render phase of the layout that was about to redirect to `/login`.
 * There is no ErrorBoundary above this; the app shows expo-router's crash
 * screen instead of the sign-in page.
 *
 * Adding a second `useQuery` here would double that surface. `useQueries` hands
 * an error back as a *value* instead of throwing it, which is why every other
 * subscribing module in this app uses it — so the empty spec now covers the
 * signed-out case and a failure covers itself. The spec's dependency is a
 * boolean, and `api.…` is reached inside the memo body: see the rule in
 * `features/console/querySpec.ts`, which exists because `api` is a proxy that
 * returns a new object on every access.
 */
export default function AppLayout() {
  const speech = useLiveSpeech();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  /**
   * The attempted URL is carried into `/login?next=…` so a link somebody was
   * sent survives the sign-in it triggers. `safeNextRoute` narrows it on the
   * way out and again on the way back.
   *
   * **The whole href, not the pathname.** `usePathname` documents itself as
   * returning the location *without search parameters*, and the two links in
   * this product that cannot be recovered by clicking around both carry their
   * payload in the query: `/authorize?request_id=…` and, since team links
   * became readable URLs, `/console/@seyi?note=…`. Passing the pathname sent
   * somebody who followed a note link into a context's empty "choose a note"
   * screen, with no way of knowing which note they had been sent — the link
   * worked, and it landed nowhere.
   *
   * **And not expo-router's reconstruction of it either**, which is the second
   * half of the same bug and the more interesting one: this gate is exactly
   * the "interrupted in a layout" case that leaves React Navigation's state
   * incomplete, so what `useUnstableGlobalHref` hands back is not the URL —
   * measured live, it dropped the `note` and re-emitted `[slug]` as a query
   * parameter. See `attemptedHrefFrom` in `features/auth/redirect.ts`.
   */
  const auth = useConvexAuth();
  /*
    Whether this device remembers a session well enough to draw the app while
    the server is out of reach. `useRememberedContexts` answers with the list
    only when it is offline *and* something was written down by a session that
    signed out of nothing — see its header, and `resolveProtectedRoute` for why
    waiting is the wrong answer on a train.
  */
  const rememberedSession = useRememberedContexts(undefined) !== undefined;
  const decision = resolveProtectedRoute(auth, useAttemptedHref(), rememberedSession);
  /*
    **Not `decision.action === "render"`**, which is what this used to read and
    what it can no longer mean. The two were the same value until an offline
    relaunch could render without the server having confirmed anything; they
    are now different questions, and everything below wants the stricter one.

    A subscription opened on an unconfirmed identity is refused — every query
    here goes through `requireAuth` — so the cost of confusing them is a fan of
    failing queries and a meetings client pointed at nobody, for a session that
    is about to be confirmed or about to be sent to `/login` anyway.

    **Both halves, not just `isAuthenticated`.** `isLoading` and
    `isAuthenticated` can be true together — that is the stale-token window
    `authRedirect.test.ts` already pins — and the old expression excluded it
    because `wait` beat `render`. Writing this as `auth.isAuthenticated` alone
    would quietly open every subscription a render earlier than it used to,
    which is a change to a state machine this file has already been bitten by
    and is no part of what the offline gate is for.
  */
  const authed = !auth.isLoading && auth.isAuthenticated;
  useEffect(() => bindDraftSpeech(authed ? speech : null), [authed, speech]);

  // Above the early returns below, like every other hook here: this layout's
  // job is to gate, and a hook that ran only on the happy path would install
  // transcription a render late on a cold start into a running meeting.
  useRecordingsHost(authed);
  // A no to speaking a message that never reached the account goes now.
  useKeptDictationNo(authed);
  /*
    And the setup beside it, for the same reason and now one more.

    It used to be mounted by the meetings navigator, which is the half of the
    app that unmounts the moment somebody leaves `/meetings`. That was already
    the wrong half for a recording that outlives the screen that started it —
    the argument this file makes about `useRecordingsHost` two paragraphs
    up. It is now also the wrong half because the console's microphone key can
    start a meeting without `/meetings` ever having been mounted: the
    controller has to be pointed at the signed-in person before the key is
    pressed, not after.

    One mount, here, above both navigators. The meetings navigator no longer
    calls it, so nothing opens these subscriptions twice.

    `enabled` rather than a conditional call, for the reason this file already
    gives about its own `spec`: the hook has to run on every render, and what
    must wait for a session is the *subscription*, not the hook.
  */
  useMeetingsSetup({ enabled: authed });
  // A new account's first touch (its sign-up channel and `ref`), sent before
  // the phone check and setup gates below: the server only takes it within an
  // hour of the account being made, and a person can sit at those gates longer.
  useSignupChannel({ enabled: authed });
  useMeetingJoinPreferencesSource({ enabled: authed });
  // With the code split flag on, the folder and note views chunk: at boot with
  // `app.instant-pages` on (SUPA-272), else on idle once signed in (S5).
  usePrefetchWorkspaceViews(authed);

  const spec = useMemo<RequestForQueries>(() => {
    if (!authed) return EMPTY_QUERY_SPEC;
    return {
      workspaces: { query: api.functions.workspaces.listMyWorkspaces, args: {} },
      invitations: { query: api.functions.invitations.listMyInvitations, args: {} },
      messages: { query: api.functions.messages.myMessageReads, args: {} },
      phoneCheck: { query: api.functions.phoneCheck.myPhoneCheck, args: {} },
      domainWorkspaces: { query: api.functions.workspaceDomains.myDomainWorkspaces, args: {} },
      mySetup: { query: api.functions.accountSetup.mySetup, args: {} },
    };
  }, [authed]);
  const results = useQueries(spec);
  // A workspace joined through an email domain on opening its link (board s4):
  // said once on the page it opened. A refused join is not asked again.
  const [joined, setJoined] = useState<JoinableWorkspace | null>(null);
  const [refusedJoin, setRefusedJoin] = useState<string | null>(null);
  const onJoined = useCallback((workspace: JoinableWorkspace) => setJoined(workspace), []);
  const rows = usable<(WorkspaceStandingRow & ResumeWorkspaceRow)[]>(results.workspaces);

  /*
    An unfinished setup, picked back up at sign-in — `onboarding/resume.ts`
    has the rule. The binding is only asked for while it could change the
    answer: a session that came in by the front door, not yet asked since
    sign-in, for somebody who owns a personal workspace.
  */
  const resumeOnAccount = accountAnswer(
    readsFrom(results.messages),
    "resume-storage",
    null,
    null,
    Date.now(),
  );
  // Asked this sign-in, or on this account within the week (`IN_APP_MESSAGES`).
  const asked = resumeAsked() || resumeOnAccount === true;
  const entry = authed ? sessionEntry(pathname) : null;
  const ownId = ownPersonalWorkspace(rows)?.workspaceId;
  // Today's meetings from the person's own calendars, for Join and take notes. Not asked with Meetings off in their own
  // workspace, where every meeting is filed: the Mac's menu bar would go on offering to record them.
  const meetingsOff = useMeetingsOff();
  useOwnSwitchAgain(authed ? ownId : null);
  const shellKnows = authed && meetingsOff.read;
  useEffect(() => {
    if (shellKnows) setShellMeetingsOff(meetingsOff.own);
  }, [shellKnows, meetingsOff.own]);
  useScheduledMeetingsSource({
    enabled: authed && meetingsOff.read && !meetingsOff.own,
    settled: !auth.isLoading && (!auth.isAuthenticated || meetingsOff.read),
  });
  // The Messages extension's key for cards that show this person's own data (features/cards/useCardKey.ts).
  useCardKey({ workspaceId: ownId, signedOut: !auth.isLoading && !auth.isAuthenticated });
  // Not before the account has said whether it was asked: a gate that cannot
  // answer renders rather than redirects.
  const askBinding =
    entry === "front" && !asked && ownId !== undefined && resumeOnAccount !== undefined;
  const bindingSpec = useMemo<RequestForQueries>(() => {
    if (!askBinding || ownId === undefined) return EMPTY_QUERY_SPEC;
    return {
      binding: {
        query: api.functions.storage.getStorageBinding,
        args: { workspaceId: ownId as Id<"workspaces"> },
      },
    };
  }, [askBinding, ownId]);
  const bindingResults = useQueries(bindingSpec);

  if (decision.action === "wait") return <BusyPart id={STARTING} />;
  if (decision.action === "redirect") return <Redirect href={decision.href} />;

  /*
    The phone check (Dev2, 2026-10-09), in front of everything else a signed-in
    person sees, onboarding included. Drawn in place of the routes rather than
    redirected to, so no URL gets past it. Unanswered is not a stop: the
    server answers "required" only when the check is switched on, has its
    keys, and this account has no confirmed phone (`functions/phoneCheck.ts`).
  */
  const phoneAnswer = usable<{ required: boolean; needsEmail?: boolean; canSkip?: boolean }>(results.phoneCheck);
  if (blocksForPhone(phoneAnswer)) return <PhoneCheckScreen canSkip={phoneAnswer?.canSkip === true} />;

  /*
    An account a phone made (a number staff let in from the waitlist) has no
    email yet: asked once, right after, so mail and invitations reach them
    (`functions/signInEmails.ts`). Gmail first since 2026-10-20.
  */
  if (phoneAnswer?.needsEmail === true) return <EmailGate />;

  /*
    A link to a workspace this person's email domain opens (board s4): join
    it, then draw the link's page. Before onboarding, so somebody whose first
    sign-in came from that link lands on it rather than on setup.
  */
  const joining = domainJoinFor(pathname, usable<JoinableWorkspace[]>(results.domainWorkspaces));
  if (joining !== null && joining.slug !== refusedJoin) {
    return <DomainJoin workspace={joining} onJoined={onJoined} onRefused={() => setRefusedJoin(joining.slug)} />;
  }

  /*
    Make your account (domain sign-up, `AccountSetupScreen`): a person who
    joined through an email domain names themselves and gets a personal
    workspace here, before onboarding would send them to `/welcome` and lose
    the link. Drawn in place of the routes, so the note opens on this same URL
    once the setup has made the workspace.
  */
  const mySetup = usable<SetupAnswer>(results.mySetup);
  if (mySetup && setupNeeded(mySetup)) {
    return <AccountSetupScreen email={mySetup.email} suggestedName={mySetup.suggestedName} />;
  }

  // Not while `mySetup` is outstanding: a domain-joined person owns nothing
  // until it answers, and `needsOnboarding` waits on that rather than redirect.
  const onboarding = needsOnboarding({
    standing: standingFrom(rows, usable<unknown[]>(results.invitations)),
    pathname,
    setupPending: results.mySetup === undefined,
  });
  if (onboarding.action === "wait") return <BusyPart id={STARTING} />;
  if (onboarding.action === "redirect") return <Redirect href={onboarding.href} />;

  const resume = resumeAtLogin({
    rows,
    binding: usable<object | null>(bindingResults.binding),
    asked,
    entry: entry ?? "deep",
    pathname,
  });
  /*
    Not marked as asked here. A render is not a navigation: the next re-render
    would read "asked", draw the console, and unmount this `Redirect` before
    its navigation ran — the prompt lost to a subscription tick. `/welcome`
    records it once the question is actually on screen.
  */
  if (resume.action === "redirect") return <Redirect href={resume.href} />;

  /*
    The one place in-app messages are decided (`features/messages/`): every
    notice, tip and onboarding step below asks it for the screen.
  */
  return (
    <MessagesProvider reads={results.messages}>
      <View style={[styles.fill, { backgroundColor: colors.ground }]}>
        <SpeechContext.Provider value={speech}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: colors.ground },
            }}
          />
        </SpeechContext.Provider>
        <FloatingRecordingPill />
        {/*
          A meeting that could not be filed, at the bottom. It stands down while
          one is recording, whose pill is at the top.
        */}
        <StrandedBar bottomInset={insets.bottom} />
        {/*
          Signed in and past onboarding: the only place a feedback report can
          be opened from, and where the early-beta notice is shown once.
        */}
        <FeedbackHost />
        {/* Alerts on this iPhone: kept up to date, and quiet for the thread on screen. */}
        <AlertsHost />
        {/* This device's session ended from another one: on to sign-in, not a page with its lists refused. */}
        <EndedSession refused={isNotAuthenticated(results.workspaces)} />
        {/*
          An invitation waiting for somebody who already has a workspace of
          their own (t116): join the team's instead of making a second.
        */}
        <InvitationNotice
          invitations={usable<WaitingInvitation[]>(results.invitations)}
          ownsWorkspace={ownId !== undefined}
        />
        {/* The Mac app's Messages backup, on by default, waiting for Full Disk Access. Nothing elsewhere. */}
        <MessagesBackupCard />
        {joined === null ? null : (
          <ToastHost
            toasts={[{ id: `joined-${joined.slug}`, message: joinedNotice(joined.name, joined.domain) }]}
            onDismiss={() => setJoined(null)}
            bottomInset={insets.bottom}
          />
        )}
      </View>
    </MessagesProvider>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});

/**
 * Convex hands back `undefined` while loading and an `Error` when a query
 * throws. Both mean "no answer yet" to a gate, and a gate that cannot answer
 * must render rather than redirect — a transient failure on either query is
 * not evidence that somebody has no contexts.
 */
function usable<T>(value: unknown): T | undefined {
  if (value === undefined || value instanceof Error) return undefined;
  return value as T;
}
