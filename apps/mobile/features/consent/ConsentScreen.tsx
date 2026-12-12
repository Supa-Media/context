import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useAction, useConvexAuth, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { Button } from "../design/components/Button";
import { TextLink } from "../design/components/TextLink";
import { FormError } from "../design/components/Input";
import { FlowLabel, FlowPage } from "../design/components/FlowPage";
import { Switch } from "../design/components/Switch";
import { Text } from "../design/components/Text";
import { leading, pointerType as t, space } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { atName } from "../console/format";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { CONSOLE_ROUTE, LANDING_ROUTE } from "../auth/redirect";
import { leaveTo } from "./leave";
import { isSafeRedirect } from "./redirectSafety";
import type { GrantableTier, ScopeLine } from "./scopes";
import {
  describeDecisionFailure,
  resolveConsentView,
  toggleScopeSelection,
  type AuthorizationRequest,
  type ConsentContext,
  type ConsentDecision,
  type ConsentView,
  type RequestResult,
} from "./state";

/**
 * `/authorize?request_id=…` — the screen an AI client's OAuth flow lands on.
 *
 * The gateway parks a validated authorization request and 302s the browser
 * here. Until someone approves on this screen no authorization code exists, so
 * this is not a nicety on top of sign-in — it is the step that makes sign-in
 * mean anything.
 *
 * It is a security surface, and it is built like one:
 *
 *  - Approve and Deny are both there, and neither is pre-decided.
 *  - Nothing arrives pre-decided. No default action, no focused Approve, no
 *    timer that acts for you.
 *  - Scopes are sentences, from `scopes.ts`, and an unrecognised scope is shown
 *    as unrecognised rather than dropped.
 *  - Every unusable request — expired, spent, someone else's, never real —
 *    reads the same. `state.ts` explains why that matters.
 *
 * The component is deliberately thin: *which* view to show is
 * `resolveConsentView`, a pure function, and that is what the tests exercise.
 */
export function ConsentScreen() {
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<{ request_id?: string | string[] }>();
  const requestId = firstParam(params.request_id);
  const auth = useConvexAuth();
  const router = useRouter();

  const [chosenContextId, setChosenContextId] = useState<string | null>(null);
  // `null` until the person touches the list: untouched means "whatever the
  // client asked for that I can hand over", which is not the same as an empty
  // selection. `resolveConsentView` is where that distinction is spelled out.
  const [chosenScopes, setChosenScopes] = useState<readonly string[] | null>(null);
  const [chosenTier, setChosenTier] = useState<GrantableTier | null>(null);
  const [decision, setDecision] = useState<ConsentDecision>({ kind: "idle" });

  // `useQueries` rather than `useQuery` on purpose. `useQuery` re-throws a
  // failed query into the render, and `getAuthorizationRequest` throws
  // `NO_GRANTABLE_WORKSPACE` for an account with nowhere to grant access to —
  // which is a screen of its own, not an error boundary. `useQueries` hands the
  // error back as a value so `resolveConsentView` can decide what it means.
  //
  // Neither query is issued without a session: an unauthenticated visitor must
  // not be able to probe a `request_id` at all.
  const queries = useMemo<RequestForQueries>(() => {
    // The shared constant, not a fresh `{}`: an unstable spec makes
    // `useSubscription` set state during render, and this screen going blank is
    // an OAuth approval nobody can complete. See `console/querySpec.ts`.
    if (!auth.isAuthenticated) return EMPTY_QUERY_SPEC;
    const spec: RequestForQueries = {
      workspaces: { query: api.functions.workspaces.listMyWorkspaces, args: {} },
    };
    if (requestId !== null) {
      spec.request = {
        query: api.functions.authorizations.getAuthorizationRequest,
        args: { requestId },
      };
    }
    return spec;
  }, [auth.isAuthenticated, requestId]);

  const results = useQueries(queries);

  const request = results.request as RequestResult;
  const workspaces = results.workspaces as
    | ReadonlyArray<{ workspaceId: string; slug: string; role: string }>
    | Error
    | undefined;

  const contexts: ConsentContext[] | undefined =
    workspaces === undefined || workspaces instanceof Error
      ? undefined
      : workspaces.map((workspace) => ({
          id: workspace.workspaceId,
          slug: workspace.slug,
          role: workspace.role,
        }));

  const approve = useAction(api.functions.authorizations.approveAuthorization);
  const deny = useAction(api.functions.authorizations.denyAuthorization);

  const decide = useCallback(
    async (
      choice: "approve" | "deny",
      workspaceId: string | null,
      grantedScopes: string[],
    ) => {
      if (requestId === null) return;
      setDecision({ kind: "submitting", choice });
      try {
        const result =
          choice === "approve"
            ? await approve({
                requestId,
                // Omitted rather than sent as null when nothing is selected:
                // `workspaceId` is optional and the backend resolves its own
                // default. In practice `canApprove` means this is always set.
                ...(workspaceId === null
                  ? {}
                  : { workspaceId: workspaceId as Id<"workspaces"> }),
                // Sent always, including when nothing was narrowed. Omitting it
                // for the untouched case would mean the one path most people
                // take is the one path that does not say what it granted, and
                // "the default is whatever the backend decides" is how a
                // default quietly becomes the widest thing again.
                grantedScopes,
              })
            : await deny({ requestId });

        // `leaveTo` refuses a target it will not navigate to, and it refuses
        // *silently* — which would strand someone on "sending you back…"
        // forever. Check the same thing here so there is a screen to land on,
        // with the offending URL in it.
        if (!isSafeRedirect(result.redirectTo)) {
          setDecision({
            kind: "idle",
            error: {
              headline:
                choice === "approve"
                  ? "Approved, but this app's return address looks wrong"
                  : "Refused, but this app's return address looks wrong",
              next: `We won't send you to ${result.redirectTo}. Go back to the app and connect again.`,
            },
          });
          return;
        }

        setDecision({ kind: "leaving", choice, redirectTo: result.redirectTo });
        leaveTo(result.redirectTo);
      } catch (error) {
        setDecision({ kind: "idle", error: describeDecisionFailure(error, choice) });
      }
    },
    [approve, deny, requestId],
  );

  const view = resolveConsentView({
    requestId,
    auth,
    request,
    contexts,
    chosenContextId,
    chosenScopes,
    chosenTier,
    decision,
    now: Date.now(),
  });

  // Toggling one row rewrites the whole list, because the first toggle is also
  // what turns "untouched" into an explicit set. The derivation lives in
  // `state.ts` so it is reachable from a test without a Convex client.
  const toggleScope = useCallback(
    (scope: string, next: boolean) => {
      if (view.kind !== "ready") return;
      setChosenScopes(toggleScopeSelection(view.scopeChoices, scope, next));
    },
    [view],
  );

  if (view.kind === "wait") return <View style={styles.ground} />;
  if (view.kind === "signIn") return <Redirect href={view.href} />;

  return (
    <ConsentBody
      view={view}
      onChooseContext={(id) => {
        // A different context can mean a different role, so the tier and
        // the tick list stop meaning what they meant. Clearing them
        // re-derives both from the new context instead of carrying a
        // stale choice across — the backend would clamp it anyway, and a
        // screen showing a promise the backend is about to break is the
        // failure this whole feature exists to fix.
        setChosenContextId(id);
        setChosenScopes(null);
        setChosenTier(null);
      }}
      onToggleScope={toggleScope}
      onChooseTier={setChosenTier}
      onDecide={decide}
      onLeaveForConsole={() => router.replace(CONSOLE_ROUTE)}
      onLeaveForHome={() => router.replace(LANDING_ROUTE)}
    />
  );
}

/**
 * The screen's body, given an already-resolved view. Each state is drawn on the
 * shared wide `FlowPage`: the page ground, one centred column that scrolls on a
 * short window (an AI client often sends somebody to this on a phone), and no
 * card around any of it.
 *
 * Exported for the same reason `ConsoleShell` takes a `ConsoleData` and nothing
 * else: every state this can be in can be rendered and looked at without a
 * Convex client, a session, or a parked authorization request.
 */
export function ConsentBody({
  view,
  onChooseContext,
  onToggleScope,
  onChooseTier,
  onDecide,
  onLeaveForConsole,
  onLeaveForHome,
}: {
  view: ConsentView;
  onChooseContext: (id: string) => void;
  onToggleScope: (scope: string, next: boolean) => void;
  onChooseTier: (tier: GrantableTier) => void;
  onDecide: (
    choice: "approve" | "deny",
    workspaceId: string | null,
    grantedScopes: string[],
  ) => void;
  onLeaveForConsole: () => void;
  onLeaveForHome: () => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);

  switch (view.kind) {
    case "wait":
    case "signIn":
      return null;

    case "loading":
      return (
        <FlowPage title="Checking this request…" width="wide" testID="consent-page">
          <ActivityIndicator color={colors.text2} size="small" />
        </FlowPage>
      );

    case "invalid":
      return (
        <FlowPage
          title={view.headline}
          lede={view.detail}
          width="wide"
          testID="consent-page"
          links={<TextLink label="Back to Context.lc" tone="quiet" onPress={onLeaveForHome} />}
        >
          <Button label="Go to your console" kind="primary" size="lg" style={styles.full} onPress={onLeaveForConsole} />
        </FlowPage>
      );

    case "noContext": {
      const who = view.clientName ?? "That app";
      return (
        <FlowPage
          title="You don't have a workspace of your own yet"
          lede={`${who} is asking for access, and this account has nothing to share yet. Connect a bucket you already own, then ask the app to connect again.`}
          width="wide"
          testID="consent-page"
          links={<TextLink label="Back to Context.lc" tone="quiet" onPress={onLeaveForHome} />}
        >
          <Button label="Set up your workspace" kind="primary" size="lg" style={styles.full} onPress={onLeaveForConsole} />
        </FlowPage>
      );
    }

    case "leaving":
      return (
        <FlowPage
          title={
            view.choice === "approve"
              ? "Approved. Sending you back to the app…"
              : "Refused. Sending you back to the app…"
          }
          width="wide"
          testID="consent-page"
        >
          <ActivityIndicator color={colors.text2} size="small" />
          <Text variant="foot" style={styles.muted} selectable>
            {view.redirectTo}
          </Text>
        </FlowPage>
      );

    case "ready":
      return (
        <ReadyBody
          view={view}
          onChooseContext={onChooseContext}
          onToggleScope={onToggleScope}
          onChooseTier={onChooseTier}
          onDecide={onDecide}
        />
      );
  }
}

function ReadyBody({
  view,
  onChooseContext,
  onToggleScope,
  onChooseTier,
  onDecide,
}: {
  view: Extract<ConsentView, { kind: "ready" }>;
  onChooseContext: (id: string) => void;
  onToggleScope: (scope: string, next: boolean) => void;
  onChooseTier: (tier: GrantableTier) => void;
  onDecide: (
    choice: "approve" | "deny",
    workspaceId: string | null,
    grantedScopes: string[],
  ) => void;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const selected = view.contexts.find((context) => context.id === view.selectedContextId) ?? null;

  return (
    <FlowPage
      title={`${view.clientName} wants to use your Context`}
      lede={
        <Text style={styles.lede}>
          Approving sends it back to <Text style={styles.ledeStrong}>{view.redirectHost}</Text>; nothing is
          shared until you choose, and you can end this from Connections whenever you like.
        </Text>
      }
      width="wide"
      testID="consent-page"
    >
      {view.contextIsAChoice ? (
        <View>
          <FlowLabel>Which context it starts in</FlowLabel>
          {/*
            The hint used to read "Only the one you pick becomes reachable. The
            others stay invisible to this client", and that stopped being true the
            day a grant started covering every context its person is a member of.
            A consent screen that describes an authority narrower than the one it
            hands over is worse than one that says nothing — so it says the whole
            of it, including the part nobody would guess: a context shared with you
            *later* is reachable too, because the set is membership read live.

            What each context is worth to the client is still its own answer,
            which is why the roles are on the rows: reach is not permission, and a
            `member` row is a read-only one however this is approved.
          */}
          <Text style={styles.hint}>
            It can reach every context you belong to, with the access you have in each — including ones shared with you later. This is the one it works in when nothing says otherwise.
          </Text>
          <View style={styles.group} testID="consent-context">
            {view.contexts.map((context) => (
              <FlatRow
                key={context.id}
                label={atName(context.slug)}
                detail={`you are ${context.role}`}
                on={context.id === view.selectedContextId}
                role="radio"
                disabled={view.busy !== null}
                onPress={() => onChooseContext(context.id)}
                testID={`consent-context-${context.id}`}
              />
            ))}
          </View>
        </View>
      ) : (
        <View>
          <FlowLabel>Which context</FlowLabel>
          <View style={styles.group}>
            <View style={styles.row} testID="consent-context-single">
              <Text style={styles.rowLabel}>{atName(selected?.slug ?? "")}</Text>
              <Text variant="rowSub" style={styles.rowDetail}>
                {selected?.role ?? ""}
              </Text>
            </View>
          </View>
        </View>
      )}

      {view.scopeChoices.length === 0 ? (
        <View>
          <FlowLabel>What it would be able to do</FlowLabel>
          <Text variant="rowSub" style={styles.plain}>
            {view.withheldScopes.length === 0
              ? "This client asked for no particular access. Approving grants it nothing beyond knowing the connection exists."
              : "Nothing this client asked for is yours to hand over in this context. Pick one you own, or ask its owner."}
          </Text>
        </View>
      ) : (
        <View>
          <FlowLabel>What it would be able to do</FlowLabel>
          <Text style={styles.hint}>
            Untick anything you would rather not hand over. Only what is ticked is granted.
          </Text>
          <View style={styles.group} testID="consent-scope">
            {view.scopeChoices.map((choice) => (
              <ScopeRow
                key={choice.scope}
                line={choice.line}
                on={choice.granted}
                disabled={view.busy !== null}
                onToggle={(next) => onToggleScope(choice.scope, next)}
                testID={`consent-scope-${choice.scope}`}
              />
            ))}
          </View>
        </View>
      )}

      {view.withheldScopes.length > 0 ? (
        <View>
          <Text variant="rowSub" style={styles.plain}>
            {view.withheldScopes.length === 1
              ? "This client also asked for something you cannot grant here, so it will not be:"
              : "This client also asked for things you cannot grant here, so they will not be:"}
          </Text>
          <View style={styles.withheldList} role="list">
            {view.withheldScopes.map((choice) => (
              <WithheldRow key={choice.scope} line={choice.line} />
            ))}
          </View>
        </View>
      ) : null}

      {view.tier.isAChoice ? (
        <View>
          <FlowLabel>How much of this context it sees</FlowLabel>
          <Text style={styles.hint}>
            You can hand over the whole context, or keep anything you marked private out of it.
          </Text>
          <View style={styles.group} testID="consent-tier">
            {view.tier.options.map((option) => (
              <FlatRow
                key={option.value}
                label={option.label}
                detail={option.detail}
                on={view.tier.isAChoice && view.tier.selected === option.value}
                role="radio"
                disabled={view.busy !== null}
                onPress={() => onChooseTier(option.value)}
                testID={`consent-tier-${option.value}`}
              />
            ))}
          </View>
        </View>
      ) : (
        <View>
          <FlowLabel>How much of this context it sees</FlowLabel>
          <Text variant="rowSub" style={styles.plain} testID="consent-tier-single">
            {tierStatement(view)}
          </Text>
        </View>
      )}

      <Text variant="foot" style={styles.muted}>
        Your notes stay in your own bucket. This grants an app the right to read and write
        through Context — it does not move a file, and revoking it stops access immediately.
      </Text>

      {view.error ? (
        <FormError headline={view.error.headline} next={view.error.next} style={styles.error} />
      ) : null}

      <Button
        label={view.busy === "approve" ? "Approving…" : "Approve"}
        kind="primary"
        size="lg"
        style={styles.full}
        disabled={!view.canApprove}
        accessibilityLabel={`Approve ${view.clientName} access${
          selected ? ` to ${atName(selected.slug)}` : ""
        }`}
        onPress={() => onDecide("approve", view.selectedContextId, view.grantedScopes)}
        trailing={
          view.busy === "approve" ? <ActivityIndicator color={colors.ink} size="small" /> : null
        }
        testID="consent-approve"
      />
      <Button
        label={view.busy === "deny" ? "Refusing…" : "Deny"}
        kind="quiet"
        size="lg"
        style={styles.full}
        disabled={view.busy !== null}
        accessibilityLabel={`Deny ${view.clientName} access`}
        onPress={() => onDecide("deny", null, [])}
        trailing={view.busy === "deny" ? <ActivityIndicator color={colors.text} size="small" /> : null}
        testID="consent-deny"
      />

      {view.selectedContextId === null ? (
        <Text variant="rowSub" style={styles.plain} role="status">
          Pick a context above before approving.
        </Text>
      ) : view.scopeChoices.length > 0 && !view.canApprove && view.busy === null ? (
        <Text variant="rowSub" style={styles.plain} role="status">
          Nothing is ticked, so approving would grant nothing. Tick at least one, or refuse.
        </Text>
      ) : null}
    </FlowPage>
  );
}

/**
 * One flat row with a hairline under it: the label on the left, plain words on
 * the right, and the row's state carried by `aria-checked` and weight, not by a
 * box or a capsule. Used for the one-of-several choices (context, privacy tier).
 */
function FlatRow({
  label,
  detail,
  on,
  role,
  disabled,
  onPress,
  testID,
}: {
  label: string;
  detail?: string;
  on: boolean;
  role: "radio";
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      role={role}
      aria-checked={on}
      accessibilityState={{ checked: on, disabled }}
      accessibilityLabel={detail ? `${label}. ${detail}` : label}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Text style={[styles.rowLabel, on && styles.rowLabelOn]}>{label}</Text>
      {detail ? (
        <Text variant="rowSub" style={styles.rowDetail}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** One requested operation: the sentence on the left, its plain-words clause, and the shared Switch. */
function ScopeRow({
  line,
  on,
  disabled,
  onToggle,
  testID,
}: {
  line: ScopeLine;
  on: boolean;
  disabled: boolean;
  onToggle: (next: boolean) => void;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.row}>
      <View style={styles.scopeText}>
        <Text style={styles.rowLabel}>{line.sentence}</Text>
        {line.detail ? (
          <Text variant="rowSub" style={styles.rowDetail}>
            {line.detail}
          </Text>
        ) : null}
      </View>
      <Switch value={on} onValueChange={onToggle} label={line.sentence} disabled={disabled} testID={testID} />
    </View>
  );
}

/**
 * The tier, stated rather than asked, when there is only one on offer.
 *
 * Two different facts share this line and they must not be blurred: a person
 * who has not picked a context yet is told we do not know, and a person whose
 * role cannot reach private notes is told the tier *and* why it is not a
 * question. Neither of them is "team access, as chosen".
 */
function tierStatement(view: Extract<ConsentView, { kind: "ready" }>): string {
  if (view.tier.selected === "unknown") {
    return "Pick a context above and this will say exactly which notes are included.";
  }
  return (
    "Team notes only — anything marked private stays invisible to this client. " +
    "Only a context's owner can hand over private notes, and this context is not yours to that extent."
  );
}

/** Asked for, and not handed over here: a plain sentence, no glyph. */
function WithheldRow({ line }: { line: ScopeLine }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.withheldRow} role="listitem">
      <Text variant="rowSub">{line.sentence}</Text>
    </View>
  );
}

/** Expo Router hands back `string | string[]` for a query parameter. */
function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

/** Re-exported for the tests and for anything typing a fixture request. */
export type { AuthorizationRequest };

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    full: { alignSelf: "stretch" },
    lede: { fontSize: t.body, lineHeight: leading(t.body, 1.55), color: colors.text2, textAlign: "center", marginTop: space.x2 },
    ledeStrong: { color: colors.text, fontWeight: "600" },
    hint: { marginTop: space.x2, fontSize: t.ui, lineHeight: leading(t.ui, 1.55), color: colors.text2 },
    plain: { marginTop: space.x2, color: colors.text2, lineHeight: leading(t.ui, 1.55) },
    muted: { color: colors.muted, lineHeight: leading(12.5, 1.6) },
    group: { marginTop: space.x2, borderTopWidth: 1, borderColor: colors.line },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingVertical: space.x3,
      borderBottomWidth: 1,
      borderColor: colors.line,
    },
    pressed: { opacity: 0.6 },
    rowLabel: { flexShrink: 1, fontSize: t.ui, lineHeight: leading(t.ui, 1.45), color: colors.text2 },
    rowLabelOn: { color: colors.text, fontWeight: "600" },
    rowDetail: { marginLeft: "auto", textAlign: "right", color: colors.text2, flexShrink: 1 },
    scopeText: { flex: 1, minWidth: 0, gap: space.x1 },
    withheldList: { marginTop: space.x2, gap: space.x2, opacity: 0.6 },
    withheldRow: { paddingVertical: space.x1 },
    error: { marginTop: space.x2 },
  });
