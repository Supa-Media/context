import { useState } from "react";
import { View } from "react-native";
import { Redirect, useLocalSearchParams } from "expo-router";
import { useAction, useConvexAuth, useMutation } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import { FormError } from "../design/components/Input";
import { useColors } from "../design/theme";
import { FlowButton, FlowGroup, FlowPage } from "../flow/Flow";
import { FlowEnd, FlowWait } from "../flow/FlowEnd";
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
  const colors = useColors();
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
  if (view.kind === "wait") return <View style={{ flex: 1, backgroundColor: colors.noteSheet }} />;
  if (view.kind === "signIn") return <Redirect href={view.href} />;

  return (
    <VaultLinkBody
      view={view}
      onSave={onSave}
      onShare={onShare}
      onReveal={onReveal}
      onDecline={() => setOutcome({ kind: "declined" })}
      onSwitchAccount={switchAccount}
      onInvite={token === null ? undefined : (handle) => invite({ token, handle })}
    />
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
  switch (view.kind) {
    case "wait":
    case "signIn":
      return null;
    case "loading":
      return <FlowWait words="Opening your link…" testID="vault-link-page" />;
    case "dead": {
      const signInAgain = view.signInAgain;
      return (
        <FlowEnd
          icon={view.reason === "notYours" ? "person" : "link"}
          title={view.headline}
          testID={`vault-link-${view.reason === "notYours" ? "not-yours" : "dead"}`}
          action={
            signInAgain === undefined
              ? undefined
              : { label: "Sign in as someone else", onPress: () => onSwitchAccount(signInAgain), testID: "vault-link-switch-account" }
          }
        >
          {view.detail}
        </FlowEnd>
      );
    }
    case "add":
      return <AddPage view={view} onSave={onSave} onInvite={onInvite} initialDraft={initialDraft} />;
    case "saved":
      return (
        <FlowEnd icon={ICON[view.type]} title={view.chatLabel === null ? "Saved" : `Saved for ${view.chatLabel}`} testID="vault-link-saved">
          {savedLine(view)}
        </FlowEnd>
      );
    case "view":
      return <VaultViewPage view={view} onReveal={onReveal} />;
    case "share":
      return <SharePage view={view} onShare={onShare} onDecline={onDecline} />;
    case "shared":
      return (
        <FlowEnd icon="people" title={`Shared with ${atHandle(view.grantee)}`} testID="vault-link-shared">
          {view.type === "secret" || view.type === "card"
            ? `${view.name} is theirs to use now. Go back to Messages.`
            : `Tex can now sign them in with ${view.name}. Go back to Messages.`}
        </FlowEnd>
      );
    case "declined":
      return (
        <FlowEnd icon="lock" title="Not shared" testID="vault-link-declined">
          Nothing changed. You can close this page.
        </FlowEnd>
      );
  }
}

/** Each kind of entry's own drawing: a login and a secret are both keys. */
const ICON = { login: "key", secret: "key", card: "card" } as const satisfies Record<EntryType, string>;

/** Somebody else is asking to use an entry: what they would get, then the two answers. */
function SharePage({ view, onShare, onDecline }: { view: Extract<VaultLinkView, { kind: "share" }>; onShare: () => void; onDecline: () => void }) {
  const { entry, workspace, busy, problem } = view;
  const who = atHandle(view.grantee);
  const sites = entry.sites.join(", ");
  return (
    <FlowPage
      title={`Share ${entry.name} with ${who}?`}
      testID="vault-link-share"
      foot={
        <>
          <FlowButton label="Not now" disabled={busy} onPress={onDecline} testID="vault-share-decline" />
          <FlowButton
            kind="primary"
            label={busy ? "Sharing…" : "Share"}
            disabled={busy}
            accessibilityLabel={`Share ${entry.name} with ${who}`}
            onPress={onShare}
            testID="vault-share-confirm"
          />
        </>
      }
    >
      <FlowGroup>
        <SettingsRow
          icon="person"
          title={
            entry.type === "card"
              ? `Tex can pay with it for ${who}`
              : entry.type === "secret"
                ? `${who} can see and copy its values`
                : `Tex can sign ${who} and their assistants in`
          }
          value={
            entry.type === "card"
              ? `Each time, only after ${who} says yes to that payment`
              : entry.type === "secret"
                ? `Tex can paste them for ${who} too`
                : "The password is filled in for them"
          }
          wrap
        />
        <SettingsRow
          icon="shield"
          title={
            entry.type === "card"
              ? "The card is never shown to their AI"
              : entry.type === "secret"
                ? "The values are never shown to their AI"
                : "The password is never shown to their AI"
          }
          wrap
        />
        {sites ? (
          <SettingsRow icon="link" title={`Only on ${sites}`} wrap />
        ) : null}
        <SettingsRow icon="home" title={workspace.kind === "personal" ? "In your personal vault" : `In the ${workspace.name} vault`} wrap />
      </FlowGroup>
      {problem ? <FormError headline={problem.headline} next={problem.next} /> : null}
    </FlowPage>
  );
}

/** The add form under a heading that follows the Login / Secret switch. */
function AddPage({
  view,
  onSave,
  onInvite,
  initialDraft,
}: {
  view: Extract<VaultLinkView, { kind: "add" }>;
  onSave: (draft: VaultDraft) => Promise<boolean>;
  onInvite?: (handle: string) => Promise<"invited" | "already">;
  initialDraft?: Partial<VaultInitialDraft>;
}) {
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
    <FlowPage title={title} testID="vault-link-add">
      <FlowGroup>
        <SettingsRow icon={ICON[type]} title={goesIn(view.workspace)} value={addLine(type)} wrap />
      </FlowGroup>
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
    </FlowPage>
  );
}

function goesIn(workspace: VaultWorkspace): string {
  return workspace.kind === "personal" ? "Goes in your personal vault" : `Goes in the ${workspace.name} vault`;
}

function addLine(type: EntryType): string {
  if (type === "card") return "So Tex can pay at a checkout, each time only after you allow it";
  return type === "login" ? "So Tex can sign in for you" : "Tex sees the names, never the values";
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
