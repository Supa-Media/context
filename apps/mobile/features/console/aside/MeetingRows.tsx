import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { CutText } from "../../design/components/CutText";
import { useThemedStyles, type Colors } from "../../design/theme";

/**
 * The Meetings panel's one row shape (owner, 2026-11-19: "looks ugly ...
 * more sleek, less text", then "cluttered ... maybe less text" at a two-line
 * draft): a short when-column and the name, on one line, and nothing else.
 * The control at the end (Join, open the note) shows only on hover, or always
 * where `pinned` says it is the one thing to do now (the meeting next up).
 * The whole row presses too, so a touch screen with no hover loses nothing.
 * What the second line used to say (call, length, folder) is in the row's
 * accessible name.
 *
 * It replaced a sentence above every list and a full-size "Join and take
 * notes" slab per row, which together left the names cut to "1:1 with Seyi
 * (Michael R…".
 */
export function MeetingRow({
  when,
  whenTone = "muted",
  title,
  onPress,
  accessibilityLabel,
  end,
  pinned = false,
  testID,
}: {
  when: string;
  /** `now` draws the column in ink, heavier: the meeting next up. */
  whenTone?: "muted" | "now";
  title: string;
  /** Draw `end` without hover: the meeting next up. */
  pinned?: boolean;
  onPress: (() => void) | null;
  accessibilityLabel: string;
  end: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const body = (
    <>
      <Text variant="rowSub" style={[styles.when, whenTone === "now" && styles.whenNow]} numberOfLines={1}>
        {when}
      </Text>
      <CutText variant="rowTitle" style={styles.title}>
        {title}
      </CutText>
      {pinned || hovered ? end : null}
    </>
  );
  if (onPress === null) {
    return (
      <View style={styles.row} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      // It holds a button of its own, and nothing inside a button is announced.
      role="link"
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [styles.row, (hovered || pressed) && styles.rowHover]}
      testID={testID}
    >
      {body}
    </Pressable>
  );
}

/**
 * One past meeting: its name, and when and how long under it, over a hairline
 * (the approved mock, Dev, 2026-12-27, in place of the one-line row above,
 * which still draws today's). The folder stays in the accessible name.
 */
export function PastRow({ title, line, onPress, accessibilityLabel, testID }: { title: string; line: string; onPress: (() => void) | null; accessibilityLabel: string; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const body = (
    <>
      <CutText variant="rowTitle" style={styles.pastTitle}>
        {title}
      </CutText>
      <Text variant="rowSub" style={styles.pastLine} numberOfLines={1}>
        {line}
      </Text>
    </>
  );
  if (onPress === null) {
    return (
      <View style={styles.past} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable onPress={onPress} role="link" accessibilityLabel={accessibilityLabel} style={({ pressed }) => [styles.past, pressed && styles.pressed]} testID={testID}>
      {body}
    </Pressable>
  );
}

/**
 * The row's Join: the shared outline Button, the same for every meeting. It was
 * a pill, filled in the pale purple for the meeting next up; the guide allows
 * one solid button per view and never that fill (the owner's mock, Dec 9 2026).
 * `filled` is kept so callers need not change, and draws nothing different.
 */
export function JoinPill({
  label,
  onPress,
  accessibilityLabel,
  testID,
}: {
  label: string;
  filled?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  return <Button kind="quiet" size="sm" label={label} onPress={onPress} accessibilityLabel={accessibilityLabel} testID={testID} />;
}

/** A section's small heading, with room for one quiet control on its right. */
export function SectionHead({ label, end }: { label: string; end?: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.head}>
      <Text variant="rowSub" style={styles.headLabel}>
        {label}
      </Text>
      {end}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      minHeight: 30,
      paddingVertical: 3,
      paddingHorizontal: space.x2,
      borderRadius: radii.md,
    },
    rowHover: { backgroundColor: colors.rowSelected },
    when: { width: 64, color: colors.muted, fontVariant: ["tabular-nums"] },
    // In ink, heavier: blue is only for where you are, never for status (the guide).
    whenNow: { color: colors.text, fontWeight: "600" },
    title: { flex: 1, minWidth: 0, color: colors.text, fontWeight: "400" },
    past: { marginHorizontal: space.x2, paddingVertical: space.x2, gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pastTitle: { color: colors.text, fontWeight: "400" },
    pastLine: { color: colors.muted, fontVariant: ["tabular-nums"] },
    pressed: { opacity: 0.7 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: space.x2,
      paddingBottom: 2,
    },
    /** Sentence case, 12.5, 600, muted: never uppercase, never letter-spaced (the Areas and Data panels). */
    headLabel: { color: colors.muted, fontSize: pointerType.meta, fontWeight: "600" },
  });
