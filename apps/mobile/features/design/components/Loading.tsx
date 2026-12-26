import { useEffect, useState } from "react";
import { StyleSheet, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { useBusyPart } from "../../observability/timing/busy";
import { densityFor } from "../../app/frame";
import { motion, space, texChatType, typeFor } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { useFlagOrDefaultWhereConnected } from "../../flags/useFlag";
import { useReducedMotion } from "../useReducedMotion";
import { HashLoader } from "./HashLoader";
import { useDrawsMark } from "./LoadingGroup";
import { Text } from "./Text";

/** The rollback switch for the shared loading state (packages/shared/src/texShared/flags.cjs). */
export const LOADING_FLAG = "design.kit-loading";

/**
 * The one loading state (UI/UX guide, section 7, "States every screen designs": keep the last content, or stay
 * quiet; after about a second, say what is happening). Every screen that waits on an answer draws this, never its own
 * spinner and words.
 *
 * - It stays quiet for `motion.loadingQuietMs`, so an answer that comes quickly never flashes a spinner (section 6,
 *   "never animate to stall"). Its box is there from the start, so nothing jumps when it arrives (section 11).
 * - `place="pane"`: the whole pane is waiting (a thread, a chat, a page). The # writes itself in the middle of the
 *   pane, with no words beside it (Dev, 2026-12-24); a screen reader hears them.
 * - `place="line"`: one more piece of a list is coming ("Loading more"), at the list's foot, in the list's own column.
 * - `wordless`: a column too narrow for words (the mail strip) shows the # alone; the words are still what a
 *   screen reader hears.
 * - Several on one page share one mark: see `LoadingGroup`.
 * - Under reduced motion the # stands still, so the words are shown with it (section 6), even when `wordless`.
 *
 * Behind `design.kit-loading` (on for everyone, the console's off row the rollback): off, it shows at once and a pane
 * wait sits at the side as a line, as the hand-drawn ones did.
 *
 * It says what is waiting, never zero or empty: `words` is what is happening ("Loading your mail", "Opening").
 */
export type LoadingPlace = "pane" | "line";

export function Loading({
  words,
  place = "line",
  wordless = false,
  size = "ui",
  style,
  testID,
}: {
  words: string;
  place?: LoadingPlace;
  wordless?: boolean;
  /** `chat`: beside a chat's bubbles, in their size, which does not grow on a phone. */
  size?: "ui" | "chat";
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const on = useFlagOrDefaultWhereConnected(LOADING_FLAG);
  const type = typeFor(densityFor(useWindowDimensions().width));
  const alone = (wordless || (place === "pane" && on)) && !reduced;
  const [quietOver, setQuietOver] = useState(false);
  const { draws, onWidth } = useDrawsMark();
  useBusyPart(testID ?? null, words);
  const shown = (quietOver && draws) || !on;
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setQuietOver(true), motion.loadingQuietMs);
    return () => clearTimeout(timer);
  }, [on]);
  return (
    <View
      onLayout={place === "pane" ? (event) => onWidth(event.nativeEvent.layout.width) : undefined}
      style={[place === "pane" && on ? styles.pane : styles.line, style]}
      accessible
      role="status"
      aria-busy
      accessibilityLabel={words}
      {...(testID === undefined ? {} : { testID })}
    >
      {shown ? (
        <View style={place === "pane" && on ? styles.stack : styles.row}>
          <HashLoader size={place === "pane" && on ? PANE_MARK : LINE_MARK} still={reduced} testID={testID === undefined ? undefined : `${testID}-spinner`} />
          <Text style={alone ? styles.heard : [styles.words, { fontSize: size === "chat" ? texChatType.bubble : type.ui }]}>{words}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** The #'s size in a pane of its own, and beside words. The box keeps that height before the # arrives. */
const PANE_MARK = 52;
const LINE_MARK = 20;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: PANE_MARK + space.x6 * 2, alignSelf: "stretch", alignItems: "center", justifyContent: "center", padding: space.x6 },
    line: { minHeight: LINE_MARK + space.x3 * 2, justifyContent: "center", paddingVertical: space.x3 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    stack: { alignItems: "center", gap: space.x3 },
    words: { color: colors.muted },
    /** Off the screen and still in the page: a live region is read from its text, not from its label. */
    heard: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  });
