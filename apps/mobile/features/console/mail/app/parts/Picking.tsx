/**
 * Picking several rows and doing one thing to all of them. The bar says how many and holds what can be done; each row
 * carries a mark over its face. Shared by every list here that lets rows be picked.
 */

import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { FocusRing } from "../../../../design/components/FocusRing";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailLook } from "./look";

export interface PickAct {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID?: string;
}

/** The bar at the foot of the list while rows are picked. `children` is what an action still needs, such as a reason; `problem` is why the last one did not take these. */
export function Picking({ count, acts, onClear, problem = null, children }: { count: number; acts: readonly PickAct[]; onClear: () => void; problem?: string | null; children?: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={styles.bar} role="group" aria-label={`${count} selected`} testID="agent-mail-picking">
      {problem === null ? null : <Text variant="error" role="alert" style={[styles.problem, { fontSize: look.sub }]} testID="agent-mail-picking-problem">{problem}</Text>}
      {children ?? (
        <View style={styles.line}>
          <Text role="status" style={[styles.count, { fontSize: look.row }]}>{`${count} selected`}</Text>
          {acts.map((act, index) => (
            <Button key={act.label} kind={index === 0 ? "primary" : "quiet"} size={look.compact ? "lg" : "md"} label={act.label} disabled={act.disabled} onPress={act.onPress} testID={act.testID} />
          ))}
          <TextLink label="Clear" onPress={onClear} testID="agent-mail-picking-clear" />
        </View>
      )}
    </View>
  );
}

/** Spread on a checkbox, which takes Space: React Native Web gives it only Enter. */
export const spacePresses = (onPress: () => void): object => ({
  onKeyDown: (event: { key: string; preventDefault: () => void }) => {
    if (event.key !== " ") return;
    event.preventDefault();
    onPress();
  },
});

/** The mark over a row's face. Unseen until it is wanted, and always there for the keyboard. */
export function PickMark({ label, picked, shown, ground, focused, onFocused, onPress, testID }: { label: string; picked: boolean; shown: boolean; ground: string; focused: boolean; onFocused: (focused: boolean) => void; onPress: () => void; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <Pressable
      role="checkbox"
      aria-checked={picked}
      accessibilityLabel={`Select ${label}`}
      onPress={onPress}
      {...spacePresses(onPress)}
      onFocus={() => onFocused(true)}
      onBlur={() => onFocused(false)}
      hitSlop={4}
      style={[styles.mark, { backgroundColor: ground }, shown || focused ? null : styles.away]}
      testID={testID}
    >
      <View style={[styles.circle, picked && styles.full]}>{picked ? <Icon name="check" size={12} color={colors.primaryLabel} /> : null}</View>
      <FocusRing visible={focused} radius={18} />
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { flexShrink: 0, borderTopWidth: 1, borderTopColor: colors.line, width: "100%", maxWidth: 688, alignSelf: "center", paddingHorizontal: space.x4, paddingVertical: space.x3 },
    line: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x4 },
    problem: { paddingBottom: space.x2 },
    count: { color: colors.text, fontWeight: "600" },
    mark: { width: 36, height: 36, alignItems: "center", justifyContent: "center", outlineStyle: "none" } as never,
    away: { opacity: 0 },
    circle: { width: 22, height: 22, borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.muted, alignItems: "center", justifyContent: "center" },
    full: { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill },
  });
