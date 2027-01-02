import type { ReactNode } from "react";
import { NotMeScreen, StopNewEmailScreen } from "../account/AccountLinkScreen";
import { EmailCheckScreen } from "../auth/EmailCheckScreen";
import { GmailFirstScreen } from "../auth/gmailFirst/GmailFirstScreen";
import { LoginScreen } from "../auth/LoginScreen";
import { CliConnectedBody } from "../cli/CliConnectedScreen";
import { ConnectCallbackBody } from "../connect/ConnectCallbackScreen";
import { connectLinkCopy } from "../connect/connectFlow";
import { ConnectLinkBody, ConnectLinkExpired, ConnectLinkNotYours } from "../connect/ConnectLinkScreen";
import { GithubCallbackBody } from "../console/files/data/GithubCallbackScreen";
import { ShopifyCallbackBody, type ShopifyPhase } from "../console/files/data/ShopifyCallbackScreen";
import { ShopifyInstallBody } from "../console/files/data/ShopifyInstallScreen";
import { GoogleCallbackBody } from "../console/google/GoogleCallbackScreen";
import { DeadLinkScreen } from "../app/DeadLinkScreen";
import { InstallPage } from "../install/InstallPage";
import { DeadEnd } from "../invite/InviteScreen";
import { privacyContent, supportContent, termsContent } from "../legal/content";
import { LegalPage } from "../legal/LegalPage";
import { Folder, Note, Unavailable, Unreached } from "../share/ShareScreen";
import type { SharedNote } from "../share/share";
import { TextsLinkBody } from "../texts/TextsLinkScreen";
import { VaultLinkBody } from "../vault/VaultLinkScreen";
import type { VaultChat, VaultLinkView } from "../vault/vaultLink";

/**
 * `/e2e-fixture?screen=link-page&at=<name>`: every page opened from a link, a
 * sign-in, or a way back from another app, one state at a time, on invented
 * people. They were in no fixture, so a scan of the fixtures passed them by and
 * they kept an older look (Dev, 2026-12-24).
 */
const none = () => {};
const personal = { handle: "ada", name: "Ada", kind: "personal" as const };
const harbor = { handle: "harbor-studio", name: "Harbor Studio", kind: "shared" as const };
const chat: VaultChat = {
  label: "Harbor trip",
  people: [
    { name: "You", handle: "ada", status: "you" },
    { name: "Mara", handle: "mara", status: "member" },
    { name: "Theo", handle: "theo", status: "not_member" },
  ],
  canInvite: true,
};
const entry = {
  type: "secret" as const,
  name: "Weather API key",
  sites: ["api.example.com"],
  fields: [
    { name: "WEATHER_API_KEY", perEnv: true, set: ["dev", "prod"] },
    { name: "Account id", perEnv: false, set: ["_"] },
  ],
};
const prefill = { name: "Weather", site: "", type: "login" as const, fields: [], envs: false, env: null };

function vault(view: VaultLinkView) {
  return (
    <VaultLinkBody view={view} onSave={async () => true} onShare={none} onReveal={none} onDecline={none} onSwitchAccount={none} onInvite={async () => "invited"} />
  );
}

const connect = (over: Partial<Parameters<typeof connectLinkCopy>[0]> = {}) =>
  connectLinkCopy({ providerName: "Slack", connectedTeams: [], available: true, ...over });

const targets = [
  { workspaceId: "w1", slug: "harbor-studio", displayName: "Harbor Studio" },
  { workspaceId: "w2", slug: "north-garden", displayName: "North Garden" },
];
const shopify = (phase: ShopifyPhase, signedIn: boolean | null = true, list = targets) => (
  <ShopifyCallbackBody phase={phase} signedIn={signedIn} targets={list} onSignIn={none} onNewWorkspace={none} onPick={none} />
);

const TEXT = "# Trip plan\n\nWe leave on Friday at 9.\n\n## Bring\n\n- Boots\n- A warm coat\n\n> Mara has the keys.\n";
const note: SharedNote = {
  path: "projects/trip-plan.md",
  text: TEXT,
  kind: "note",
  entries: [],
  entryPath: "projects/trip-plan.md",
  links: ["projects/packing-list.md"],
  openToAnyone: true,
  collecting: false,
  editableInContext: null,
};
const folder: SharedNote = {
  ...note,
  path: "projects/trip",
  text: null,
  kind: "folder",
  links: [],
  entries: [
    { path: "projects/trip/photos", name: "photos", kind: "folder" },
    { path: "projects/trip/packing-list.md", name: "packing-list.md", kind: "file" },
  ],
};

export const LINK_PAGES: Readonly<Record<string, () => ReactNode>> = {
  "vault-saved": () => vault({ kind: "saved", name: "Weather API key", site: "", type: "secret", sharedWith: "me", chatLabel: null }),
  "vault-saved-chat": () => vault({ kind: "saved", name: "Weather", site: "example.com", type: "login", sharedWith: "chat", chatLabel: "Harbor trip" }),
  "vault-loading": () => vault({ kind: "loading" }),
  "vault-add": () => vault({ kind: "add", workspace: personal, prefill, busy: false, problem: null, chat: null }),
  "vault-add-chat": () => vault({ kind: "add", workspace: harbor, prefill, busy: false, problem: null, chat }),
  "vault-add-key": () =>
    vault({ kind: "add", workspace: personal, prefill: { ...prefill, type: "secret", fields: ["WEATHER_API_KEY"], envs: true }, busy: false, problem: null, chat: null }),
  "vault-add-card": () => vault({ kind: "add", workspace: personal, prefill: { ...prefill, type: "card", name: "Team" }, busy: false, problem: null, chat: null }),
  "vault-share": () => vault({ kind: "share", workspace: harbor, grantee: "mara", entry, busy: false, problem: null }),
  "vault-shared": () => vault({ kind: "shared", name: "Weather API key", grantee: "mara", type: "secret" }),
  "vault-declined": () => vault({ kind: "declined" }),
  "vault-dead": () => vault({ kind: "dead", reason: "expired", headline: "This link has expired", detail: "Ask Tex for a new one." }),
  "vault-not-yours": () =>
    vault({ kind: "dead", reason: "notYours", headline: "This link is for someone else", detail: "Sign in as the person it was sent to.", signInAgain: "/login" }),
  "vault-view": () => vault({ kind: "view", workspace: personal, entry, env: "dev", revealed: null, busy: false, problem: null }),
  "vault-view-open": () =>
    vault({
      kind: "view",
      workspace: personal,
      entry,
      env: "dev",
      busy: false,
      problem: null,
      revealed: {
        type: "secret",
        name: entry.name,
        sites: entry.sites,
        username: "",
        password: "",
        fields: [
          { name: "WEATHER_API_KEY", perEnv: true, values: { dev: "fake-dev-value-000111222333" } },
          { name: "Account id", perEnv: false, values: { _: "acct_fake_42" } },
        ],
      },
    }),
  "texts-ready": () => <TextsLinkBody view={{ kind: "ready", message: "link 482913", phoneEnding: "0142", expiresAt: 0 }} />,
  "texts-dead": () => <TextsLinkBody view={{ kind: "dead", headline: "This link has expired", detail: "Text your Context again to get a new one." }} />,
  connect: () => <ConnectLinkBody copy={connect({ connectedTeams: ["Harbor Studio"] })} failure={null} busy={false} onContinue={none} />,
  "connect-off": () => <ConnectLinkBody copy={connect({ available: false })} failure={null} busy={false} onContinue={none} />,
  "connect-expired": () => <ConnectLinkExpired />,
  "connect-not-yours": () => <ConnectLinkNotYours onSwitchAccount={none} />,
  "connect-wait": () => <ConnectCallbackBody outcome={null} onLeave={none} />,
  "connect-done": () => <ConnectCallbackBody outcome={{ kind: "connected", teamName: "Harbor Studio" }} onLeave={none} />,
  "connect-refused": () => <ConnectCallbackBody outcome={{ kind: "denied" }} onLeave={none} />,
  "google-done": () => <GoogleCallbackBody state="done" onLeave={none} />,
  "google-failed": () => <GoogleCallbackBody state="failed" onLeave={none} />,
  "github-done": () => <GithubCallbackBody status="done" />,
  "github-request": () => <GithubCallbackBody status="request" />,
  "shopify-install": () => <ShopifyInstallBody problem={null} />,
  "shopify-pick": () => shopify({ kind: "pending", store: "harbor-goods.example" }),
  "shopify-none": () => shopify({ kind: "pending", store: "harbor-goods.example" }, true, []),
  "shopify-sign-in": () => shopify({ kind: "pending", store: "harbor-goods.example" }, false),
  "shopify-problem": () => shopify({ kind: "problem", line: "This Shopify install has expired. Open Context again from your Shopify admin." }),
  cli: () => <CliConnectedBody result="connected" onLeave={none} />,
  "cli-refused": () => <CliConnectedBody result="refused" onLeave={none} />,
  // With `&token=x` in the address, the ask; without it, a spent link.
  "not-me": () => <NotMeScreen />,
  "stop-new-email": () => <StopNewEmailScreen />,
  "invite-dead": () => <DeadEnd headline="This invitation has expired" detail="Ask whoever invited you to send it again." onLeaveForConsole={none} onLeaveForWelcome={none} />,
  "dead-link": () => <DeadLinkScreen />,
  "share-note": () => <Note note={note} bar={{}} onOpen={none} onEdit={none} address={null} foot={null} />,
  "share-folder": () => <Folder note={folder} bar={{}} onOpen={none} foot={null} />,
  "share-gone": () => <Unavailable />,
  "share-unreached": () => <Unreached bare={false} onRetry={none} />,
  "share-unreached-trying": () => <Unreached bare={false} trying onRetry={none} />,
  "share-unreached-site": () => <Unreached bare onRetry={none} />,
  login: () => <LoginScreen />,
  join: () => <LoginScreen join={{ kind: "invite", inviterHandle: "mara" }} />,
  "join-expired": () => <LoginScreen join={{ kind: "expired" }} />,
  "email-check": () => <EmailCheckScreen onUseGmail={none} />,
  "gmail-first": () => <GmailFirstScreen mode="primary" workspaceId="w1" mainEmail={null} onTypeEmail={none} />,
  "gmail-another": () => <GmailFirstScreen mode="another" workspaceId="w1" mainEmail="maya@example.com" gmails={["maya@example.com"]} />,
  terms: () => <LegalPage content={termsContent} />,
  privacy: () => <LegalPage content={privacyContent} />,
  support: () => <LegalPage content={supportContent} />,
  download: () => <InstallPage />,
};

export function LinkPagesFixture({ at }: { at: string | undefined }) {
  return LINK_PAGES[at ?? "vault-saved"]?.() ?? null;
}
