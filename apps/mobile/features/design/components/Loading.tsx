import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { motion, pointerType, space } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { useReducedMotion } from "../useReducedMotion";
import { Text } from "./Text";

/**
 * The one loading state (UI/UX guide, section 7, "States every screen designs": keep the last content, or stay
 * quiet; after about a second, say what is happening). Every screen that waits on an answer draws this, never its own
 * spinner and words.
 *
 * - It stays quiet for `motion.loadingQuietMs`, so an answer that comes quickly never flashes a spinner (section 6,
 *   "never animate to stall"). Its box is there from the start, so nothing jumps when the words arrive (section 11).
 * - `place="pane"`: the whole pane is waiting (a thread, a chat, a page). The words sit centred in the pane, never
 *   pinned to one side of an empty page.
 * - `place="line"`: one more piece of a list is coming ("Loading more"), at the list's foot, in the list's own column.
 * - `wordless`: a column too narrow for words (the mail strip) shows the spinner alone; the words are still what a
 *   screen reader hears.
 * - Under reduced motion the spinner is left out and the words say it alone (section 6), even when `wordless`.
 *
 * It says what is waiting, never zero or empty: `words` is what is happening ("Loading your mail", "Opening").
 */
export type LoadingPlace = "pane" | "line";

export function Loading({
  words,
  place = "line",
  wordless = false,
  style,
  testID,
}: {
  words: string;
  place?: LoadingPlace;
  wordless?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), motion.loadingQuietMs);
    return () => clearTimeout(timer);
  }, []);
  return (
    <View style={[place === "pane" ? styles.pane : styles.line, style]} role="status" aria-busy accessibilityLabel={words} {...(testID === undefined ? {} : { testID })}>
      {shown ? (
        <View style={styles.row}>
          {reduced ? null : <ActivityIndicator size="small" color={colors.accent} testID={testID === undefined ? undefined : `${testID}-spinner`} />}
          {wordless && !reduced ? null : <Text style={styles.words}>{words}</Text>}
        </View>
      ) : null}
    </View>
  );
}

/** The spinner's own height, so the box is the same height before and after the words arrive. */
const SPINNER = 20;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: SPINNER + space.x6 * 2, alignSelf: "stretch", alignItems: "center", justifyContent: "center", padding: space.x6 },
    line: { minHeight: SPINNER + space.x3 * 2, justifyContent: "center", paddingVertical: space.x3 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    words: { color: colors.muted, fontSize: pointerType.ui },
  });
