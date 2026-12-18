import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { space } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { Text } from "./Text";

/**
 * Something that just happened, with Undo: a quiet line of words, Undo an
 * underlined word after them, no floating box (UI guide, 3-components "Undo
 * line"; owner, 2026-12-08). The tone is carried by the words alone.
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
  style?: StyleProp<ViewStyle>;
  testID?: string;
  undoTestID?: string;
  /** False where a host already announces the line, as `ToastHost` does. */
  announce?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const tones = useThemedStyles(makeTones);
  return (
    <View style={[styles.line, style]} {...(announce ? { role: "status" as const, accessibilityLiveRegion: "polite" as const } : {})} testID={testID}>
      <Text variant="meta" style={[styles.message, tones[tone]]}>
        {message}
      </Text>
      {onUndo === undefined ? null : (
        <Text
          variant="mini"
          role="button"
          // Naming what is being undone: "Undo" read out on its own describes nothing.
          accessibilityLabel={`${undoLabel}: ${message}`}
          onPress={onUndo}
          style={styles.action}
          testID={undoTestID}
        >
          {undoLabel}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    line: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    message: { flexShrink: 1, color: colors.text2 },
    // The action is an underlined word, not a button: no box, no fill.
    // Padded so the word is a finger-sized target without drawing a box.
    action: { color: colors.text, textDecorationLine: "underline", paddingVertical: space.x2 },
  });

const makeTones = (colors: Colors) =>
  StyleSheet.create({
    neutral: { color: colors.text2 },
    warn: { color: colors.warnText },
    crit: { color: colors.critText },
  });
