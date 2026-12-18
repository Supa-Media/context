import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useEffect, useState, type ReactNode } from "react";
import { useConvex } from "convex/react";
import { Overlay } from "../../design/components/Overlay";
import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";

import { space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { OrganizationSettings } from "./organization/OrganizationSettings";
import { organizationVisible } from "./organization/visibility";
import { SettingsPane } from "../panes/SettingsPane";
import { AccountSection } from "./AccountSections";
import { SettingsHome } from "./home/SettingsHome";
import { SellingSource } from "./liveRowValues";
import { atName } from "../format";
import type { CheckoutOutcome } from "@context/shared";
import { selectedContext, type ConsoleData } from "../types";
import {
  DEFAULT_SETTINGS_SECTION,
  isAccountSection,
  opensWhileEmpty,
  settingsSectionsFor,
  type SettingsSectionKey,
} from "./sections";
import { showPluginsSection } from "../plugins/experiment";
import type { SetupAgent } from "../../agentSetup/guides";
import { densityFor } from "../../app/frame";

/**
 * Settings, drawn over the context somebody is already looking at.
 *
 * It is no longer one scroll opening on an access key: the sections are
 * addressable, the list is the index, and the note behind the scrim keeps its
 * place in the URL. `SettingsPane` renders one block at a time when given a
 * `section`; this component owns the chrome around it, and `SettingsHome` owns
 * the index — including the argument for why the contexts are chips at the top
 * rather than rows at the bottom.
 *
 * The group headings are the point of the ordering. "Integrations" and "Your
 * notes" are questions a person can answer without knowing what a bucket is,
 * which the previous headings — Storage, Integrations, Email ingestion — were
 * not. A section absent from `settingsSectionsFor` is absent from the list
 * rather than disabled: a shared workspace has no capture address, and a
 * greyed row inviting somebody to press it is a worse answer than no row.
 */
export function SettingsOverlay({
  data,
  section,
  onSelect,
  onSwitchContext,
  onSignOut,
  onSignOutEverywhere,
  onOpenInvitation,
  onConnectAgent,
  onDismiss,
  returned = null,
  startOnList = false,
  changeUsername = false,
  inline = false,
}: {
  /**
   * Draw settings as a page inside the window (explorer, rail and status bar
   * stay), not as a full-window layer with its own "‹ Notes" bar (UI guide
   * section 4 and R10, Sayo's next round, Dec 9). The caller mounts it where
   * the note would be. Ignored on a phone, which pushes its own full page.
   */
  inline?: boolean;
  data: ConsoleData;
  section: SettingsSectionKey;
  /**
   * On a phone, open on the list rather than on `section`. The console sets
   * it when Settings was opened plainly (the gear, the account menu), and
   * leaves it off when somebody was sent to one page (the storage chip, an
   * upsell, the beta notice). A wide window draws both anyway and ignores it.
   */
  startOnList?: boolean;
  /** Open Profile's username row on its new-username box (`?change=username`, a link Tex texts). */
  changeUsername?: boolean;
  /**
   * What a return from Stripe said, carried from the route to the one panel
   * that reads it. Settings is addressed by query parameter, so the answer is
   * already in the URL the overlay was opened by — this is the wire from there
   * to Premium, rather than a leaf reaching for a router.
   */
  returned?: CheckoutOutcome | null;
  onSelect: (next: SettingsSectionKey) => void;
  /**
   * Open another context's settings. Absent where there is nowhere to
   * navigate — the landing page's console, and the fixture — in which case
   * the other contexts are still listed but pressing one does nothing.
   */
  onSwitchContext?: (slug: string) => void;
  /** Ends the session. Absent where there is none. */
  onSignOut?: () => void;
  /** Signs every device out, this one included (`useSignOutFlow`). */
  onSignOutEverywhere?: (signOutEveryDevice: () => Promise<unknown>) => Promise<void>;
  /** Answering an invitation is a navigation to `inviteHref(token)`. */
  onOpenInvitation?: (token: string) => void;
  /** Opens the full screen Claude/ChatGPT setup (`?connect=`) over settings. */
  onConnectAgent?: (agent: SetupAgent) => void;
  onDismiss: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const current = selectedContext(data);
  /*
    A phone shows the list, then the section, rather than both at once.

    Opened plainly (`startOnList`: the gear, the account menu) it starts on
    the list, the way every phone's Settings does (Dev2, 2026-10-15: "why
    does it open up in the general page first"). General is the default
    section only because a wide window has to draw *something* beside the
    list. Sent to a named page (the storage chip, Premium from an upsell,
    Feedback from the beta notice) it opens that page, with the list one
    press back.
  */
  const compact = densityFor(useWindowDimensions().width) === "compact";
  /*
    Since the one-page home (Dev2, 2026-11-12) a wide window opens on the home
    too: there is no sidebar any more, the home is the whole of the index, and
    a section is a page pushed over it with Back, the way a phone always did.
  */
  const [listing, setListing] = useState(startOnList);
  /*
    Plugins is deprecated in the console and absent unless this context is
    already using them, or the build turned the experiment on — the two
    reasons `showPluginsSection` holds together. Invitations is absent unless
    somebody is actually waiting for an answer: `data.invitations` is
    `undefined` until the query lands and `[]` when nothing is pending, and
    the row is absent for both. Both are computed here rather than in
    `settingsSectionsFor` because both are facts about `data`, and the
    catalogue is a pure list that has never seen a console.

    `?settings=invitations` with none waiting therefore falls back to the
    default section through `active` below, the same way a section this
    context does not have already does.
  */
  /*
    And Plan is absent unless this deployment sells (`SellingSource`): Context
    is free (decided by the owner, 2026-10-20). A stale `?settings=premium`
    therefore lands on the default section, like any other absent one. The
    one exception is a return from Stripe (`returned`), from a checkout opened
    before the switch: somebody who has just paid is owed the panel that
    acknowledges it.
  */
  const client = useConvex();
  const [selling, setSelling] = useState(false);
  const sellingKnowable = !data.demo && client !== undefined && current !== null;
  const sections = settingsSectionsFor(
    current?.kind === "personal" || current?.kind === "shared" ? current.kind : null,
    {
      plugins: showPluginsSection(data),
      organization: organizationVisible(current, data.demo),
      invitations: (data.invitations?.length ?? 0) > 0,
      premium: (sellingKnowable && selling) || returned !== null,
    },
  );

  /*
    A URL naming a section this context does not have — `?settings=sources` on
    a shared workspace — lands on the default rather than on nothing.

    The default by name, not `sections[0]`: the first row became an account
    section the moment one was prepended, so a positional fallback silently
    started answering "the section you asked for is gone" with AI apps.
  */
  /*
    Invitations is the exception: its row is absent while nothing is waiting,
    but a link naming it (an invitation already answered, a bookmark) opens its
    own page, which says "Nothing pending", rather than General (Urkel's
    settings audit S-B3, 2026-12-04). Plan and Plugins still fall back: they
    are absent by the owner's decisions (Context is free; plugins are
    deprecated in the console), not because they are empty.
  */
  const active =
    sections.some((entry) => entry.key === section) || opensWhileEmpty(section)
      ? section
      : DEFAULT_SETTINGS_SECTION;

  const account = isAccountSection(active);

  const list = (
    <SettingsHome
      data={data}
      sections={sections}
      onSelect={(next) => {
        onSelect(next);
        setListing(false);
      }}
      onSwitchContext={onSwitchContext}
      onSignOut={onSignOut}
    />
  );

  /*
    No health pill in the bar any more (2026-10-10). It was a "Connected" chip
    beside Back and Close on every section, restating what the list's Storage
    row already says ("Healthy"), and the owner called the screen cluttered.
    A broken bucket still announces itself on that row and on the Storage page.
  */
  const body = active === "organization" && current !== null ? (
    <OrganizationSettings key={current.id} context={current} />
  ) : account ? (
    <AccountSection
      section={active}
      data={data}
      changeUsername={changeUsername}
      onSignOut={onSignOut}
      onSignOutEverywhere={onSignOutEverywhere}
      onOpenInvitation={onOpenInvitation}
      onSwitchContext={onSwitchContext}
      onSelect={(next) => {
        onSelect(next);
        setListing(false);
      }}
    />
  ) : (
    <SettingsPane
      data={data}
      onClose={onDismiss}
      onSelect={(next) => {
        onSelect(next);
        setListing(false);
      }}
      section={active}
      returned={returned}
      onConnectAgent={onConnectAgent}
    />
  );

  const content = (
    <ScrollView
      contentContainerStyle={styles.body}
      keyboardShouldPersistTaps="handled"
      testID="settings-pane"
    >
      {!compact || account || active === "workspace" ? null : (
        /*
          Which workspace this page changes, on a phone, where the bar has no
          room for the breadcrumb. General opens with the address, so it skips it.
        */
        <Text variant="rowSub" style={styles.scope} testID="settings-scope">
          {atName(current?.slug ?? "this workspace")}
        </Text>
      )}
      {/* One 600 column on a wide window too, as the settings home (R10); a phone is already one column. */}
      {compact ? body : <View style={[styles.column, active === "organization" && styles.organizationColumn]}>{body}</View>}
    </ScrollView>
  );

  const sellingSource =
    sellingKnowable && current !== null ? (
      <SellingSource workspaceId={current.id} onSelling={setSelling} />
    ) : null;

  if (inline && !compact) {
    return (
      <InlineSettings onDismiss={onDismiss}>
        {sellingSource}
        {listing ? (
          list
        ) : (
          <ScrollView
            contentContainerStyle={styles.inlineBody}
            keyboardShouldPersistTaps="handled"
            testID="settings-pane"
          >
            <View style={[styles.column, active === "organization" && styles.organizationColumn]}>
              {/*
                The way back is an outline button labelled with the parent,
                inside the page's own column (R10), not a bar across the window.
              */}
              <Button
                kind="quiet"
                size="sm"
                label="Settings"
                accessibilityLabel="Back to settings"
                leading={<Icon name="chevronLeft" size={16} color={styles.backGlyph.color} />}
                onPress={() => setListing(true)}
                style={styles.back}
                testID="settings-overlay-back"
              />
              {body}
            </View>
          </ScrollView>
        )}
      </InlineSettings>
    );
  }

  return (
    <Overlay
      /*
        On the home, the page's own "Settings." is the title, drawn in the
        brand's serif, so the bar carries none. On a section the panel below
        carries the section's name as its one large heading, and the bar
        carries the way back to the home.
      */
      closeLabel={compact ? "Close settings" : "Back to your notes"}
      backLabel="Settings"
      onBack={listing ? undefined : () => setListing(true)}
      breadcrumb={
        compact || listing
          ? undefined
          : `${account ? "you" : atName(current?.slug ?? "")} / settings / ${active}`
      }
      onDismiss={onDismiss}
      testID="settings-overlay"
    >
      {sellingSource}
      {listing ? list : content}
    </Overlay>
  );
}

/**
 * Settings as a page in the window. Esc leaves it, as it leaves every page
 * opened over a note; the explorer and the path are the other ways out.
 */
function InlineSettings({ onDismiss, children }: { onDismiss: () => void; children: ReactNode }) {
  useEffect(() => {
    // Web only, and only where the document can be listened to (a phone has neither).
    if (Platform.OS !== "web" || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onDismiss();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onDismiss]);
  return (
    <View style={inlineStyles.page} testID="settings-overlay">
      {children}
    </View>
  );
}

const inlineStyles = StyleSheet.create({ page: { flex: 1, minHeight: 0 } });

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    scope: { marginBottom: space.x2, color: colors.muted },
    // One centred column on every settings path, as the mock draws it: the 600 page plus its padding.
    body: { padding: space.x6, paddingBottom: space.x8, width: "100%", maxWidth: 600 + space.x6 * 2, alignSelf: "center" },
    inlineBody: { flexGrow: 1, paddingHorizontal: space.x6, paddingTop: space.x6, paddingBottom: space.x8 },
    column: { width: "100%", maxWidth: 600, alignSelf: "center" },
    organizationColumn: { maxWidth: 1280 },
    back: { alignSelf: "flex-start", marginBottom: space.x4 },
    backGlyph: { color: colors.text2 },
  });
