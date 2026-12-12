/**
 * Where a bot works, in its Setup tab (projects/bot-runner panel mock v3, approved by Dev 2026-12-12): Works in and
 * Routines are one row each with a short value, opened in place to list its areas (with each one's weekly cap, its
 * person's to change) or its routines. They were tabs of their own before; the panel now has three.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { Bot } from "./bots";

type Row = "works" | "routines";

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
  const colors = useColors();
  const [shown, setShown] = useState<Row | null>(null);
  const areas = bot.areas.length;
  const rows: [Row, string, string][] = [
    ["works", "Works in", areas === 0 ? "No area yet" : areas === 1 ? bot.areas[0]!.title : `${areas} areas`],
    ["routines", "Routines", routines.length === 0 ? "None" : String(routines.length)],
  ];
  return (
    <View testID="bot-works-rows">
      <Text variant="treeMeta" style={styles.group}>Where it works</Text>
      {lead}
      {rows.map(([id, label, value]) => {
        const on = shown === id;
        return (
          <View key={id}>
            <Pressable
              role="button"
              aria-expanded={on}
              accessibilityLabel={`${label}, ${value}`}
              onPress={() => setShown(on ? null : id)}
              style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (on || hovered) && styles.rowOn]}
              testID={`bot-panel-tab-${id}`}
            >
              <Text variant="tree" style={styles.label}>{label}</Text>
              <Text variant="tree" style={styles.value} numberOfLines={1}>{value}</Text>
              <Icon name={on ? "chevronDown" : "chevronRight"} size={12} color={colors.muted} />
            </Pressable>
            {on && id === "works" ? (
              <View style={styles.list}>
                {areas === 0 ? <Text variant="treeMeta" style={styles.muted}>Make it an area’s owner, or its delegate, from the area’s panel.</Text> : null}
                {bot.areas.map((area) => (
                  <View key={area.folder} style={styles.item} testID={`bot-panel-area-${area.folder}`}>
                    <View style={styles.itemText}>
                      <Text variant="tree" style={styles.strong} numberOfLines={1}>{area.title}</Text>
                      <Text variant="treeMeta" style={styles.muted}>{area.role === "owner" ? "Owns it" : "Delegate for its owner"}</Text>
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
            ) : null}
            {on && id === "routines" ? (
              <View style={styles.list}>
                {routines.length === 0 ? <Text variant="treeMeta" style={styles.muted}>A routine is a note in an area’s routines/ folder.</Text> : null}
                {routines.map((routine) => (
                  <Pressable key={routine.path} onPress={() => open(routine.path)} style={styles.item} testID={`bot-panel-routine-${routine.path}`}>
                    <Text variant="tree" style={[styles.itemText, styles.strong]} numberOfLines={1}>{routine.name}</Text>
                    <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>{routine.how}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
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
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowOn: { backgroundColor: colors.chipFill },
    label: { flexGrow: 1, flexShrink: 0 },
    value: { color: colors.text, flexShrink: 1, maxWidth: "62%", textAlign: "right" },
    list: { gap: space.x1, paddingTop: space.x1, paddingBottom: space.x2 },
    item: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32 },
    itemText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    strong: { color: colors.text },
    muted: { color: colors.muted },
    cap: { flexDirection: "row", alignItems: "center", gap: 2 },
    capInput: { width: 48 },
    capText: { textAlign: "right" },
  });
