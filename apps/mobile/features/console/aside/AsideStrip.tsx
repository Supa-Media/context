import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { AccessoryGlyph, type AccessoryGlyphName } from "../files/AccessoryGlyph";
import { Dot } from "../../design/components/Dot";
import { radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { Tex } from "../../chaos/Tex";
import { Text } from "../../design/components/Text";
import { ASIDE_TABS, type AsideTab } from "./tabs";
import { RAIL_PAGE_APPS, RAIL_PANEL_APPS, type RailPageApp } from "./railApps";
import { useMapRoute } from "../map/live/MapRouteContext";
import { useMailRoute, type MailRoute } from "../mail/page/MailRouteContext";
import { useOrgRoute } from "../organization/page/OrgRouteContext";
import { useNewMail } from "../mail/page/useNewMail";
import { NextUpCard, useNextUpCard } from "../../meetings/components/NextUpCard";
import type { CalendarEvent } from "../../meetings/protocol";
import { useRebuiltViews } from "../../meetings/rebuiltViews";

/**
 * The rail's drawing for each tab that has one; Tex draws its own figure
 * instead. Every button on the rail is drawn in Context's brush and Tex's
 * blue, as the file tree's own folders are (Dev2, 2026-11-21 roast: "the icons
 * on the right need to match our iconography on the left").
 */
const ICONS: Record<Exclude<AsideTab, "tex">, AccessoryGlyphName> = {
  activity: "people",
  note: "page",
  area: "page",
  meetings: "calendar",
  vault: "key",
  computers: "laptop",
};
/** The drawn rail's icon size: the file tree's folder icons' own. */
const GLYPH = 18;

/**
 * The right rail: a slim strip down the right edge with one button per tab,
 * there whether the panel is open or folded (Dev2, 2026-11-20: "the meeting
 * and tex icon just live forever in a thin right column"), so the panel has
 * no tab row of its own. Folded, a press on a tab unfolds the panel on that
 * tab and the panel button at the top unfolds it as it was. Open, the tab
 * showing is filled, a press on it folds the panel (as the panel button does)
 * and a press on another switches to it. The panel button mirrors the left
 * sidebar's own toggle, and a hairline divides the strip from the open panel
 * (Dev2, 2026-11-21 roast). Meetings is drawn in Tex's blue (Dev2, 2026-11-19:
 * "make blue?").
 * The marks the tab row carries (a meeting recording) stay here too, so
 * folding it never hides something running.
 *
 * The next meeting is a card beside the calendar button, which is lit while it
 * shows (`NextUpCard`). `onJoin` is what its Join button does; `null` draws no
 * card. It is kept down while the panel shows the Meetings tab, whose Today
 * list already has Join.
 */
export function AsideStrip({
  tabs,
  showing,
  recording,
  open = false,
  waiting = "",
  onUnfold,
  onFold = () => {},
  onSearch = null,
  vaultWaiting = false,
  onJoin = null,
}: {
  /** An AI waits for a yes on one of the vault's keys (its first use, or a card at a checkout). */
  vaultWaiting?: boolean;
  tabs: readonly AsideTab[];
  showing: AsideTab | null;
  recording: boolean;
  /** Whether the panel beside the rail is open; the tab showing is filled only then. */
  open?: boolean;
  /** How many asks wait for a yes, as `pendingCount` words it; rides on Tex, where they are answered. */
  waiting?: string;
  onUnfold: (tab: AsideTab | null) => void;
  onFold?: () => void;
  /** Open the search palette; `null` hides the magnifier (no context open). */
  onSearch?: (() => void) | null;
  /** Join the next meeting from its card; `null` (the default) draws no card. */
  onJoin?: ((meeting: CalendarEvent) => void) | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const mapRoute = useMapRoute();
  const mailRoute = useMailRoute();
  const orgRoute = useOrgRoute();
  const nextUp = useNextUpCard();
  const rebuilt = useRebuiltViews();
  const [rebuiltUp, setRebuiltUp] = useState(false);
  const cardHidden = open && showing === "meetings";
  const cardUp = onJoin !== null && (rebuilt !== null ? rebuiltUp : nextUp !== null && !cardHidden);
  // The full-page apps above the rule, each only where the console provides it.
  const pageButtons: Record<RailPageApp, ReactNode> = {
    search:
      onSearch !== null ? (
        <Pressable
          key="search"
          onPress={onSearch}
          accessibilityRole="button"
          accessibilityLabel="Search notes and names"
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.button, hovered && styles.hover]}
          testID="aside-strip-search"
        >
          <AccessoryGlyph name="search" size={GLYPH} color={colors.accent} />
        </Pressable>
      ) : null,
    // The live map, where the console provides its route; its button moved here from the file tree's toolbar.
    map:
      mapRoute !== undefined ? (
        <Pressable
          key="map"
          onPress={mapRoute.toggle}
          accessibilityRole="button"
          accessibilityLabel={mapRoute.open ? "Close the map" : "Map"}
          accessibilityState={{ selected: mapRoute.open }}
          aria-pressed={mapRoute.open}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.button, mapRoute.open && styles.current, hovered && styles.hover]}
          testID="aside-strip-map"
        >
          <AccessoryGlyph name="links" size={GLYPH} color={colors.accent} />
        </Pressable>
      ) : null,
    // Mail, under the map, where the console provides its route (the owner's boards, 2026-11-25).
    mail: mailRoute !== undefined ? <MailButton key="mail" mailRoute={mailRoute} /> : null,
    // The Organization app, under Mail (Seyi, 2026-12-25).
    org:
      orgRoute !== undefined ? (
        <Pressable
          key="org"
          onPress={orgRoute.toggle}
          accessibilityRole="button"
          accessibilityLabel={orgRoute.open ? "Close the organization" : "Organization"}
          accessibilityState={{ selected: orgRoute.open }}
          aria-pressed={orgRoute.open}
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.button, orgRoute.open && styles.current, hovered && styles.hover]}
          testID="aside-strip-org"
        >
          <AccessoryGlyph name="org" size={GLYPH} color={colors.accent} />
        </Pressable>
      ) : null,
  };
  return (
    <View style={[styles.strip, open && styles.stripBeside]} testID="aside-strip">
      <Pressable
        onPress={() => (open ? onFold() : onUnfold(null))}
        accessibilityRole="button"
        accessibilityLabel={open ? "Hide the side panel" : "Show the side panel"}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.button, hovered && styles.hover]}
        testID={open ? "aside-fold" : "aside-unfold"}
      >
        {/* The left sidebar's toggle, mirrored, for parity (Dev2, 2026-11-21 roast: "the arrow doesn't really work here"). */}
        <AccessoryGlyph name="panelRight" size={GLYPH} color={colors.accent} />
      </Pressable>
      {/*
        Above the rule, the full-page apps; below it, the side-panel apps
        (Dev, 2026-11-26, a standing rule). Which app sits where is
        `railApps.ts`, not this drawing.
      */}
      {RAIL_PAGE_APPS.map((app) => pageButtons[app])}
      {RAIL_PAGE_APPS.some((app) => pageButtons[app] !== null) ? <View style={styles.rule} testID="aside-strip-rule" /> : null}
      {/* Only the panel's own tabs are in the tab list; the buttons above it are not tabs. It draws no box. */}
      <View testID="aside-tablist" aria-label={open ? "Side panel" : undefined} role={open ? "tablist" : undefined} aria-orientation={open ? "vertical" : undefined} style={styles.tabs}>
        {ASIDE_TABS.filter((tab) => RAIL_PANEL_APPS.includes(tab.key) && tabs.includes(tab.key)).map((tab) => {
          // The calendar button is lit while the next-up card points at it, as it is when its panel shows.
          const lit = (open && tab.key === showing) || (tab.key === "meetings" && cardUp);
          const button = (
            <Pressable
              key={tab.key}
              onPress={() => (open && tab.key === showing ? onFold() : onUnfold(tab.key))}
              // Open, these are the panel's tabs; folded, buttons that open it.
              role={open ? "tab" : "button"}
              accessibilityState={{ selected: open && tab.key === showing }}
              aria-selected={open ? tab.key === showing : undefined}
              accessibilityLabel={
                tab.key === "meetings" && recording
                  ? `${tab.label}, recording`
                  : tab.key === "tex" && waiting !== ""
                    ? `${tab.label}, ${waiting} waiting`
                    : tab.label
              }
              style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.button, lit && styles.current, hovered && styles.hover]}
              // Open, a tab is the panel's tab (`aside-tab-*`); folded, the strip's.
              testID={open ? `aside-tab-${tab.key}` : `aside-strip-${tab.key}`}
            >
              {tab.key === "tex" ? (
                // Tex's figure, in ink, under the calendar: the rail's one drawing rather than an icon.
                <Tex chaos={0} size={22} testID="aside-strip-tex-figure" />
              ) : (
                <AccessoryGlyph name={ICONS[tab.key]} size={GLYPH} color={colors.accent} />
              )}
              {/* Recording, unless you are already reading Meetings: a mark on what you are looking at says nothing. */}
              {tab.key === "meetings" && recording && !(open && showing === "meetings") ? (
                <View style={styles.dot} testID="aside-tab-meetings-dot">
                  <Dot tone="crit" />
                </View>
              ) : null}
              {/* A key's ask waits for a yes: the vault is marked as the approved prototype drew it, until it is the tab showing. */}
              {tab.key === "vault" && vaultWaiting && !(open && showing === "vault") ? (
                <View style={styles.dot} testID="aside-tab-vault-dot">
                  <Dot tone="warn" />
                </View>
              ) : null}
              {tab.key === "tex" && waiting !== "" ? (
                <Text variant="treeMeta" style={styles.count} testID="aside-tab-tex-count">
                  {waiting}
                </Text>
              ) : null}
            </Pressable>
          );
          // The card is positioned from this box, so it points at the button and not at the strip.
          return tab.key === "meetings" ? (
            <View key={tab.key} style={styles.anchor}>
              {button}
              {rebuilt !== null && onJoin !== null ? <rebuilt.NextUp hidden={cardHidden} onJoin={onJoin} onUp={setRebuiltUp} /> : null}
              {rebuilt === null && cardUp && nextUp !== null && onJoin !== null ? <NextUpCard meeting={nextUp} onJoin={onJoin} /> : null}
            </View>
          ) : (
            button
          );
        })}
      </View>
    </View>
  );
}

/**
 * The Mail button, with a green dot while something new waits. Its own component so the mail it counts is asked
 * for only where the console provides the Mail route, never in a rail drawn without one.
 */
function MailButton({ mailRoute }: { mailRoute: MailRoute }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fresh = useNewMail(mailRoute);
  return (
    <Pressable
      onPress={mailRoute.toggle}
      accessibilityRole="button"
      accessibilityLabel={mailRoute.open ? "Close Agent Mail" : fresh > 0 ? `Agent Mail, ${fresh} new` : "Agent Mail"}
      accessibilityState={{ selected: mailRoute.open }}
      aria-pressed={mailRoute.open}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.button, mailRoute.open && styles.current, hovered && styles.hover]}
      testID="aside-strip-mail"
    >
      <AccessoryGlyph name="agentMail" size={GLYPH} color={colors.accent} />
      {fresh > 0 && !mailRoute.open ? (
        <View style={styles.dot} testID="aside-strip-mail-dot">
          <Dot tone="ok" />
        </View>
      ) : null}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strip: { width: 48, alignItems: "center", gap: space.x1, paddingTop: space.x2 },
    // Beside the open panel, a hairline between the rail and the panel, so the chat reads as its own column (Dev2, 2026-11-21 roast).
    stripBeside: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.line },
    // The strip lays the tabs out itself, as if this were not here.
    tabs: { display: "contents" },
    button: { width: 36, height: 36, borderRadius: radii.control, alignItems: "center", justifyContent: "center" },
    // The calendar button's box, so the next-up card can sit beside it (the card is `position: absolute` in here).
    anchor: { width: 36, height: 36, position: "relative" },
    // The tree's selected-row fill: `chrome` is the rail's own ground on paper, so a current tab drew nothing there.
    current: { backgroundColor: colors.rowSelected },
    hover: { backgroundColor: colors.chipFill },
    dot: { position: "absolute", top: 6, right: 6 },
    // The rule between the full-page apps and the side-panel apps: a full pixel in the stronger line, so the two groups read as two (Dev, 2026-11-26: "make the line a little more pronounced").
    rule: { width: 24, height: 1, backgroundColor: colors.lineStrong, marginVertical: space.x1 },
    count: {
      position: "absolute",
      top: -2,
      right: -4,
      minWidth: 16,
      paddingHorizontal: 4,
      borderRadius: radii.pill,
      overflow: "hidden",
      textAlign: "center",
      lineHeight: 16,
      backgroundColor: colors.accent,
      color: colors.ground,
    },
  });
