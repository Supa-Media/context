import { NotificationSettings } from "../../notifications/NotificationSettings";
import { useState } from "react";
import { useCopy } from "../../design/useCopy";
import type { SetupAgent } from "../../agentSetup/guides";
import { ConnectClients } from "../clients/ConnectClients";
import { ClientGroupRow } from "../clients/ClientGroupRow";
import { groupClients } from "../clients/grouped";
import { LiveDeleteAccountCard } from "./LiveDeleteAccountCard";
import { atName } from "../format";
import type { ConsoleData } from "../types";
import { RowButton, SettingsGroup, SettingsPage, SettingsRow } from "./rows/SettingsRow";
import { settingsSectionLabel, type SettingsSectionKey } from "./sections";
import { MachinesCard } from "./panels/MachinesCard";
import { AppVersionCard } from "./panels/AppVersionCard";
import { BlockedPeopleCard } from "./panels/BlockedPeopleCard";
import { SignInEmailsCard } from "./panels/SignInEmailsCard";
import { GoogleSignInCard } from "./panels/GoogleSignInCard";
import { AccountSafetyCard } from "./panels/AccountSafetyCard";
import { PhoneCard } from "./panels/PhoneCard";
import { SpellingSettings } from "./panels/SpellingSettings";
import { TexPanel } from "./panels/TexPanel";
import { YourPicture } from "./panels/YourPicture";
import { YourNameField } from "./panels/YourNameField";
import { UsernameRows } from "./panels/UsernameRows";
import { MessagesPanel } from "./panels/MessagesPanel";
import { FeedbackSettings } from "../../feedback/FeedbackSettings";

/**
 * The settings that belong to the person rather than to one context.
 *
 * There were none. A storage binding hangs off a `workspaceId`, so settings
 * grew up per-context and everything account-shaped ended up wherever it fit:
 * deleting an account on a per-*context* pane next to "add a client", signing
 * out as a power glyph in the rail, and the endpoint — which reaches every
 * context its person is a live member of — filed under one of them.
 *
 * Nothing here is new behaviour. `ConnectClients`, `ClientRow` and
 * `DeleteAccountCard` are the Connections pane's, imported rather than
 * reimplemented, so the two surfaces cannot drift apart while both exist.
 */
export function AccountSection({
  section,
  data,
  onSignOutEverywhere,
  onOpenInvitation,
  onSelect,
  onSwitchContext,
  changeUsername = false,
}: {
  section: SettingsSectionKey;
  data: ConsoleData;
  /** Open the username row on its new-username box (`?change=username`, a link Tex texts). */
  changeUsername?: boolean;
  /** Opens a context's settings by handle: after a username change, the new one. */
  onSwitchContext?: (slug: string) => void;
  /** Open another section, for the row that links to Feedback. */
  onSelect?: (key: SettingsSectionKey) => void;
  /**
   * Absent on a surface with no session to end — the landing page's copy of
   * the console, and the fixture. A sign-out button that cannot sign anybody
   * out is the button `ClientRow`'s Revoke comment refuses to draw. This signs
   * every device out, this one included; signing out here only is the home's.
   */
  onSignOutEverywhere?: (signOutEveryDevice: () => Promise<unknown>) => Promise<void>;
  /** Answering an invitation is a navigation to `inviteHref(token)`. */
  onOpenInvitation?: (token: string) => void;
}) {
  /*
    Whether this person has a workspace of their own. An invited-only viewer is a
    first-class state — `identity.ts` exists partly to handle it — and for one,
    `viewer.name` is their sign-in email rather than a username.
  */
  const personal = data.contexts.find(
    (context) => context.kind === "personal" && context.role === "owner",
  );
  const owned = personal !== undefined;

  if (section === "feedback") return <FeedbackSettings workspaceId={personal?.id ?? null} endpoint={data.endpoint} />;
  if (section === "spelling") return <SpellingSettings />;
  if (section === "notifications") {
    return (
      <SettingsPage title={settingsSectionLabel("notifications")}>
        <NotificationSettings ownPage />
      </SettingsPage>
    );
  }
  if (section === "tex") return <TexPanel workspaceId={personal?.id ?? null} handle={personal?.slug ?? null} onSelect={onSelect} />;
  if (section === "messages") return <MessagesPanel owned={owned} workspaceId={personal?.id ?? null} />;

  if (section === "invitations") {
    const invitations = data.invitations ?? [];
    return (
      <SettingsPage title={settingsSectionLabel("invitations")}>
        <SettingsGroup>
          {invitations.length === 0 ? <SettingsRow icon="mail" title={data.loading ? "Loading" : "Nothing pending"} /> : null}
          {invitations.map((invitation) => (
            /*
              Answering is deliberately a navigation rather than a button that
              accepts in place: `nav.ts` routes an invitation through
              `inviteHref(token)`, which is the surface that states what is
              being joined and by whom before anything is accepted.
            */
            <SettingsRow
              key={invitation.token}
              icon="people"
              title={atName(invitation.slug)}
              value="Invited you"
              control={
                <RowButton
                  label="Open"
                  accessibilityLabel={`Open the invitation to ${atName(invitation.slug)}`}
                  disabled={onOpenInvitation === undefined}
                  onPress={onOpenInvitation === undefined ? undefined : () => onOpenInvitation(invitation.token)}
                  testID={`settings-invitation-${invitation.slug}`}
                />
              }
            />
          ))}
        </SettingsGroup>
      </SettingsPage>
    );
  }

  /*
    Profile is the fall-through rather than another `if`: an unknown account
    key lands on the person's own screen, which is the safe answer.
  */
  return (
    <SettingsPage title={settingsSectionLabel("profile")}>
      <SettingsGroup title="You">
        {/* The person's own picture; a photo here is saved with the account. */}
        <YourPicture />
        {/* Their own name on the account, full name included; Tex changes it by text too (Dev2, 2026-11-25). */}
        <YourNameField />
        {/* A username can be changed twice, and the old one stays theirs (Dev2, 2026-11-22). Not in the demo. */}
        {owned && personal !== undefined && !data.demo ? (
          <UsernameRows username={personal.slug} onRenamed={onSwitchContext} startEditing={changeUsername} />
        ) : (
          <SettingsRow icon="link" title={owned ? "Username" : "Signed in as"} value={data.viewer.name} />
        )}
      </SettingsGroup>

      <SettingsGroup title="Sign-in">
        {/* Every email this person signs in with (Dev2, 2026-10-09). */}
        <SignInEmailsCard />
        {/* The Google account this one signs in with, when the one sign-in attached one (step 3). */}
        <GoogleSignInCard />
        {/* The phone, which changes only after an emailed code (Dev2, 2026-10-12). */}
        <PhoneCard />
      </SettingsGroup>

      {/* Who is signed in, and what "This wasn't me" left paused (Dev2, 2026-10-12). */}
      <AccountSafetyCard onSignOutEverywhere={onSignOutEverywhere} />
      {/*
        The Macs that can save here. Drawn only when there is one. A machine
        grant can save into private notes, so taking it away has to stay
        reachable from the phone in somebody's hand.
      */}
      <MachinesCard />
      {/* Its own page holds it too; here as well because Tex sends people to Profile for it (`capabilities.generated.json`). */}
      {data.demo ? null : <NotificationSettings />}
      {/* Who this person blocked, with Unblock. Drawn only when there is somebody. */}
      <BlockedPeopleCard />
      {/* Which copy of the phone app is running, and Check for update. Nothing on the web. */}
      <AppVersionCard />

      {/* Absent in the demo, where there is no account to delete. Sign out is on the home. */}
      {data.deleteAccount ? (
        <SettingsGroup title="Account">
          <LiveDeleteAccountCard data={data} deleteAccount={data.deleteAccount} />
        </SettingsGroup>
      ) : null}
    </SettingsPage>
  );
}

/**
 * AI apps: the ones holding a grant, one row each, and a row that opens every
 * client's own setup.
 *
 * Account-scoped: a connection reaches every workspace its person is a live
 * member of, so the address is the bare one, not a per-context URL.
 */
export function ConnectedAppsCard({
  data,
  onConnectAgent,
}: {
  data: ConsoleData;
  /** The full screen Claude/ChatGPT setup, where it can open. */
  onConnectAgent?: (agent: SetupAgent) => void;
}) {
  const [picking, setPicking] = useState(false);
  const copy = useCopy(data.endpoint);
  const groups = groupClients(data.clients);

  return (
    <SettingsGroup title="AI apps">
      {(data.loading || data.clientsKnown === false) && groups.length === 0 ? <SettingsRow icon="grid" title="Loading" /> : null}
      {/* One row per app, not per grant: see `grouped.ts`. */}
      {groups.map((group) => (
        <ClientGroupRow key={group.name} group={group} />
      ))}
      <SettingsRow
        icon="plus"
        title={groups.length === 0 ? "Connect an app" : "Another app"}
        value="Claude, ChatGPT, Grok Build"
        control={
          <RowButton
            label={picking ? "Done" : "Connect"}
            expanded={picking}
            onPress={() => setPicking((open) => !open)}
            accessibilityLabel={picking ? "Close the list of apps" : "Connect an app"}
            testID="connect-an-app"
          />
        }
      />
      {picking ? <ConnectClients endpoint={data.endpoint} clients={data.clients} onConnectAgent={onConnectAgent} /> : null}
      <SettingsRow
        icon="link"
        title="Connect by address"
        value={data.endpoint.replace(/^https:\/\//, "")}
        valueTestID="settings-endpoint"
        control={<RowButton label={copy.label} accessibilityLabel="Copy your address" onPress={copy.copy} />}
      />
    </SettingsGroup>
  );
}
