import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { StyleSheet, View } from "react-native";
import { hoverLabelNow, onHoverLabel } from "../hoverNames";
import { radii, space } from "../tokens";
import { useThemedStyles, type Colors, type Shadows } from "../theme";
import { Text } from "./Text";

/** Between the icon and its label, and between the label and the window's edge. */
const GAP = space.x1;
const EDGE = space.x2;

/**
 * What an icon button does, beside it while the pointer rests there (`hoverNames.ts`). Under the button, over it where
 * there is no room, and never off the window. Seen only: a screen reader has the button's own name.
 */
export function HoverLabel() {
  const label = useSyncExternalStore(onHoverLabel, hoverLabelNow, () => null);
  const styles = useThemedStyles(makeStyles);
  const box = useRef<View>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  // Placed once its size is known, before the browser draws it.
  useLayoutEffect(() => {
    if (label === null) return setAt(null);
    const { width, height } = (box.current as unknown as HTMLElement).getBoundingClientRect();
    const { rect } = label;
    const left = Math.max(EDGE, Math.min(rect.left + (rect.width - width) / 2, window.innerWidth - width - EDGE));
    const under = rect.bottom + GAP;
    setAt({ left, top: under + height + EDGE <= window.innerHeight ? under : rect.top - GAP - height });
  }, [label]);
  if (label === null) return null;
  return createPortal(
    <View ref={box} aria-hidden style={[styles.label, at ?? styles.unplaced]} testID="hover-label">
      <Text variant="mini" numberOfLines={2} style={styles.words}>{label.words}</Text>
    </View>,
    document.body,
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    label: { position: "fixed" as never, zIndex: 10_000, maxWidth: 280, pointerEvents: "none", paddingHorizontal: space.x2, paddingVertical: space.x1, borderRadius: radii.sm, backgroundColor: colors.menuSurface, boxShadow: shadows.popup },
    unplaced: { left: 0, top: 0, opacity: 0 },
    words: { color: colors.text },
  });
