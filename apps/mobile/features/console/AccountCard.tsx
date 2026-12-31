import { useRef, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";

import { PressRow } from "../design/components/Button";
import { CutText } from "../design/components/CutText";
import { Text } from "../design/components/Text";
import { MARGIN } from "../design/components/popoverPlacement";
import { leading, radii, space, touchType } from "../design/tokens";
import { useThemedStyles, type Colors, type Shadows } from "../design/theme";
import { densityFor } from "../app/frame";
import { useShellTitleBandPx } from "../app/ShellTitleBandView";
import { HereMark } from "../design/components/HereMark";
import { useMenuKeys } from "../design/components/menuKeys";

/**
 * The card the account button opens: who you are, then the workspaces, then
 * what you can do. Discord's shape: it rises from the button at the foot of
 * the sidebar rather than dropping from the title bar.
 *
 * Presentation only. `SwitcherMenu` decides which rows exist and under which
 * conditions; this draws whatever it is handed, so the list cannot fork
 * between two surfaces.
 *
 * A `Modal` rather than `Menu`'s popover, because the popover is a list of
 * 28px text rows sized by arithmetic over their labels, and this card has a
 * header and workspace marks that arithmetic does not know about. The modal
 * gives the same dismissal a menu has: a press outside, Escape on the web
 * (react-native-web's `Modal` routes it to `onRequestClose`), and Back on
 * Android.
 */
export interface AccountCardRow {
  id: string;
  label: string;
  /** Spoken instead of `label`, when the row shows more than its words — a dot. */
  accessibilityLabel?: string;
  /** Quiet text after the label: "yours" on your own workspace. */
  detail?: string;
  /** Quiet words on a line of their own under the label, for what must never be cut: your role in a workspace. */
  line?: string;
  /** A workspace's mark, or an icon. */
  leading?: ReactNode;
  /** A small picture at the row's far edge, after `detail`: where a workspace lives. Say it in `accessibilityLabel` too. */
  trailing?: ReactNode;
  /**
   * The workspace you are in: a blue highlighter swipe behind its name, in
   * place of a tick (guide section 4, "Where you are").
   */
  checked?: boolean;
  danger?: boolean;
  /**
   * Something here is new to you: the name is drawn in bold, with no dot
   * (guide section 4, "bold names instead of dots").
   */
  badge?: boolean;
  /** Quieter words in the workspace group: Shared with me, New workspace (the mock's text2). */
  muted?: boolean;
  testID: string;
}

export interface AccountCardSection {
  key: string;
  rows: AccountCardRow[];
  /**
   * The quieter group (Settings and the exits): its words are text2, and a
   * hairline sits above it when another group is above.
   */
  quiet?: boolean;
}

/** The trigger's box in window coordinates, measured when it was pressed. */
export interface AccountCardAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Never narrower than this, however narrow the sidebar was dragged. */
export const CARD_MIN_WIDTH = 250;
/** The gap between the card and the button it came from. */
const LIFT = 6;

export type CardBox =
  | { left: number; width: number; maxHeight: number; bottom: number }
  | { left: number; width: number; maxHeight: number; top: number };

/**
 * Where the card goes: its left edge on the trigger's, at least as wide as the
 * trigger, pulled back inside the window when either side would clip.
 *
 * It rises from the button, which is where the product puts it — the bottom
 * left. A trigger in the top half of the window (a fixture's strip, a short
 * window) opens it downward instead, because a card that rose from there would
 * have nowhere to go.
 *
 * `topInset` is the Mac window's own buttons, which the system draws over
 * anything under them: a long list stops below them and scrolls.
 *
 * Pure so it can be checked without a renderer: every branch is a window edge.
 */
export function cardPlacement(
  anchor: AccountCardAnchor,
  view: { width: number; height: number },
  topInset = 0,
): CardBox {
  const width = Math.min(Math.max(CARD_MIN_WIDTH, anchor.width), view.width - MARGIN * 2);
  const left = Math.max(MARGIN, Math.min(anchor.x, view.width - MARGIN - width));
  const room = (space: number) => Math.max(0, space - LIFT - MARGIN);
  const above = room(anchor.y - topInset);
  const below = room(view.height - anchor.y - anchor.height);
  if (above >= below) {
    return { left, width, maxHeight: above, bottom: view.height - anchor.y + LIFT };
  }
  return { left, width, maxHeight: below, top: anchor.y + anchor.height + LIFT };
}

export function AccountCard({
  anchor,
  sections,
  onSelect,
  onDismiss,
  touch = false,
  name = "Account",
  testID = "account-card",
}: {
  anchor: AccountCardAnchor;
  sections: AccountCardSection[];
  onSelect: (id: string) => void;
  onDismiss: () => void;
  /** Opened by a finger (the phone): rows rise to Menu's 44 touch floor. */
  touch?: boolean;
  /** What a screen reader calls it. */
  name?: string;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const view = useWindowDimensions();
  const box = cardPlacement(anchor, view, useShellTitleBandPx());
  const card = useRef<View | null>(null);
  useMenuKeys(card);
  // A phone's page steps back behind an open menu, as it does behind the shared one.
  const compact = densityFor(view.width) === "compact";

  return (
    <Modal aria-label={name} transparent visible animationType="none" onRequestClose={onDismiss}>
      <Pressable
        tabIndex={-1}
        style={[StyleSheet.absoluteFill, compact && styles.fade]}
        onPress={onDismiss}
        accessibilityLabel={`Close ${name.toLowerCase()} menu`}
        testID={`${testID}-scrim`}
      />
      <View
        ref={card}
        role="menu"
        aria-label={name}
        style={[styles.card, box]}
        testID={testID}
      >
        <ScrollView style={styles.scroll} contentContainerStyle={styles.sections}>
          {sections
            .filter((section) => section.rows.length > 0)
            .map((section, index) => (
              <View key={section.key}>
                {section.quiet === true && index > 0 ? <View aria-hidden style={styles.rule} /> : null}
                {section.rows.map((row) => {
                  const words = (
                    <CutText
                      variant="rowTitle"
                      style={[
                        styles.label,
                        touch ? styles.labelTouch : null,
                        section.quiet === true || row.muted === true ? styles.quiet : null,
                        row.badge === true ? styles.bold : null,
                        row.danger === true ? styles.danger : null,
                      ]}
                    >
                      {row.label}
                    </CutText>
                  );
                  const named =
                    row.checked === true ? (
                      <HereMark seed={row.label} group="account" style={[styles.current, row.line === undefined ? null : styles.currentOver]}>
                        {words}
                      </HereMark>
                    ) : (
                      words
                    );
                  return (
                    <PressRow
                      key={row.id}
                      role="menuitem"
                      accessibilityLabel={row.accessibilityLabel ?? row.label}
                      onPress={() => onSelect(row.id)}
                      radius={radii.control}
                      style={touch ? [styles.row, styles.rowTouch] : styles.row}
                      hoverStyle={styles.rowHover}
                      ariaChecked={row.checked}
                      testID={row.testID}
                    >
                      {row.leading === undefined ? null : (
                        <View style={styles.leading}>{row.leading}</View>
                      )}
                      {row.line === undefined ? (
                        named
                      ) : (
                        <View style={styles.lines}>
                          {named}
                          <Text variant="alsoLine">{row.line}</Text>
                        </View>
                      )}
                      {row.detail === undefined ? null : (
                        <Text variant="treeMeta" numberOfLines={1} style={styles.detail}>
                          {row.detail}
                        </Text>
                      )}
                      {row.trailing === undefined ? null : (
                        <View style={row.detail === undefined ? styles.trailing : null}>{row.trailing}</View>
                      )}
                    </PressRow>
                  );
                })}
              </View>
            ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    fade: { backgroundColor: colors.pageFade },
    /**
     * The shared menu's own surface: its corner and its soft shadow, no edge.
     * No inner panels: the rows sit directly on it and one hairline divides
     * the two groups.
     */
    card: {
      position: "absolute",
      borderRadius: radii.popup,
      backgroundColor: colors.menuSurface,
      boxShadow: shadows.popup,
      overflow: "hidden",
    },
    scroll: { flexGrow: 0, flexShrink: 1 },
    // The room round the rows is inside the scroll, which would otherwise cut a focused row's ring.
    sections: { padding: 6 },
    rule: { height: 1, backgroundColor: colors.lineStrong, marginVertical: 6, marginHorizontal: space.x1 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 28,
      paddingHorizontal: space.x2,
      paddingVertical: space.x1,
    },
    /** Menu's touch floor (PR 661): a thumb lands where it aims. */
    rowTouch: { minHeight: 44 },
    rowHover: { backgroundColor: colors.line },
    leading: { width: 20, alignItems: "center", justifyContent: "center" },
    label: { flexShrink: 1, fontWeight: "400" },
    /** The shared menu's size on a phone. */
    labelTouch: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4) },
    quiet: { color: colors.text2 },
    bold: { fontWeight: "600" },
    /** The swipe is a touch wider than the word, so it reads as marked; the word stays in line with the others. */
    current: { flexShrink: 1, paddingHorizontal: space.x1, marginHorizontal: -space.x1, alignSelf: "center" },
    /** Over a second line the swipe starts where that line does, and ends with the name. */
    currentOver: { alignSelf: "flex-start", maxWidth: "100%" },
    lines: { flex: 1, minWidth: 0 },
    danger: { color: colors.critText },
    /** "yours", "3 left": at the row's far edge, as the mock has it. */
    detail: { marginLeft: "auto", paddingLeft: space.x2 },
    trailing: { marginLeft: "auto" },
  });
