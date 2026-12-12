import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { Redirect, useRouter } from "expo-router";
import { useConvexAuth, useMutation, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { FormError } from "../design/components/Input";
import { FlowPage } from "../design/components/FlowPage";
import { Text } from "../design/components/Text";
import { leading, pointerType as t, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { CONSOLE_ROUTE } from "../auth/redirect";
import { WELCOME_ROUTE } from "../onboarding/route";
import { ContextOverview } from "../overview/ContextOverview";
import { ReportLink } from "../report/ReportLink";
import { DeadEnd } from "./InviteScreen";
import {
  acceptanceLine,
  contextLabel,
  describeInviteFailure,
  invitationTerms,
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

/** The list's body, given an already-resolved view. Exported so tests can mount it. */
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
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);

  switch (view.kind) {
    case "wait":
    case "signIn":
    case "joined":
      return null;

    case "loading":
      return (
        <FlowPage title="Checking your invitations…" width="wide" testID="invite-list-page">
          <ActivityIndicator color={colors.text2} size="small" />
        </FlowPage>
      );

    case "unavailable":
      return (
        <DeadEnd
          headline="We couldn't check your invitations"
          detail="Something went wrong reading them, not with any link you were sent. Reload the page, or open the link from your email again."
          onLeaveForConsole={onLeaveForConsole}
          onLeaveForWelcome={onLeaveForWelcome}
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
          detail="You have no invitations waiting. If you just accepted or declined one in another tab, that was it — and if somebody told you they invited you, ask them to send it again."
          onLeaveForConsole={onLeaveForConsole}
          onLeaveForWelcome={onLeaveForWelcome}
          testID="invite-list-empty"
        />
      );

    case "list":
      return (
        <FlowPage
          title={
            view.invitations.length === 1
              ? "You've been invited to a context"
              : "You've been invited to these contexts"
          }
          lede="Accepting puts a context in your console alongside your own. Declining shares nothing and spends the link."
          width="wide"
          testID="invite-list-page"
        >
          {view.error ? (
            <FormError headline={view.error.headline} next={view.error.next} style={styles.error} />
          ) : null}

          <View style={styles.list} role="list">
            {view.invitations.map((invitation) => (
              <InvitationRow
                key={invitation.token}
                invitation={invitation}
                now={now}
                busy={view.busy?.token === invitation.token ? view.busy.choice : null}
                // Any row being answered disables every row: two mutations in
                // flight would race one `decision`, and the second answer would
                // silently overwrite the first one's outcome.
                disabled={view.busy !== null}
                onDecide={onDecide}
              />
            ))}
          </View>

          <ContextOverview style={styles.overview} />
        </FlowPage>
      );
  }
}

function InvitationRow({
  invitation,
  now,
  busy,
  disabled,
  onDecide,
}: {
  invitation: PendingInvitation;
  now: number;
  busy: null | "accept" | "decline";
  disabled: boolean;
  onDecide: (token: string, choice: "accept" | "decline") => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const label = contextLabel(invitation);

  return (
    <View role="listitem" style={styles.row}>
      <Text style={styles.name}>{label}</Text>
      <Text variant="rowSub" style={styles.text2}>
        {acceptanceLine(invitation.role)}
      </Text>
      <Text variant="foot" style={styles.muted}>
        {invitationTerms(invitation, now)}
      </Text>
      <View style={styles.actions}>
        <Button
          label={busy === "decline" ? "Declining…" : "Decline"}
          kind="quiet"
          size="sm"
          disabled={disabled}
          accessibilityLabel={`Decline the invitation to ${label}`}
          onPress={() => onDecide(invitation.token, "decline")}
          trailing={busy === "decline" ? <ActivityIndicator color={colors.text} size="small" /> : null}
          testID={`invite-decline-${invitation.token}`}
        />
        <Button
          label={busy === "accept" ? "Accepting…" : "Accept"}
          kind="primary"
          size="sm"
          disabled={disabled}
          accessibilityLabel={`Accept the invitation to ${label}`}
          onPress={() => onDecide(invitation.token, "accept")}
          trailing={busy === "accept" ? <ActivityIndicator color={colors.text} size="small" /> : null}
          testID={`invite-accept-${invitation.token}`}
        />
      </View>
      <ReportLink
        target={{ kind: "invitation", token: invitation.token }}
        person={{ handle: invitation.invitedByHandle ?? null, name: null }}
        testID={`invite-report-${invitation.token}`}
      />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    list: { alignSelf: "stretch", borderTopWidth: 1, borderColor: colors.line },
    row: {
      alignSelf: "stretch",
      gap: space.x2,
      paddingVertical: space.x3,
      borderBottomWidth: 1,
      borderColor: colors.line,
    },
    name: { fontSize: t.lede, fontWeight: "600", color: colors.text },
    text2: { color: colors.text2, lineHeight: leading(t.ui, 1.55) },
    muted: { color: colors.muted, lineHeight: leading(12.5, 1.5) },
    actions: { flexDirection: "row", gap: space.x2, marginTop: space.x1 },
    error: { alignSelf: "stretch" },
    overview: { alignSelf: "stretch" },
  });
