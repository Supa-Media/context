import { StyleSheet, View } from "react-native";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Text } from "../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { ConsentBody } from "../consent/ConsentScreen";
import {
  resolveConsentView,
  type AuthorizationRequest,
  type ConsentContext,
} from "../consent/state";
import { InviteBody } from "../invite/InviteScreen";
import { resolveInviteView, type PendingInvitation } from "../invite/invite";
import { JoinCard } from "../auth/JoinCard";
import { JoinHeading } from "../auth/JoinHeading";
import type { JoinVariant } from "../auth/joinInvite";
import type { EmailSignIn } from "../auth/useEmailSignIn";
import { CreateWorkspaceChrome } from "../workspace/CreateWorkspaceScreen";
import { WorkspaceNameStep } from "../workspace/steps/WorkspaceNameStep";
import type { CreateWorkspaceController } from "../workspace/useCreateWorkspace";

/*
  The four flow screens that are otherwise reachable only with a session, a
  parked request or an invitation: the consent screen, the single invitation,
  the join page for an invite link, and the new-workspace name step. Each is
  the screen's own body, given fixed fake data and no-op handlers, so the
  states can be shot in a browser with no backend. Timestamps are fixed
  numbers so the shots are stable. Every name here is invented.
*/

const NOW = 1_800_000_000_000;
const DAY = 24 * 60 * 60 * 1000;
const noop = () => {};

/* ── screen=consent ──────────────────────────────────────────────────────── */

const CONSENT_CONTEXTS: ConsentContext[] = [
  { id: "ws_fixture_maya", slug: "maya", role: "owner" },
  { id: "ws_fixture_northwind", slug: "northwind", role: "editor" },
  { id: "ws_fixture_garden", slug: "garden-club", role: "member" },
];

const CONSENT_REQUEST: AuthorizationRequest = {
  requestId: "req_fixture_consent",
  clientName: "Claude",
  redirectUri: "https://claude.ai/api/mcp/auth_callback",
  scope: "context:read context:search context:write context:capture context:attachments context:delete context:private context:audit",
  scopes: [
    "context:read",
    "context:search",
    "context:write",
    "context:capture",
    "context:attachments",
    "context:delete",
    "context:private",
    "context:audit",
  ],
  requestedWorkspaceSlug: "maya",
  workspaceSlug: "maya",
  expiresAt: NOW + 5 * 60 * 1000,
};

/** `screen=consent`: the asking state, three workspaces and eight requested operations. */
export function ConsentFixture() {
  const view = resolveConsentView({
    requestId: CONSENT_REQUEST.requestId,
    auth: { isLoading: false, isAuthenticated: true },
    request: CONSENT_REQUEST,
    contexts: CONSENT_CONTEXTS,
    chosenContextId: null,
    chosenScopes: null,
    chosenTier: null,
    decision: { kind: "idle" },
    now: NOW,
  });
  return (
    <ConsentBody
      view={view}
      onChooseContext={noop}
      onToggleScope={noop}
      onChooseTier={noop}
      onDecide={noop}
      onLeaveForConsole={noop}
      onLeaveForHome={noop}
    />
  );
}

/* ── screen=invite-one ───────────────────────────────────────────────────── */

const INVITE: PendingInvitation = {
  token: "tok_fixture_1",
  workspaceId: "ws_fixture_northwind",
  slug: "northwind",
  displayName: "Northwind",
  role: "editor",
  invitedBy: "usr_fixture_lin",
  invitedByHandle: "lin",
  createdAt: NOW - DAY,
  expiresAt: NOW + 6 * DAY,
};

/** `screen=invite-one`: one pending invitation to @northwind from @lin as an editor, ready to answer. */
export function InviteOneFixture() {
  const view = resolveInviteView({
    token: INVITE.token,
    auth: { isLoading: false, isAuthenticated: true },
    invitations: [INVITE],
    decision: { kind: "idle" },
    now: NOW,
  });
  return (
    <InviteBody
      view={view}
      now={NOW}
      onDecide={noop}
      onLeaveForConsole={noop}
      onLeaveForWelcome={noop}
    />
  );
}

/* ── screen=join ─────────────────────────────────────────────────────────── */

const JOIN_VARIANT: JoinVariant = { kind: "invite", inviterHandle: "lin" };

/**
 * `screen=join`: `/join/<token>` for a working invite. `JoinScreen` itself asks
 * Convex for the preview and renders `LoginScreen`, which needs the auth
 * provider; so this draws the same parts `LoginScreen` draws for `join` (the
 * centred column, the mark, `JoinHeading`) with the email step from `JoinCard`.
 */
export function JoinFixture() {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const flow = {
    step: "request",
    email: "",
    setEmail: noop,
    code: "",
    setCode: noop,
    password: "",
    setPassword: noop,
    submitting: false,
    error: null,
    resent: false,
    mailsCode: true,
    described: false,
    canSubmit: false,
    submitEmail: async () => {},
    resend: async () => {},
    verify: async () => {},
    verifyPassword: async () => {},
    offersPassword: false,
    usePassword: noop,
    sendUseFor: async () => {},
    changeEmail: noop,
  } satisfies EmailSignIn;
  return (
    <View style={[styles.ground, { backgroundColor: colors.ground }]}>
      <CenteredScroll testID="join-page">
        <View style={styles.column}>
          <View style={styles.form}>
            <Text variant="mark">
              Context
              <Text variant="mark" style={styles.suffix}>
                .lc
              </Text>
            </Text>
            <View style={styles.heading}>
              <JoinHeading variant={JOIN_VARIANT} />
            </View>
            <JoinCard flow={flow} ask={0} answered={{ current: 0 }} />
          </View>
        </View>
      </CenteredScroll>
    </View>
  );
}

/* ── screen=workspace-new ────────────────────────────────────────────────── */

/**
 * `screen=workspace-new`: the new-workspace page on its first step, the name
 * filled in and available. The controller is a fixed value: nothing here reads
 * a Convex query or a session.
 */
export function WorkspaceNewFixture() {
  const controller: CreateWorkspaceController = {
    step: "name",
    shape: { storage: "connected" },
    created: null,
    displayName: "Northwind",
    setDisplayName: noop,
    slug: "northwind",
    setSlug: noop,
    slugAuto: false,
    nameStatus: { kind: "available", normalized: "northwind" },
    creating: false,
    createFailure: null,
    canCreate: true,
    create: async () => {},
    connect: async () => ({ status: "connected" }),
    connectState: { kind: "idle" },
    managed: null,
    skipStorage: noop,
    continuePastStorage: noop,
    preset: "business",
    setPreset: noop,
    folders: [],
    setFolders: noop,
    folderErrors: {},
    applying: false,
    structureFailure: null,
    canApply: false,
    applyStructure: async () => {},
    skipStructure: noop,
    continuePastImage: noop,
    inviteDraft: "",
    setInviteDraft: noop,
    draftRole: "member",
    setDraftRole: noop,
    draftRejection: null,
    queued: [],
    addInvite: noop,
    dropInvite: noop,
    changeInviteRole: noop,
    sending: false,
    sendResult: null,
    sendInvites: async () => {},
    skipInvites: noop,
  };
  return (
    <CreateWorkspaceChrome step="name" shape={controller.shape}>
      <WorkspaceNameStep controller={controller} onCancel={noop} />
    </CreateWorkspaceChrome>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1 },
    column: { width: "100%", maxWidth: 480, alignSelf: "center", paddingVertical: 60 },
    form: { maxWidth: 360 },
    suffix: { color: colors.muted },
    heading: { marginTop: 32 },
  });
