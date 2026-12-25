/**
 * The floating box a sheet's menus open in: a popover under the thing pressed,
 * on a phone as on a desktop (a menu is never a sheet from the bottom), sized
 * to the room `placeFrom` finds so it never clips at a window edge. With
 * nothing to open from (a cell being edited on a phone) it is a card near the
 * top, clear of the keyboard. Escape and a tap outside close it.
 */

import { useRef, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { MARGIN, placeFrom } from "../../../design/components/popoverPlacement";
import { radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors, type Shadows } from "../../../design/theme";
import { densityFor } from "../../../app/frame";

export interface Anchor {
  x: number;
  y: number;
  /** The bottom edge of what was pressed, so the box opens just under it. */
  bottom: number;
  /** All of what was pressed, for the shared `Menu`, which a second press on it closes. */
  button: { x: number; y: number; width: number; height: number };
}

/**
 * Where a pressed element sits in the window. Calls `done` with null when the
 * element is not laid out (a test, or a first frame), so the menu still opens.
 */
export function measureNode(node: View | null | undefined, done: (anchor: Anchor | null) => void): void {
  if (!node || typeof node.measureInWindow !== "function") {
    done(null);
    return;
  }
  node.measureInWindow((x, y, width, height) => done({ x, y: y + height + 4, bottom: y + height, button: { x, y, width, height } }));
}

export function Popover({
  name,
  anchor,
  width,
  maxHeight = 360,
  onDismiss,
  children,
  testID,
}: {
  /** What a screen reader calls it. */
  name: string;
  anchor: Anchor | null;
  width: number;
  maxHeight?: number;
  onDismiss: () => void;
  children: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const view = useWindowDimensions();
  const card = anchor === null;
  const size = { width: Math.min(width, view.width - MARGIN * 2), height: maxHeight };
  const box = card ? null : placeFrom({ x: anchor.x, y: anchor.bottom, width: 0, height: 0 }, size, view, { minHeight: 120 });
  const phone = densityFor(view.width) === "compact";
  const dismissed = useRef(false);
  const dismiss = () => {
    if (dismissed.current) return;
    dismissed.current = true;
    onDismiss();
  };
  return (
    <Modal aria-label={name} transparent visible animationType={card ? "fade" : "none"} onRequestClose={dismiss}>
      <Pressable tabIndex={-1} style={[styles.scrim, card && styles.scrimCard]} accessibilityLabel="Close" onPress={dismiss}>
        {/* A phone's page steps back behind an open menu, as it does behind the shared one. */}
        {phone && !card ? <View aria-hidden style={styles.fade} /> : null}
        <Pressable
          tabIndex={-1}
          onPress={() => {}}
          style={[styles.popover, box === null ? [styles.card, { width: size.width, maxHeight }] : { left: box.left, top: box.top, width: box.width, maxHeight: box.height }]}
          testID={testID}
        >
          <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    scrim: { flex: 1 },
    fade: { ...StyleSheet.absoluteFillObject, backgroundColor: colors.pageFade },
    scrimCard: { backgroundColor: colors.scrim, alignItems: "center", paddingTop: space.x6 * 2 },
    popover: {
      position: "absolute",
      padding: space.x1,
      borderRadius: radii.popup,
      backgroundColor: colors.menuSurface,
      boxShadow: shadows.popup,
    },
    card: { position: "relative", padding: 18, flexShrink: 1 },
  });
