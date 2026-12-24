/**
 * Where a bot works, in its Setup tab (projects/bot-runner panel mock v3, approved by Dev 2026-12-12): Works in and
 * Routines are one row each (`SetupRow.tsx`) with a short value, opened in place to list its areas (with each one's weekly cap, its
 * person's to change) or its routines. They were tabs of their own before; the panel now has three.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { Bot } from "./bots";
import { SetupRow } from "./SetupRow";

export interface BotWorksRowsProps {
  bot: Bot;
  routines: readonly { path: string; name: string; how: string; area: string }[];
  /** Its person may change each area's cap. */
  editsCaps: boolean;
  setCap: (folder: string, raw: string) => void;
  open: (path: string) => void;
  /** Rows drawn first in the group: a Context managed bot's Environment and Workspace. */
  lead?: React.ReactNode;
}

export function BotWorksRows({ bot, routines, editsCaps, setCap, open, lead }: BotWorksRowsProps) {
  const styles = useThemedStyles(makeStyles);
  const areas = bot.areas.length;
  return (
    <View testID="bot-works-rows">
      <Text variant="treeMeta" style={styles.group}>Where it works</Text>
      {lead}
      <SetupRow label="Works in" value={areas === 0 ? "No area yet" : areas === 1 ? bot.areas[0]!.title : `${areas} areas`} testID="bot-panel-tab-works">
        <View style={styles.list}>
          {areas === 0 ? <Text variant="treeMeta" style={styles.muted}>Make it an area’s owner, or have it act for the owner, from the area’s panel.</Text> : null}
          {bot.areas.map((area) => (
            <View key={area.folder} style={styles.item} testID={`bot-panel-area-${area.folder}`}>
              <View style={styles.itemText}>
                <Text variant="tree" style={styles.strong} numberOfLines={1}>{area.title}</Text>
                <Text variant="treeMeta" style={styles.muted}>{area.role === "owner" ? "Owns it" : area.assistant ? "Executive assistant to its owner" : "Acts for its owner"}</Text>
              </View>
              {editsCaps ? (
                <CapField value={area.cap} label={`Weekly cap for ${area.title}`} onCommit={(raw) => setCap(area.folder, raw)} />
              ) : (
                <Text variant="treeMeta" style={styles.muted}>{area.cap === null ? "no cap" : `${area.cap}%`}</Text>
              )}
            </View>
          ))}
          {areas === 0 ? null : <Text variant="treeMeta" style={styles.muted}>A cap is the share of its week an area may spend.</Text>}
        </View>
      </SetupRow>
      <SetupRow label="Routines" value={routines.length === 0 ? "None" : String(routines.length)} testID="bot-panel-tab-routines">
        <View style={styles.list}>
          {routines.length === 0 ? <Text variant="treeMeta" style={styles.muted}>A routine is a note in an area’s routines/ folder.</Text> : null}
          {routines.map((routine) => (
            <Pressable key={routine.path} role="button" onPress={() => open(routine.path)} style={styles.item} testID={`bot-panel-routine-${routine.path}`}>
              <Text variant="tree" style={[styles.itemText, styles.strong]} numberOfLines={1}>{routine.name}</Text>
              <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>{routine.how}</Text>
            </Pressable>
          ))}
        </View>
      </SetupRow>
    </View>
  );
}

function CapField({ value, label, onCommit }: { value: number | null; label: string; onCommit: (raw: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const [text, setText] = useState(value === null ? "" : String(value));
  return (
    <View style={styles.cap}>
      <TextField label={label} labelHidden size="sm" containerStyle={styles.capInput} style={styles.capText} value={text} onChangeText={setText} onBlur={() => onCommit(text)} onSubmitEditing={() => onCommit(text)} accessibilityLabel={label} placeholder="none" inputMode="numeric" testID={`bot-panel-cap-${label}`} />
      <Text variant="treeMeta" style={styles.muted}>%</Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    group: { color: colors.text2, fontWeight: "600", paddingTop: space.x3, paddingBottom: space.x1 },
    list: { gap: space.x1 },
    item: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32 },
    itemText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    strong: { color: colors.text },
    muted: { color: colors.muted },
    cap: { flexDirection: "row", alignItems: "center", gap: 2 },
    capInput: { width: 48 },
    capText: { textAlign: "right" },
  });
