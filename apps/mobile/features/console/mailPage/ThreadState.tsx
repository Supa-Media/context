/**
 * Where one mail thread stands, as one short line with a dot: waiting on someone in amber, answered in sage, open or
 * closed muted (`threads.ts` `stateWords`; `projects/mail-threading`, draft 3 §3). Agent Mail draws it under a thread's
 * opener and an area's panel under each thread it lists, so the two read the same.
 */

import { StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { StateWords } from "./threads";

export function ThreadState({ state, lead, testID = "mail-thread-state" }: { state: StateWords; lead?: string; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const dot = state.tone === "warn" ? colors.warn : state.tone === "ok" ? colors.ok : colors.muted;
  const ink = state.tone === "warn" ? styles.warn : state.tone === "ok" ? styles.ok : styles.muted;
  return (
    <View style={styles.state} testID={testID}>
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <Text variant="treeMeta" style={styles.words} numberOfLines={1}>
        {lead ? <Text variant="treeMeta" style={styles.muted}>{`${lead} · `}</Text> : null}
        <Text variant="treeMeta" style={ink}>{state.words}</Text>
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    state: { flexDirection: "row", alignItems: "center", gap: space.x1, minWidth: 0 },
    dot: { width: 6, height: 6, borderRadius: 3, flexShrink: 0 },
    words: { flexShrink: 1, minWidth: 0 },
    warn: { color: colors.warnText },
    ok: { color: colors.okText },
    muted: { color: colors.muted },
  });
