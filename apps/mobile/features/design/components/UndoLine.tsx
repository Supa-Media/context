import { memo, useRef, useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { G, Path, Svg } from "react-native-svg";
import { JOB_ICON_VIEW_BOX, inkFor } from "../../console/files/jobIcons/geometry";
import { radii, space } from "../tokens";
import { texColors } from "../tokens/landingColors";
import { useColors, useScheme, useThemedStyles, type Colors } from "../theme";
import { useHoverTitle } from "../useHoverTitle";
import { FocusRing } from "./FocusRing";
import { Text } from "./Text";
import { quietStrokes, type QuietIconName } from "./quietIcons";

/**
 * Something that just happened, with Undo: a quiet line of words, Undo a bold
 * word after them, no floating box and no underline (UI guide, 3-components
 * "Undo line"; owner, 2026-12-08; Dev, 2026-12-22). A line may lead with a
 * brush drawing of what it is about; then the words stay muted and only a
 * "!" takes the red.
 *
 * `ToastHost` draws this over the page for eight seconds; a panel or a dialog
 * that says what it just did in its own place draws it inline. Either way it
 * is the same line, so an Undo reads the same everywhere.
 */
export function UndoLine({
  message,
  tone = "neutral",
  onUndo,
  undoLabel = "Undo",
  icon,
  touch = false,
  whole = false,
  bare = false,
  style,
  testID,
  undoTestID,
  announce = true,
}: {
  message: string;
  tone?: "neutral" | "warn" | "crit";
  /** Absent for a line that only says what happened. */
  onUndo?: () => void;
  /** "Undo" unless the way back has a better word, like "Restore". */
  undoLabel?: string;
  /** A brush drawing in front: Tex blue, or the failure red for "bang". Decorative; the words say it. */
  icon?: QuietIconName;
  /** On a phone: the word is a full 44pt target, without moving it. */
  touch?: boolean;
  /** Every word, however many lines it takes: for a reason somebody has to read before choosing. */
  whole?: boolean;
  /** Undo alone, where there is no room for the words: they are still in its name. */
  bare?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  undoTestID?: string;
  /** False where a host already announces the line, as `ToastHost` does. */
  announce?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const tones = useThemedStyles(makeTones);
  const [focused, setFocused] = useState(false);
  // Two lines can cut a long name short: all of it is there on hover (guide section 7).
  const words = useRef<View>(null);
  useHoverTitle(words, whole || bare ? null : message);
  return (
    <View ref={words} style={[styles.line, style]} {...(announce ? { role: "status" as const, accessibilityLiveRegion: "polite" as const } : {})} testID={testID}>
      {icon === undefined ? null : <QuietIcon name={icon} />}
      {bare ? null : (
        <Text variant="paneSub" {...(whole ? {} : { numberOfLines: 2 })} style={[styles.message, tones[tone]]}>
          {message}
        </Text>
      )}
      {onUndo === undefined ? null : (
        <View style={styles.way}>
          <Text
            variant="rowTitle"
            role="button"
            {...{ onFocus: () => setFocused(true), onBlur: () => setFocused(false) }}
            // Naming what is being undone: "Undo" read out on its own describes nothing.
            accessibilityLabel={`${undoLabel}: ${message}`}
            onPress={onUndo}
            style={[styles.action, touch && styles.touch]}
            testID={undoTestID}
          >
            {undoLabel}
          </Text>
          <FocusRing visible={focused} radius={radii.sm} />
        </View>
      )}
    </View>
  );
}

const ICON_SIZE = 18;

const QuietIcon = memo(function QuietIcon({ name }: { name: QuietIconName }) {
  const blue = texColors[useScheme()].ink;
  const red = useColors().critText;
  return (
    <Svg width={ICON_SIZE} height={ICON_SIZE} viewBox={JOB_ICON_VIEW_BOX} fill="none" style={{ flexShrink: 0 }} aria-hidden testID={`quiet-icon-${name}`}>
      <G stroke={name === "bang" ? red : blue} strokeWidth={inkFor(ICON_SIZE).width} strokeLinecap="round" strokeLinejoin="round" fill="none">
        {quietStrokes(name).map((stroke, index) => (
          <Path key={index} d={stroke.d} />
        ))}
      </G>
    </Svg>
  );
});

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // The words give way, never the icon or the way back: a long name ends in an ellipsis with Undo still on screen.
    line: { flexShrink: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x2 },
    message: { flexShrink: 1, minWidth: 0, color: colors.muted },
    // The action is a bold word, not a button: no box, no fill, no underline.
    // Padded so the word is a finger-sized target without drawing a box.
    action: { fontWeight: "600", flexShrink: 0, color: colors.text, paddingVertical: space.x2, ...({ outlineStyle: "none" } as object) },
    way: { flexShrink: 0 },
    // 13 above and below the word's 18 is the 44 a thumb needs.
    touch: { paddingVertical: 13, paddingHorizontal: space.x2, marginHorizontal: -space.x2 },
  });

const makeTones = (colors: Colors) =>
  StyleSheet.create({
    neutral: { color: colors.muted },
    warn: { color: colors.warnText },
    crit: { color: colors.critText },
  });
