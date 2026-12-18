import { useEffect, useRef, useState } from "react";
import { Linking, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DEVLOG_EXPLORING_DISCLAIMER, DEVLOG_SECTIONS, type DevlogWeek } from "@context/shared";
import { PressRow } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { layout, leading, pointerType, radii, space, touchType } from "../../design/tokens";
import { PLATFORM_ORIGIN } from "../../site/host";
import { DEVLOG_ROUTE, savedOn, shippedLines, type WhatsNewState } from "./whatsNew";
import { densityFor } from "../../app/frame";

/** The width of the panel at pointer widths: the projects side peek's. */
const PANEL_WIDTH = 440;

/**
 * What's new: the newest devlog week, beside the note on a pointer layout and
 * over the whole screen on a phone (the artboard, 2026-09-29).
 *
 * The four sections are the page's own, in the page's order and words.
 * Shipped shows five lines and a count, like the Discord post; the rest are
 * short and show in full. Exploring always carries its "ideas, not promises"
 * line and each item's "looking at:", because that is the rule, not styling.
 */
export function WhatsNewPanel({
  state,
  onClose,
  onRetry,
}: {
  state: WhatsNewState;
  onClose: () => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const insets = useSafeAreaInsets();
  const week = state.kind === "ready" || state.kind === "offline" ? state.week : null;
  // Focus lands on the panel itself, not its first button, so opening it draws no focus ring on Back; Tab still
  // reaches Back first, and its ring shows then (focus-visible: keyboard only).
  const panel = useRef<View>(null);
  useEffect(() => {
    if (Platform.OS === "web") (panel.current as unknown as HTMLElement | null)?.focus?.({ preventScroll: true });
  }, []);

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      {phone ? null : (
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: colors.scrim }]}
          onPress={onClose}
          accessibilityLabel="Close what's new"
          testID="whats-new-scrim"
        />
      )}
      <View
        ref={panel}
        role="dialog"
        aria-label="What's new"
        tabIndex={-1}
        style={[
          styles.panel,
          phone ? styles.phone : styles.side,
          phone ? { paddingTop: insets.top, paddingBottom: insets.bottom } : null,
        ]}
        testID="whats-new-panel"
      >
        <View style={styles.head}>
          {phone ? (
            <PressRow accessibilityLabel="Back" onPress={onClose} radius={radii.pill} style={styles.headButton}>
              <Icon name="chevronLeft" size={18} />
            </PressRow>
          ) : null}
          <Text style={styles.title} testID="whats-new-title">
            What's new
          </Text>
          {week ? (
            <Text variant="treeMeta" numberOfLines={1} style={styles.headMeta}>
              {weekLine(week.number, week.dates)}
            </Text>
          ) : null}
          {phone ? null : (
            <TextLink
              label="Close"
              tone="quiet"
              accessibilityLabel="Close what's new"
              onPress={onClose}
              style={styles.close}
              testID="whats-new-close"
            />
          )}
        </View>

        <ScrollView style={styles.scroll} contentContainerStyle={styles.body}>
          {state.kind === "loading" ? <Loading /> : null}
          {state.kind === "error" ? (
            <View style={styles.centred} testID="whats-new-error">
              <Text variant="rowTitle">Couldn't load what's new</Text>
              <View style={styles.links}>
                <Link label="Try again" onPress={onRetry} testID="whats-new-retry" />
                <Link label="Open the devlog" onPress={() => void Linking.openURL(`${PLATFORM_ORIGIN}${DEVLOG_ROUTE}`)} />
              </View>
            </View>
          ) : null}
          {state.kind === "none" ? (
            <View style={styles.centred}>
              <Text variant="rowTitle">No updates yet</Text>
              <Text variant="treeMeta">Weekly notes on what changed will show up here.</Text>
            </View>
          ) : null}
          {state.kind === "offline" ? (
            <View testID="whats-new-offline">
              <Text variant="treeMeta" style={styles.noticeText}>
                You're offline. This is the copy saved on {savedOn(state.savedAt)}.
              </Text>
            </View>
          ) : null}
          {week ? <Week week={week} /> : null}
        </ScrollView>

        {week ? (
          <View style={styles.foot}>
            <Link
              label="Read the full week"
              onPress={() => void Linking.openURL(`${PLATFORM_ORIGIN}${DEVLOG_ROUTE}`)}
              testID="whats-new-full-week"
            />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function Week({ week }: { week: DevlogWeek }) {
  const styles = useThemedStyles(makeStyles);
  const [expanded, setExpanded] = useState(false);
  const shipped = shippedLines(week, expanded);
  return (
    <View style={styles.week}>
      {DEVLOG_SECTIONS.map(({ key, heading }) => {
        const items = key === "shipped" ? shipped.lines : week.sections[key];
        return (
          <View key={key} style={styles.section} testID={`whats-new-${key}`}>
            <SectionTag label={heading} />
            {key === "exploring" && items.length > 0 ? (
              <Text variant="treeMeta" style={styles.disclaimer}>
                {sentenceCase(DEVLOG_EXPLORING_DISCLAIMER)}
              </Text>
            ) : null}
            {items.length === 0 ? (
              <Text variant="treeMeta" style={styles.muted}>Nothing this week</Text>
            ) : (
              items.map((item, index) => (
                <View key={`${key}-${index}`} style={styles.item}>
                  <Text variant="body" style={styles.itemText}>
                    {item}
                  </Text>
                </View>
              ))
            )}
            {key === "shipped" && shipped.more > 0 ? (
              <Link label={`${shipped.more} more`} onPress={() => setExpanded(true)} testID="whats-new-more" />
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

/**
 * A section's label: the page's words in sentence case, muted, with no dot, no
 * capsule and no colour of its own (rules.md, "eyebrow" labels).
 */
function SectionTag({ label }: { label: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text variant="eyebrow" style={styles.tagText}>
      {label.charAt(0).toUpperCase() + label.slice(1)}
    </Text>
  );
}

function Loading() {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.week} accessibilityLabel="Loading what's new" testID="whats-new-loading">
      {[40, 90, 75, 82, 60].map((width, index) => (
        <View key={index} style={[styles.bar, { width: `${width}%` }]} />
      ))}
    </View>
  );
}

/** A quiet link: muted words, no underline at rest (the shared `TextLink`). */
function Link({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return <TextLink label={label} tone="quiet" onPress={onPress} testID={testID} />;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { position: "absolute", backgroundColor: colors.ground, outlineStyle: "none" } as never,
    side: {
      top: 0,
      right: 0,
      bottom: 0,
      width: PANEL_WIDTH,
      maxWidth: "100%",
      borderLeftWidth: 1,
      borderLeftColor: colors.lineStrong,
      boxShadow: "-12px 0 32px rgba(0,0,0,.12)",
    },
    phone: { top: 0, right: 0, bottom: 0, left: 0 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      minHeight: 52,
      paddingHorizontal: space.x3,
      borderBottomWidth: 1,
      borderBottomColor: colors.line,
    },
    headButton: {
      width: layout.minTouchTarget,
      height: layout.minTouchTarget,
      alignItems: "center",
      justifyContent: "center",
    },
    /** The side panel's own title: sans 17 semibold, the mock's side-panel bar. */
    title: { fontSize: touchType.lede, lineHeight: leading(touchType.lede, 1.3), fontWeight: "600", color: colors.text },
    close: { marginLeft: "auto" },
    headMeta: { flexShrink: 1, flexGrow: 1 },
    scroll: { flex: 1 },
    body: { padding: space.x4, gap: space.x3 },
    week: { gap: space.x4 },
    section: { gap: space.x1 },
    tagText: { color: colors.muted, textTransform: "none", letterSpacing: 0, fontSize: pointerType.meta },
    muted: { color: colors.muted },
    disclaimer: { fontStyle: "italic", color: colors.muted },
    /** A flat row with a hairline under it: no bullet, no card. */
    item: {
      paddingVertical: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    itemText: { color: colors.text },
    centred: { alignItems: "center", gap: space.x2, paddingVertical: space.x6 },
    links: { flexDirection: "row", gap: space.x3 },
    noticeText: { color: colors.muted },
    bar: { height: 10, borderRadius: 5, backgroundColor: colors.surface3 },
    foot: {
      flexDirection: "row",
      paddingHorizontal: space.x3,
      paddingVertical: space.x2,
      borderTopWidth: 1,
      borderTopColor: colors.line,
    },
  });

/** "Week 42 · Oct 12 to Oct 18": the devlog writes its dates in lower case; the panel's line is sentence case (ui-guide 8). */
export function weekLine(number: number, dates: string | null | undefined): string {
  const days = (dates ?? "").replace(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b/g, (month) => month.charAt(0).toUpperCase() + month.slice(1));
  return days === "" ? `Week ${number}` : `Week ${number} · ${days}`;
}

/** The devlog's own lower-case voice, drawn in the app's sentence case: each sentence starts with a capital. */
export function sentenceCase(words: string): string {
  return words.replace(/(^|[.!?]\s+)([a-z])/g, (_, lead: string, letter: string) => lead + letter.toUpperCase());
}
