import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { TextLink } from "../design/components/TextLink";
import { FormError } from "../design/components/Input";
import { FlowPage } from "../design/components/FlowPage";
import { Text } from "../design/components/Text";
import { leading, pointerType as t, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { atName } from "../console/format";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { CONSOLE_ROUTE } from "../auth/redirect";
import { WELCOME_ROUTE } from "../onboarding/route";
import { ContextOverview } from "../overview/ContextOverview";
import { ReportLink } from "../report/ReportLink";
import {
  acceptanceLine,
  contextLabel,
  describeInviteFailure,
  firstParam,
  invitationLede,
  invitationTerms,
  joinTitle,
  resolveInviteView,
  type InvitationsResult,
  type InviteDecision,
  type InviteView,
} from "./invite";

/**
 * `/invite/<token>` — the link a stranger clicks in their email.
 *
 * Deliberately **not** under the `(app)` group, for exactly the reason
 * `/authorize` is not: that group's gate bounces a signed-out visitor to a bare
 * `/login`, and the token in this URL exists in one email and nowhere else. A
 * rail has no entry for a context you have not accepted yet, so losing the
 * token loses the invitation. This screen owns its own gate so it can send
 * people to `/login?next=/invite/<token>` and bring them back.
 *
 * The emailed URL may also carry `?code=`, which `ConvexAuthProvider` consumes
 * and strips before this ever renders. Nothing here reads it; `firstParam` is
 * still how the path segment is read, because a duplicated segment arrives as
 * an array and a bare string assumption is how that becomes a crash.
 *
 * Which view to show is `resolveInviteView`, a pure function, and that is what
 * the tests exercise. In particular: **every dead token reads the same**, and
 * `invite.ts` explains why the backend refuses to tell them apart.
 */
export function InviteScreen() {
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{ token?: string | string[] }>();
  const token = firstParam(params.token);
  const auth = useConvexAuth();
  const router = useRouter();

  const [decision, setDecision] = useState<InviteDecision>({ kind: "idle" });

  // The shared constant while signed out, and `api.…` reached inside the memo
  // body with only a boolean in the dependency array. `api` is a proxy that
  // returns a new object on every access, so listing it would make this spec
  // unstable and set state during render — see `console/querySpec.ts`.
  const queries = useMemo<RequestForQueries>(() => {
    if (!auth.isAuthenticated) return EMPTY_QUERY_SPEC;
    return {
      invitations: { query: api.functions.invitations.listMyInvitations, args: {} },
    };
  }, [auth.isAuthenticated]);
  const results = useQueries(queries);
  const invitations = results.invitations as InvitationsResult;

  const accept = useMutation(api.functions.invitations.acceptInvitation);
  const decline = useMutation(api.functions.invitations.declineInvitation);

  const decide = useCallback(
    async (choice: "accept" | "decline") => {
      if (token === null) return;
      setDecision({ kind: "submitting", choice });
      try {
        if (choice === "accept") {
          // The slug comes back from the mutation rather than from the row we
          // rendered: `acceptInvitation` is what decides which context was
          // joined, and it is allowed to disagree with a list that has since
          // gone stale.
          const joined = await accept({ token });
          setDecision({ kind: "accepted", slug: joined.slug });
        } else {
          await decline({ token });
          setDecision({ kind: "declined" });
        }
      } catch (error) {
        setDecision({ kind: "idle", error: describeInviteFailure(error, choice) });
      }
    },
    [accept, decline, token],
  );

  const view = resolveInviteView({ token, auth, invitations, decision, now: Date.now() });

  if (view.kind === "wait") return <View style={styles.ground} />;
  if (view.kind === "signIn") return <Redirect href={view.href} />;
  // Accepted. Straight into the context they just joined — the whole point of
  // the link, and the one place in this flow with an obvious next screen.
  if (view.kind === "joined") return <Redirect href={view.href} />;

  return (
    <InviteBody
      view={view}
      now={Date.now()}
      testID="invite-page"
      onDecide={decide}
      onLeaveForConsole={() => router.replace(CONSOLE_ROUTE)}
      onLeaveForWelcome={() => router.replace(WELCOME_ROUTE)}
    />
  );
}

/**
 * The screen's body, given an already-resolved view.
 *
 * Exported for the same reason `ConsentBody` is: every state this can be in —
 * including the ones that need a spent token or a backend that threw — can then
 * be rendered and read without a Convex client, a session, or an invitation.
 * Each state is its own narrow `FlowPage`.
 */
export function InviteBody({
  view,
  now,
  testID,
  onDecide,
  onLeaveForConsole,
  onLeaveForWelcome,
}: {
  view: InviteView;
  now: number;
  testID?: string;
  onDecide: (choice: "accept" | "decline") => void;
  onLeaveForConsole: () => void;
  onLeaveForWelcome: () => void;
}) {
  const colors = useColors();

  switch (view.kind) {
    case "wait":
    case "signIn":
    case "joined":
      return null;

    case "loading":
      return (
        <FlowPage title="Checking this invitation…" testID={testID}>
          <ActivityIndicator color={colors.text2} size="small" />
        </FlowPage>
      );

    case "unavailable":
      // Not `dead`. The list failed to load, which says nothing at all about
      // this token, and telling somebody their emailed link is spent when it
      // is not is a mistake they cannot undo.
      return (
        <DeadEnd
          headline="We couldn't check this invitation"
          detail="Something went wrong reading your invitations, not with the link. Reload the page, or open it again from your email."
          onLeaveForConsole={onLeaveForConsole}
          onLeaveForWelcome={onLeaveForWelcome}
          testID="invite-unavailable"
        />
      );

    case "dead":
      return (
        <DeadEnd
          headline={view.headline}
          detail={view.detail}
          onLeaveForConsole={onLeaveForConsole}
          onLeaveForWelcome={onLeaveForWelcome}
          testID="invite-dead"
        />
      );

    case "declined":
      return (
        <DeadEnd
          headline="Declined"
          detail="Nothing was shared, and the link is spent. Whoever invited you sees only that it is no longer outstanding."
          onLeaveForConsole={onLeaveForConsole}
          onLeaveForWelcome={onLeaveForWelcome}
          testID="invite-declined"
        />
      );

    case "ready":
      return <ReadyBody view={view} now={now} testID={testID} onDecide={onDecide} />;
  }
}

function ReadyBody({
  view,
  now,
  testID,
  onDecide,
}: {
  view: Extract<InviteView, { kind: "ready" }>;
  now: number;
  testID?: string;
  onDecide: (choice: "accept" | "decline") => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const invitation = view.invitation;
  const label = contextLabel(invitation);

  // Decline spends the link, so it keeps its own name rather than "Not now",
  // which would promise the link can wait.
  return (
    <FlowPage
      title={joinTitle(invitation)}
      lede={
        <Text style={styles.lede} testID="invite-context">
          {invitationLede(invitation)}
        </Text>
      }
      testID={testID}
      links={
        <ReportLink
          target={{ kind: "invitation", token: invitation.token }}
          person={{ handle: invitation.invitedByHandle ?? null, name: null }}
          testID="invite-report"
        />
      }
      foot={
        <Text variant="foot" style={styles.foot} testID="invite-foot">
          Nothing is created for you here. You can start a personal workspace of your own later,
          from the workspace switcher.
        </Text>
      }
    >
      <View>
        <Text style={styles.role} testID="invite-role">
          {acceptanceLine(invitation.role)}
        </Text>
        <Text variant="foot" style={styles.muted} testID="invite-terms">
          {invitationTerms(invitation, now)}
        </Text>
      </View>

      {/*
        The overview sits here, between what is being offered and the decision
        about it. This is the one moment somebody who has never used Context
        will read six lines about what it is — after they know why they are
        being asked, and before they answer.
      */}
      <ContextOverview style={styles.overview} />

      {view.error ? (
        <FormError headline={view.error.headline} next={view.error.next} style={styles.error} />
      ) : null}

      <Button
        label={view.busy === "decline" ? "Declining…" : "Decline"}
        kind="quiet"
        size="lg"
        style={styles.full}
        disabled={view.busy !== null}
        accessibilityLabel={`Decline the invitation to ${label}`}
        onPress={() => onDecide("decline")}
        trailing={view.busy === "decline" ? <ActivityIndicator color={colors.text} size="small" /> : null}
        testID="invite-decline"
      />
      <Button
        label={view.busy === "accept" ? "Accepting…" : `Accept and open ${atName(invitation.slug)}`}
        kind="primary"
        size="lg"
        style={styles.full}
        disabled={view.busy !== null}
        accessibilityLabel={`Accept the invitation to ${label}`}
        onPress={() => onDecide("accept")}
        trailing={view.busy === "accept" ? <ActivityIndicator color={colors.ink} size="small" /> : null}
        testID="invite-accept"
      />
    </FlowPage>
  );
}

/**
 * Every state with nothing left to decide, and two ways on.
 *
 * Both destinations answer for themselves, which is what keeps this honest for
 * an account we know nothing about: `/console` sends somebody with no contexts
 * to `/welcome`, and `/welcome` sends somebody who already owns one to the
 * console. Neither button can strand anybody.
 */
export function DeadEnd({
  headline,
  detail,
  onLeaveForConsole,
  onLeaveForWelcome,
  testID,
  width = "narrow",
}: {
  headline: string;
  detail: string;
  onLeaveForConsole: () => void;
  onLeaveForWelcome: () => void;
  testID?: string;
  width?: "narrow" | "wide";
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <FlowPage
      title={headline}
      lede={detail}
      width={width}
      testID={testID}
      links={<TextLink label="Go to your console" tone="quiet" onPress={onLeaveForConsole} testID="invite-console" />}
    >
      <Button
        label="Set up your own workspace"
        kind="primary"
        size="lg"
        style={styles.full}
        onPress={onLeaveForWelcome}
        testID="invite-welcome"
      />
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    full: { alignSelf: "stretch" },
    lede: { fontSize: t.body, lineHeight: leading(t.body, 1.55), color: colors.text2, textAlign: "center", marginTop: space.x2 },
    role: { fontSize: t.ui, lineHeight: leading(t.ui, 1.55), color: colors.text },
    muted: { color: colors.muted, lineHeight: leading(12.5, 1.5), marginTop: space.x1 },
    foot: { color: colors.muted, lineHeight: leading(12.5, 1.5), textAlign: "center" },
    overview: { alignSelf: "stretch" },
    error: { alignSelf: "stretch" },
  });
