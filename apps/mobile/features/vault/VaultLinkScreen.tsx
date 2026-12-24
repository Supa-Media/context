import { useState } from "react";
import { ActivityIndicator, StyleSheet, View, useWindowDimensions } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAction, useConvexAuth, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { Button } from "../design/components/Button";
import { Card } from "../design/components/Card";
import { FieldList } from "../design/components/Field";
import { FormError } from "../design/components/Input";
import { Text } from "../design/components/Text";
import { clamp, leading, pointerType as t } from "../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../design/theme";
import { InvitePage } from "../invite/LinkPage";
import { Title } from "../invite/Title";
import { firstParam } from "../invite/invite";
import { useSwitchAccount } from "../auth/useSwitchAccount";
import { VaultAddForm, type VaultDraft, type VaultInitialDraft } from "./VaultAddForm";
import { VaultViewPage } from "./VaultViewPage";
import { VaultWhoCanUse } from "./VaultWhoCanUse";
import { useVaultLinkFlow } from "./useVaultLinkFlow";
import {
  PREFILL_KEYS,
  atHandle,
  defaultShare,
  resolveVaultLinkView,
  shareChoices,
  type EntryType,
  type RawPrefill,
  type ShareChoice,
  type VaultLinkView,
  type VaultWorkspace,
} from "./vaultLink";

/**
 * `/vault/<token>`: the page Tex texts when it needs a login or a secret
 * saved, shared or seen.
 *
 * Owns its own sign-in gate, like `/texts/<token>`, so a signed-out visitor
 * goes to `/login?next=/vault/<token>?name=…` and comes straight back with the
 * agent's prefills intact. The request is described once per visit; nothing
 * is saved, shared or revealed until the person presses the button. Revealed
 * values live in this screen's state while it is open, and nowhere else.
 */
export function VaultLinkScreen() {
  const styles = useThemedStyles(makeStyles);
  const params = useLocalSearchParams<Record<"token" | (typeof PREFILL_KEYS)[number], string | string[]>>();
  const token = firstParam(params.token);
  const prefill: RawPrefill = {};
  for (const key of PREFILL_KEYS) prefill[key] = firstParam(params[key]);
  const auth = useConvexAuth();
  const describe = useAction(api.functions.vault.describeVaultRequest);
  const save = useAction(api.functions.vault.saveVaultLogin);
  const share = useAction(api.functions.vault.confirmVaultShare);
  const reveal = useAction(api.functions.vault.revealVaultEntry);
  const invite = useMutation(api.functions.vaultChatLinks.inviteFromVaultLink);
  const switchAccount = useSwitchAccount();
  const { described, outcome, setOutcome, onSave, onShare, onReveal } = useVaultLinkFlow(token, auth.isAuthenticated, {
    describe: (link) => describe({ token: link }),
    save: (link, draft) => save({ token: link, ...draft }),
    share: (link) => share({ token: link }),
    reveal: (link) => reveal({ token: link }),
  });

  const view = resolveVaultLinkView({ token, auth, prefill, described, outcome });
  if (view.kind === "wait") return <View style={styles.ground} />;
  if (view.kind === "signIn") return <Redirect href={view.href} />;

  return (
    <InvitePage testID="vault-link-page">
      <VaultLinkBody
        view={view}
        onSave={onSave}
        onShare={onShare}
        onReveal={onReveal}
        onDecline={() => setOutcome({ kind: "declined" })}
        onSwitchAccount={switchAccount}
        onInvite={token === null ? undefined : (handle) => invite({ token, handle })}
      />
    </InvitePage>
  );
}

/** Every state but the redirects, drawable without a session. */
export function VaultLinkBody({
  view,
  onSave,
  onShare,
  onReveal,
  onDecline,
  onSwitchAccount,
  onInvite,
  initialDraft,
}: {
  view: VaultLinkView;
  onSave: (draft: VaultDraft) => Promise<boolean>;
  onShare: () => void;
  onReveal: () => void;
  onDecline: () => void;
  /** Sign out, then go to `href`: sign-in, and back to this link. */
  onSwitchAccount: (href: string) => void;
  /** "Add" beside somebody in the chat who isn't in the workspace. */
  onInvite?: (handle: string) => Promise<"invited" | "already">;
  /** Previews only: a form already typed into. */
  initialDraft?: Partial<VaultInitialDraft>;
}) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const { width } = useWindowDimensions();
  const titleSize = clamp(26, 2.9, 36, width);

  switch (view.kind) {
    case "wait":
    case "signIn":
      return null;
    case "loading":
      return (
        <Card>
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.text2} size="small" />
            <Text variant="rowSub">Opening your link…</Text>
          </View>
        </Card>
      );
    case "dead": {
      const signInAgain = view.signInAgain;
      return (
        <View>
          <Ending testID={`vault-link-${view.reason === "notYours" ? "not-yours" : "dead"}`} titleSize={titleSize} title={view.headline}>
            {view.detail}
          </Ending>
          {signInAgain === undefined ? null : (
            <Button
              label="Sign in as someone else"
              variant="accent"
              style={styles.switchAccount}
              onPress={() => onSwitchAccount(signInAgain)}
              testID="vault-link-switch-account"
            />
          )}
        </View>
      );
    }
    case "add":
      return <AddPage view={view} titleSize={titleSize} onSave={onSave} onInvite={onInvite} initialDraft={initialDraft} />;
    case "saved":
      return (
        <Ending testID="vault-link-saved" titleSize={titleSize} title={view.chatLabel === null ? "Saved" : `Saved for ${view.chatLabel}`}>
          {savedLine(view)}
        </Ending>
      );
    case "view":
      return <VaultViewPage view={view} titleSize={titleSize} onReveal={onReveal} />;
    case "share": {
      const who = atHandle(view.grantee);
      const sites = view.entry.sites.join(", ");
      return (
        <View testID="vault-link-share">
          <Title size={titleSize}>{`Share ${view.entry.name} with ${who}?`}</Title>
          <Text variant="heroSub" style={styles.sub}>
            {view.entry.type === "card"
              ? `After this, Tex can pay with it for ${who}${sites ? ` on ${sites}` : ""}, each time only after ${who} says yes to that payment. The card is never shown to their AI.`
              : view.entry.type === "secret"
                ? `After this, ${who} can see and copy its values, and Tex can paste them for ${who}${sites ? ` on ${sites}` : ""}. The values are never shown to their AI.`
                : `After this, Tex can sign ${who} and their assistants in${sites ? ` to ${sites}` : ""}. The password is filled in for them and never shown to their AI.`}
          </Text>
          <Card style={styles.facts}>
            <FieldList
              testIDPrefix="vault-share"
              fields={[
                ...(sites ? [{ label: view.entry.type === "card" ? "Pays on" : view.entry.type === "secret" ? "Fills on" : view.entry.sites.length > 1 ? "Sites" : "Site", value: sites }] : []),
                { label: "Workspace", value: view.workspace.name },
              ]}
            />
          </Card>
          {view.problem ? (
            <FormError headline={view.problem.headline} next={view.problem.next} style={styles.error} />
          ) : null}
          <View style={styles.decisions}>
            <Button
              label={view.busy ? "Sharing…" : "Share"}
              variant="accent"
              style={styles.decision}
              disabled={view.busy}
              accessibilityLabel={`Share ${view.entry.name} with ${who}`}
              onPress={onShare}
              trailing={view.busy ? <ActivityIndicator color={colors.ink} size="small" /> : null}
              testID="vault-share-confirm"
            />
            <Button
              label="Not now"
              variant="decision"
              style={styles.decision}
              disabled={view.busy}
              onPress={onDecline}
              testID="vault-share-decline"
            />
          </View>
        </View>
      );
    }
    case "shared":
      return (
        <Ending testID="vault-link-shared" titleSize={titleSize} title={`Shared with ${atHandle(view.grantee)}`}>
          {view.type === "secret" || view.type === "card"
            ? `${view.name} is theirs to use now. Go back to Messages.`
            : `Tex can now sign them in with ${view.name}. Go back to Messages.`}
        </Ending>
      );
    case "declined":
      return (
        <Ending testID="vault-link-declined" titleSize={titleSize} title="Not shared">
          Nothing changed. You can close this page.
        </Ending>
      );
  }
}

/** The add form under a heading that follows the Login / Secret switch. */
function AddPage({
  view,
  titleSize,
  onSave,
  onInvite,
  initialDraft,
}: {
  view: Extract<VaultLinkView, { kind: "add" }>;
  titleSize: number;
  onSave: (draft: VaultDraft) => Promise<boolean>;
  onInvite?: (handle: string) => Promise<"invited" | "already">;
  initialDraft?: Partial<VaultInitialDraft>;
}) {
  const styles = useThemedStyles(makeStyles);
  const [type, setType] = useState<EntryType>(initialDraft?.type ?? view.prefill.type);
  const [share, setShare] = useState<ShareChoice>(defaultShare(view.chat));
  const picking = shareChoices(view.chat, view.workspace).length > 1;
  const name = view.prefill.name;
  const title =
    type === "card"
      ? name
        ? `Save your ${name} card`
        : "Save a card"
      : type === "login"
        ? name
          ? `Save your ${name} login`
          : "Save a login"
        : name
          ? `Save your ${name} keys`
          : "Save a secret";
  return (
    <View testID="vault-link-add">
      <Title size={titleSize}>{title}</Title>
      <Text variant="heroSub" style={styles.sub}>
        {addLine(type, view.workspace, view.chat !== null)}
      </Text>
      <VaultAddForm
        prefill={view.prefill}
        initialDraft={initialDraft}
        busy={view.busy}
        problem={view.problem}
        // Sent only when there was a choice to make; with none, the server keeps it to its saver.
        onSave={(draft) => onSave(picking ? { ...draft, share } : draft)}
        onType={setType}
        whoCanUse={
          <VaultWhoCanUse chat={view.chat} workspace={view.workspace} value={share} onChange={setShare} onInvite={onInvite} busy={view.busy} />
        }
      />
    </View>
  );
}

function addLine(type: EntryType, workspace: VaultWorkspace, fromChat: boolean): string {
  const vault = workspace.kind === "personal" ? "your personal vault" : `the ${workspace.name} vault`;
  // Who can use it is picked below once there is a choice to make.
  const yours = workspace.kind === "personal" || fromChat ? "" : " Pick who can use it below.";
  if (type === "card") return `So Tex can pay at a checkout, each time only after you allow it. It goes in ${vault}.${yours}`;
  return type === "login"
    ? `So Tex can sign in for you. It goes in ${vault}.${yours}`
    : `API keys and environment variables, sealed in ${vault}. Tex sees their names, never their values.${yours}`;
}

function savedLine(view: Extract<VaultLinkView, { kind: "saved" }>): string {
  // Saved for a chat: Tex is woken in that chat and answers there, so nobody has to text "done".
  if (view.chatLabel !== null) {
    return view.type === "login" && view.site
      ? `Tex is signing in to ${view.site} now and will answer in the chat. You can close this page.`
      : "Tex carries on in the chat now. You can close this page.";
  }
  if (view.type === "login") return `Tex can sign in to ${view.site} for you now. Go back to Messages.`;
  if (view.type === "card") {
    return `Tex can fill ${view.name} at ${view.site ? `checkout on ${view.site}` : "a checkout"} now. Tex texts you before each payment, and fills the card only when you say yes. Go back to Messages.`;
  }
  if (view.site) return `Tex can paste ${view.name} into ${view.site} for you now, without seeing it. Go back to Messages.`;
  return `${view.name} is in your vault. When you need a value, ask Tex for a link to see it. Go back to Messages.`;
}

/** A state with nothing left to do here: a heading and one line. */
function Ending({
  titleSize,
  title,
  children,
  testID,
}: {
  titleSize: number;
  title: string;
  children: string;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View testID={testID}>
      <Title size={titleSize}>{title}</Title>
      <Text variant="heroSub" style={styles.sub}>
        {children}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground },
    sub: { marginTop: 14, fontSize: t.body, lineHeight: leading(t.body, 1.55) },
    loadingRow: { flexDirection: "row", alignItems: "center", gap: 11 },
    facts: { marginTop: 24 },
    error: { marginTop: 16 },
    switchAccount: { marginTop: 24 },
    decisions: { marginTop: 24, flexDirection: "row", gap: 12 },
    // Same size for both answers: saying no is a real answer, not the small print.
    decision: { flex: 1, alignSelf: "auto", justifyContent: "center" },
  });
