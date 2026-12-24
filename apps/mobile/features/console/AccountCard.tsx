import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";

import { PressRow } from "../design/components/Button";
import { Text } from "../design/components/Text";
import { MARGIN } from "../design/components/popoverPlacement";
import { radii, space } from "../design/tokens";
import { useThemedStyles, type Colors } from "../design/theme";
import { HereMark } from "../design/components/HereMark";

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
  /** A workspace's mark, or an icon. */
  leading?: ReactNode;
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
 * Pure so it can be checked without a renderer: every branch is a window edge.
 */
export function cardPlacement(
  anchor: AccountCardAnchor,
  view: { width: number; height: number },
): CardBox {
  const width = Math.min(Math.max(CARD_MIN_WIDTH, anchor.width), view.width - MARGIN * 2);
  const left = Math.max(MARGIN, Math.min(anchor.x, view.width - MARGIN - width));
  const room = (space: number) => Math.max(0, space - LIFT - MARGIN);
  const above = room(anchor.y);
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
}: {
  anchor: AccountCardAnchor;
  sections: AccountCardSection[];
  onSelect: (id: string) => void;
  onDismiss: () => void;
  /** Opened by a finger (the phone): rows rise to Menu's 44 touch floor. */
  touch?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const view = useWindowDimensions();
  const box = cardPlacement(anchor, view);

  return (
    <Modal aria-label="Account" transparent visible animationType="none" onRequestClose={onDismiss}>
      <Pressable
        tabIndex={-1}
        style={StyleSheet.absoluteFill}
        onPress={onDismiss}
        accessibilityLabel="Close account menu"
        testID="account-card-scrim"
      />
      <View
        role="menu"
        aria-label="Account"
        style={[styles.card, box]}
        testID="account-card"
      >
        <ScrollView style={styles.scroll} contentContainerStyle={styles.sections}>
          {sections
            .filter((section) => section.rows.length > 0)
            .map((section, index) => (
              <View key={section.key}>
                {section.quiet === true && index > 0 ? <View aria-hidden style={styles.rule} /> : null}
                {section.rows.map((row) => {
                  const words = (
                    <Text
                      variant="rowTitle"
                      numberOfLines={1}
                      style={[
                        styles.label,
                        section.quiet === true || row.muted === true ? styles.quiet : null,
                        row.badge === true ? styles.bold : null,
                        row.danger === true ? styles.danger : null,
                      ]}
                    >
                      {row.label}
                    </Text>
                  );
                  return (
                    <PressRow
                      key={row.id}
                      accessibilityLabel={row.accessibilityLabel ?? row.label}
                      onPress={() => onSelect(row.id)}
                      radius={radii.sm}
                      style={touch ? [styles.row, styles.rowTouch] : styles.row}
                      hoverStyle={styles.rowHover}
                      ariaChecked={row.checked}
                      testID={row.testID}
                    >
                      {row.leading === undefined ? null : (
                        <View style={styles.leading}>{row.leading}</View>
                      )}
                      {row.checked === true ? (
                        <HereMark seed={row.label} group="account" style={styles.current}>
                          {words}
                        </HereMark>
                      ) : (
                        words
                      )}
                      {row.detail === undefined ? null : (
                        <Text variant="treeMeta" numberOfLines={1} style={styles.detail}>
                          {row.detail}
                        </Text>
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

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    /**
     * The menu's own surface, with its hairline edge. No inner panels: the
     * rows sit directly on it and one hairline divides the two groups.
     */
    card: {
      position: "absolute",
      padding: 6,
      borderWidth: 1,
      borderColor: colors.lineStrong,
      borderRadius: radii.xl,
      backgroundColor: colors.surface2,
      boxShadow: "0 24px 60px -18px rgba(0,0,0,.9)",
      overflow: "hidden",
    },
    scroll: { flexGrow: 0, flexShrink: 1 },
    sections: {},
    rule: { height: 1, backgroundColor: colors.lineStrong, marginVertical: 6, marginHorizontal: space.x1 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 32,
      paddingHorizontal: space.x2,
      paddingVertical: 6,
    },
    /** Menu's touch floor (PR 661): a thumb lands where it aims. */
    rowTouch: { minHeight: 44 },
    rowHover: { backgroundColor: colors.surface2 },
    leading: { width: 20, alignItems: "center", justifyContent: "center" },
    label: { flexShrink: 1, fontWeight: "400" },
    quiet: { color: colors.text2 },
    bold: { fontWeight: "600" },
    /** The swipe is a touch wider than the word, so it reads as marked. */
    current: { flexShrink: 1, paddingHorizontal: space.x1, alignSelf: "center" },
    danger: { color: colors.critText },
    /** "yours", "3 left": at the row's far edge, as the mock has it. */
    detail: { marginLeft: "auto", paddingLeft: space.x2 },
  });
