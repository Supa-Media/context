import { ROW_FACE } from "../design/components/ListRow";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useAction, useConvexAuth, useQueries, type RequestForQueries } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { FormError } from "../design/components/Input";
import { Switch } from "../design/components/Switch";
import { useThemedStyles, type Colors } from "../design/theme";
import { atName } from "../console/format";
import { EMPTY_QUERY_SPEC } from "../console/querySpec";
import { logoForHost } from "../console/settings/rows/appLogos";
import { RowPick, SettingsRow } from "../console/settings/rows/SettingsRow";
import type { SettingsIconName } from "../console/settings/rows/settingsDrawings";
import { WorkspaceMark } from "../console/WorkspaceMark";
import { CONSOLE_ROUTE, LANDING_ROUTE } from "../auth/redirect";
import { FlowButton, FlowGroup, FlowNote, FlowPage } from "../flow/Flow";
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
 *  - Allow and Don't allow are the **same button**, twice: neither is filled.
 *  - Nothing arrives pre-decided. No default action, no focused Allow, no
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

  /*
    `FlowPage` scrolls, and that is not optional: the browser this lands in is
    often a 390×700 phone that an AI client redirected somebody to, and with a
    list of workspaces the two buttons are below the fold.
  */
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
 * The screen, given an already-resolved view.
 *
 * Exported for the same reason `ConsoleShell` takes a `ConsoleData` and nothing
 * else: every state this can be in — including the ones that need an expired
 * request or a backend that threw — can then be rendered and looked at without
 * a Convex client, a session, or a parked authorization request.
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
  switch (view.kind) {
    case "wait":
    case "signIn":
      return null;

    case "loading":
      return (
        <Page title="Allow an app">
          <FlowNote>Checking this request…</FlowNote>
        </Page>
      );

    case "invalid":
      return (
        <Page
          title={view.headline}
          foot={
            <>
              <FlowButton label="Leave" accessibilityLabel="Back to Context.lc" onPress={onLeaveForHome} />
              <FlowButton label="My notes" accessibilityLabel="Go to your notes" onPress={onLeaveForConsole} />
            </>
          }
        >
          <FlowNote>{view.detail}</FlowNote>
        </Page>
      );

    case "noContext":
      return (
        <Page
          title="You need a workspace first"
          foot={
            <>
              <FlowButton label="Leave" accessibilityLabel="Back to Context.lc" onPress={onLeaveForHome} />
              <FlowButton label="Set up mine" accessibilityLabel="Set up your workspace" onPress={onLeaveForConsole} />
            </>
          }
        >
          <FlowNote>Set one up, then connect {view.clientName ?? "the app"} again.</FlowNote>
        </Page>
      );

    case "leaving":
      return (
        <Page title={view.choice === "approve" ? "Allowed" : "Not allowed"}>
          <FlowNote>Sending you back to {view.redirectTo}</FlowNote>
        </Page>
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

function Page({ title, foot, children }: { title: string; foot?: ReactNode; children: ReactNode }) {
  return (
    <FlowPage title={title} foot={foot} testID="consent-page">
      {children}
    </FlowPage>
  );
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
  const selected = view.contexts.find((context) => context.id === view.selectedContextId) ?? null;
  const logo = logoForHost(view.clientName, view.redirectHost);
  const busy = view.busy !== null;

  return (
    <Page
      title={`Allow ${view.clientName}?`}
      foot={
        <>
          <FlowButton
            label={view.busy === "deny" ? "Refusing…" : "Don't allow"}
            disabled={busy}
            accessibilityLabel={`Don't allow ${view.clientName}`}
            onPress={() => onDecide("deny", null, [])}
            testID="consent-deny"
          />
          <FlowButton
            label={view.busy === "approve" ? "Allowing…" : "Allow"}
            disabled={!view.canApprove}
            accessibilityLabel={`Allow ${view.clientName}${selected ? `, starting in ${atName(selected.slug)}` : ""}`}
            onPress={() => onDecide("approve", view.selectedContextId, view.grantedScopes)}
            testID="consent-approve"
          />
        </>
      }
    >
      <FlowGroup>
        {/* The host wraps rather than being cut: it is the one fact here nothing else checks. */}
        <SettingsRow
          {...(logo === undefined ? { icon: "plugin" as const } : { logo })}
          title={view.clientName}
          value={`Sends you back to ${view.redirectHost}`}
          wrap
          testID="consent-client"
        />
      </FlowGroup>

      <FlowGroup title="What it can do">
        {view.scopeChoices.map((choice) => (
          <SettingsRow
            key={choice.scope}
            icon={iconOf(choice.line)}
            title={titleOf(choice.line)}
            value={detailOf(choice.line)}
            wrap
            control={
              <Switch
                value={choice.granted}
                onValueChange={(next) => onToggleScope(choice.scope, next)}
                label={titleOf(choice.line)}
                disabled={busy}
                testID={`consent-scope-${choice.scope}`}
              />
            }
          />
        ))}
        {/* Shown, never offered: hiding it would conceal why their app half-works afterwards. */}
        {view.withheldScopes.map((choice) => (
          <SettingsRow key={choice.scope} icon={iconOf(choice.line)} title={titleOf(choice.line)} value="It asked, but you can't give this here" wrap />
        ))}
        {view.scopeChoices.length === 0 && view.withheldScopes.length === 0 ? (
          <SettingsRow icon="shield" title="Nothing" value="It only learns that you connected" />
        ) : null}
      </FlowGroup>

      <FlowGroup title="What it sees">
        <SettingsRow icon="home" title="Every workspace you're in" value="Now and later" testID="consent-reach" />
        <SettingsRow
          icon="shield"
          title="Private notes"
          value={privateLine(view)}
          wrap
          valueTestID="consent-tier-line"
          control={
            view.tier.isAChoice ? (
              <Switch
                value={view.tier.selected === "private"}
                onValueChange={(next) => onChooseTier(next ? "private" : "team")}
                label="Private notes"
                disabled={busy}
                testID="consent-tier-private"
              />
            ) : null
          }
        />
      </FlowGroup>

      <FlowGroup title="Where it starts" testID={view.contextIsAChoice ? "consent-context" : "consent-context-single"}>
        {view.contexts.map((context) => {
          const name = atName(context.slug);
          const chosen = context.id === view.selectedContextId;
          return (
            <SettingsRow
              key={context.id}
              picture={<WorkspaceMark label={name} size={ROW_FACE} />}
              title={name}
              value={roleWord(context.role)}
              chosen={view.contextIsAChoice && chosen}
              control={
                view.contextIsAChoice ? (
                  <RowPick chosen={chosen} name={name} disabled={busy} onPress={() => onChooseContext(context.id)} testID={`consent-context-${context.id}`} />
                ) : null
              }
            />
          );
        })}
      </FlowGroup>

      {view.error ? <FormError headline={view.error.headline} next={view.error.next} /> : null}
      {view.selectedContextId === null ? (
        <FlowNote>Pick a workspace first</FlowNote>
      ) : view.scopeChoices.length > 0 && !view.canApprove && !busy ? (
        <FlowNote>Turn on at least one thing it can do, or don't allow it</FlowNote>
      ) : null}
    </Page>
  );
}

const roleWord = (role: string) => role.charAt(0).toUpperCase() + role.slice(1);

/**
 * How much of a workspace it reads, on one line that follows the switch.
 *
 * Two cases have no switch and must not be blurred: with no workspace picked
 * yet we do not know, and a person who is not an owner is told why there is
 * nothing to press.
 */
function privateLine(view: Extract<ConsentView, { kind: "ready" }>): string {
  if (view.tier.selected === "unknown") return "Depends on the workspace";
  if (!view.tier.isAChoice) return "Stay hidden. Only an owner can share them";
  return view.tier.selected === "private" ? "It reads every note as you do" : "Stay hidden while this is off";
}

/** Reading and writing are said by the row; anything rarer keeps the sentence that explains it. */
const PLAIN: Readonly<Record<string, string>> = { read: "Read notes", write: "Create and edit notes" };
const titleOf = (line: ScopeLine) => PLAIN[line.id] ?? line.sentence;
const detailOf = (line: ScopeLine) => (PLAIN[line.id] === undefined ? line.detail : undefined);
const SCOPE_ICONS: Readonly<Record<string, SettingsIconName>> = { read: "note", write: "pencil", capture: "folder", delete: "trash" };
const iconOf = (line: ScopeLine): SettingsIconName => SCOPE_ICONS[line.id] ?? "bell";

/** Expo Router hands back `string | string[]` for a query parameter. */
function firstParam(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null;
  if (typeof value === "string" && value.length > 0) return value;
  return null;
}

/** Re-exported for the tests and for anything typing a fixture request. */
export type { AuthorizationRequest };

const makeStyles = (colors: Colors) => StyleSheet.create({ ground: { flex: 1, backgroundColor: colors.noteSheet } });
