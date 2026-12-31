/**
 * The shared menu's box for what is more than a list of acts: a sheet column's
 * menu, a filter, an owner search. A popover under the thing pressed,
 * on a phone as on a desktop (a menu is never a sheet from the bottom), sized
 * to the room `placeFrom` finds so it never clips at a window edge. With
 * nothing to open from (a cell or a search on a phone) it is a card near the
 * top, clear of the keyboard. Escape and a tap outside close it.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { focusedControl, giveFocusBack } from "./menuPress";
import { MARGIN, placeFrom } from "./popoverPlacement";
import { radii, space } from "../tokens";
import { useThemedStyles, type Colors, type Shadows } from "../theme";
import { densityFor } from "../../app/frame";
import { HOLDS } from "./holds";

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

/**
 * The focus goes back to what opened the box once it has gone, as it does for
 * the shared `Menu`. Read while drawing, before a search field inside takes it.
 */
function useFocusBack(): void {
  const [control] = useState(() => (typeof document === "undefined" ? null : focusedControl()));
  useEffect(() => () => giveFocusBack(control, []), [control]);
}

export function Popover({
  name,
  anchor,
  width,
  maxHeight = 360,
  onDismiss,
  head,
  foot,
  children,
  testID,
}: {
  /** What a screen reader calls it. */
  name: string;
  anchor: Anchor | null;
  width: number;
  maxHeight?: number;
  onDismiss: () => void;
  /** Stays in sight while the rest scrolls: a search field. */
  head?: ReactNode;
  /** Stays in sight under what scrolls: the button that does it. */
  foot?: ReactNode;
  children: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const view = useWindowDimensions();
  const card = anchor === null;
  const size = { width: Math.min(width, view.width - MARGIN * 2), height: maxHeight };
  const box = card ? null : placeFrom(anchor.button, size, view, { minHeight: 120 });
  const phone = densityFor(view.width) === "compact";
  useFocusBack();
  const dismissed = useRef(false);
  const dismiss = () => {
    if (dismissed.current) return;
    dismissed.current = true;
    onDismiss();
  };
  return (
    <Modal aria-label={name} transparent visible animationType={card ? "fade" : "none"} onRequestClose={dismiss}>
      <Pressable tabIndex={-1} accessible={HOLDS} style={[styles.scrim, card && styles.scrimCard]} accessibilityLabel="Close" onPress={dismiss}>
        {/* A phone's page steps back behind an open menu, as it does behind the shared one. */}
        {phone && !card ? <View aria-hidden style={styles.fade} /> : null}
        <Pressable
          tabIndex={-1}
          onPress={() => {}}
          accessible={HOLDS}
          onAccessibilityEscape={dismiss}
          style={[styles.popover, box === null ? [styles.card, { width: size.width, maxHeight }] : {
                  left: box.left,
                  width: box.width,
                  maxHeight: box.height,
                  // Above the thing pressed it hangs from its foot, so a short list still touches what opened it.
                  ...(anchor !== null && box.top < anchor.y ? { bottom: view.height - box.top - box.height } : { top: box.top }),
                }]}
          testID={testID}
        >
          {head}
          <ScrollView
            style={[head === undefined ? null : styles.under, card && styles.wide]}
            contentContainerStyle={card ? styles.inset : null}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {foot}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    scrim: { flex: 1 },
    under: { flexGrow: 0, flexShrink: 1 },
    // A lit row and the highlighter reach past the words, and the scroll would cut them at the card's own edge.
    wide: { marginHorizontal: -space.x2 },
    inset: { paddingHorizontal: space.x2 },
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
