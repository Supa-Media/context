import { useCallback, useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { FormError } from "../design/components/Input";
import { useThemedStyles, type Colors } from "../design/theme";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { useCompactSettings } from "../console/settings/rows/SettingsRow";
import { Button } from "../design/components/Button";
import { CONSOLE_ROUTE } from "../auth/redirect";
import { WELCOME_ROUTE } from "../onboarding/route";
import { FlowGroup, FlowNote, FlowPage } from "../flow/Flow";
import { InvitationRows } from "./InvitationRows";
import { DeadEnd } from "./InviteScreen";
import {
  contextLabel,
  describeInviteFailure,
  joinTitle,
  resolveInviteListView,
  type InvitationsResult,
  type InviteListDecision,
  type InviteListView,
  type PendingInvitation,
} from "./invite";

/**
 * `/invite` — every invitation addressed to this account.
 *
 * `needsOnboarding` sends an account with **zero contexts and at least one
 * pending invitation** here rather than to `/welcome`, because the invitation
 * is the reason that person opened the app at all and "claim your name" throws
 * the whole referral away. See `features/onboarding/route.ts`.
 *
 * Like `/invite/<token>` and `/authorize`, it is outside the `(app)` group and
 * owns its own auth gate — there is no token to preserve here, but the two
 * screens are one flow and a gate in two places that disagree is worse than a
 * gate written twice.
 */
export function InviteListScreen() {
  const styles = useThemedStyles(makeStyles);
  const auth = useConvexAuth();
  const router = useRouter();
  const [decision, setDecision] = useState<InviteListDecision>({ kind: "idle" });

  // A boolean dependency, with `api.…` reached inside the body: see
  // `console/querySpec.ts` for why anything else white-screens the page.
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
    async (token: string, choice: "accept" | "decline") => {
      setDecision({ kind: "submitting", token, choice });
      try {
        if (choice === "accept") {
          const joined = await accept({ token });
          setDecision({ kind: "accepted", slug: joined.slug });
        } else {
          await decline({ token });
          // No `declined` state: the row leaves the live subscription, the list
          // shrinks under them, and the last decline lands on the empty view,
          // which already knows how not to strand somebody.
          setDecision({ kind: "idle" });
        }
      } catch (error) {
        setDecision({ kind: "idle", error: describeInviteFailure(error, choice) });
      }
    },
    [accept, decline],
  );

  const view = resolveInviteListView({ auth, invitations, decision, now: Date.now() });

  if (view.kind === "wait") return <View style={styles.ground} />;
  if (view.kind === "signIn") return <Redirect href={view.href} />;
  if (view.kind === "joined") return <Redirect href={view.href} />;

  return (
    <InviteListBody
      view={view}
      now={Date.now()}
      onDecide={decide}
      onLeaveForConsole={() => router.replace(CONSOLE_ROUTE)}
      onLeaveForWelcome={() => router.replace(WELCOME_ROUTE)}
    />
  );
}

/** The list, given an already-resolved view. Exported so tests can mount it. */
export function InviteListBody({
  view,
  now,
  onDecide,
  onLeaveForConsole,
  onLeaveForWelcome,
}: {
  view: InviteListView;
  now: number;
  onDecide: (token: string, choice: "accept" | "decline") => void;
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
        <FlowPage title="Invitations" testID="invite-list-page">
          <FlowNote>Checking your invitations…</FlowNote>
        </FlowPage>
      );

    case "unavailable":
      return (
        <DeadEnd
          headline="We couldn't check your invitations"
          detail="Any link you were sent is still good. Reload the page, or open the link from your email again."
          {...leave}
          testID="invite-list-unavailable"
        />
      );

    case "empty":
      // Not a blank list. Somebody arriving here was sent by the app's own
      // gate because they had an invitation a moment ago, so the honest
      // sentence is "there is nothing here now" plus a way on — and both ways
      // on resolve themselves for whatever this account turns out to have.
      return (
        <DeadEnd
          headline="Nothing to answer"
          detail="If somebody told you they invited you, ask them to send it again."
          {...leave}
          testID="invite-list-empty"
        />
      );

    case "list":
      return (
        <FlowPage title={view.invitations.length === 1 ? "Invitation" : "Invitations"} testID="invite-list-page">
          {view.error ? <FormError headline={view.error.headline} next={view.error.next} /> : null}
          {view.invitations.map((invitation) => (
            <InvitationGroup
              key={invitation.token}
              invitation={invitation}
              now={now}
              busy={view.busy?.token === invitation.token ? view.busy.choice : null}
              // Any row being answered disables every row: two mutations in
              // flight would race one `decision`, and the second answer would
              // silently overwrite the first one's outcome.
              disabled={view.busy !== null}
              // One solid button to a page: several invitations are several equal answers.
              only={view.invitations.length === 1}
              onDecide={onDecide}
            />
          ))}
        </FlowPage>
      );
  }
}

/** One invitation of several: the page's own rows, then its two answers as the last one. */
function InvitationGroup({
  invitation,
  now,
  busy,
  disabled,
  only,
  onDecide,
}: {
  invitation: PendingInvitation;
  now: number;
  busy: null | "accept" | "decline";
  disabled: boolean;
  only: boolean;
  onDecide: (token: string, choice: "accept" | "decline") => void;
}) {
  const label = contextLabel(invitation);
  const compact = useCompactSettings();
  const styles = useThemedStyles(makeStyles);
  // On a phone the two answers share the width.
  const share = compact ? ({ size: "lg", style: { flex: 1 } } as const) : ({ size: "md" } as const);
  const answer = (
    <>
      <Button
        {...share}
        kind="quiet"
        label={busy === "decline" ? "Declining…" : "Decline"}
        disabled={disabled}
        accessibilityLabel={`Decline the invitation to ${label}`}
        onPress={() => onDecide(invitation.token, "decline")}
        testID={`invite-decline-${invitation.token}`}
      />
      <Button
        {...share}
        kind={only ? "primary" : "quiet"}
        label={busy === "accept" ? "Joining…" : "Join"}
        disabled={disabled}
        accessibilityLabel={`Accept the invitation to ${label}`}
        onPress={() => onDecide(invitation.token, "accept")}
        testID={`invite-accept-${invitation.token}`}
      />
    </>
  );
  return (
    <FlowGroup title={joinTitle(invitation)}>
      <InvitationRows invitation={invitation} now={now} reportTestID={`invite-report-${invitation.token}`} />
      <View style={styles.answer}>{answer}</View>
    </FlowGroup>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    answer: { flexDirection: "row", gap: 8, paddingTop: 12 },
  });
