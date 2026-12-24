import { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { FormError } from "../design/components/Input";
import { useThemedStyles, type Colors } from "../design/theme";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { CONSOLE_ROUTE } from "../auth/redirect";
import { WELCOME_ROUTE } from "../onboarding/route";
import { FlowButton, FlowGroup, FlowNote, FlowPage } from "../flow/Flow";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import { InvitationRows } from "./InvitationRows";
import {
  contextLabel,
  describeInviteFailure,
  firstParam,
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
      onDecide={decide}
      onLeaveForConsole={() => router.replace(CONSOLE_ROUTE)}
      onLeaveForWelcome={() => router.replace(WELCOME_ROUTE)}
    />
  );
}

/**
 * The screen, given an already-resolved view.
 *
 * Exported for the same reason `ConsentBody` is: every state this can be in —
 * including the ones that need a spent token or a backend that threw — can then
 * be rendered and read without a Convex client, a session, or an invitation.
 */
export function InviteBody({
  view,
  now,
  onDecide,
  onLeaveForConsole,
  onLeaveForWelcome,
}: {
  view: InviteView;
  now: number;
  onDecide: (choice: "accept" | "decline") => void;
  onLeaveForConsole: () => void;
  onLeaveForWelcome: () => void;
}) {
  const leave = { onLeaveForConsole, onLeaveForWelcome };
  switch (view.kind) {
    case "wait":
    case "signIn":
    case "joined":
      return null;

    case "loading":
      return (
        <FlowPage title="Invitation" testID="invite-page">
          <FlowNote>Checking this invitation…</FlowNote>
        </FlowPage>
      );

    case "unavailable":
      // Not `dead`. The list failed to load, which says nothing at all about
      // this token, and telling somebody their emailed link is spent when it
      // is not is a mistake they cannot undo.
      return (
        <DeadEnd
          headline="We couldn't check this invitation"
          detail="The link is still good. Reload the page, or open it again from your email."
          {...leave}
          testID="invite-unavailable"
        />
      );

    case "dead":
      return <DeadEnd headline={view.headline} detail={view.detail} {...leave} testID="invite-dead" />;

    case "declined":
      return (
        <DeadEnd
          headline="Declined"
          detail="Nothing was shared, and the link is spent. Whoever invited you sees only that it is no longer outstanding."
          {...leave}
          testID="invite-declined"
        />
      );

    case "ready": {
      const { invitation, busy, error } = view;
      const label = contextLabel(invitation);
      return (
        <FlowPage
          title={joinTitle(invitation)}
          testID="invite-page"
          foot={
            /*
              Decline on the left, Join on the right and filled (Dev2,
              2026-11-29): joining is the step this screen exists for. Both are
              one size, so declining is just as easy to hit.
            */
            <>
              <FlowButton
                label={busy === "decline" ? "Declining…" : "Decline"}
                disabled={busy !== null}
                accessibilityLabel={`Decline the invitation to ${label}`}
                onPress={() => onDecide("decline")}
                testID="invite-decline"
              />
              <FlowButton
                kind="primary"
                label={busy === "accept" ? "Joining…" : "Join"}
                disabled={busy !== null}
                accessibilityLabel={`Accept the invitation to ${label}`}
                onPress={() => onDecide("accept")}
                testID="invite-accept"
              />
            </>
          }
        >
          <FlowGroup testID="invite-context">
            <InvitationRows invitation={invitation} now={now} reportTestID="invite-report" />
          </FlowGroup>
          {error ? <FormError headline={error.headline} next={error.next} /> : null}
        </FlowPage>
      );
    }
  }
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
}: {
  headline: string;
  detail: string;
  onLeaveForConsole: () => void;
  onLeaveForWelcome: () => void;
  testID?: string;
}) {
  return (
    <FlowPage
      title={headline}
      testID={testID}
      foot={
        <>
          <FlowButton label="My notes" accessibilityLabel="Go to your notes" onPress={onLeaveForConsole} testID="invite-console" />
          <FlowButton label="Set up my own" accessibilityLabel="Set up your own workspace" onPress={onLeaveForWelcome} testID="invite-welcome" />
        </>
      }
    >
      <FlowGroup>
        <SettingsRow icon="link" title={detail} wrap />
      </FlowGroup>
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) => StyleSheet.create({ ground: { flex: 1, backgroundColor: colors.ground } });
