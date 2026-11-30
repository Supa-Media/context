/**
 * How an area helps the workspace's objective, in the side panel only (Dev2,
 * 2026-11-29: "details added inside the side panel, and should be optional",
 * never on the card): one word from a dropdown, written as `contributes:` in
 * the area's `about.md`, with None to leave it unsaid. Read-only, it shows
 * only when the area says one.
 */

import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { Menu } from "../../../../design/components/Menu";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { CONTRIBUTIONS, type Contribution } from "./seat";

const NONE = "none";

export function contributionLabel(word: Contribution | null): string {
  return word === null ? "Not said" : word.charAt(0).toUpperCase() + word.slice(1);
}

export function PanelContribution({ value, canEdit, onSave }: { value: Contribution | null; canEdit: boolean; onSave: (next: Contribution | null) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null | undefined>(undefined);
  const node = useRef<View>(null);
  const detail = CONTRIBUTIONS.find((c) => c.word === value)?.detail ?? "";
  const pick = (id: string) => {
    setAnchor(undefined);
    const next = id === NONE ? null : (CONTRIBUTIONS.find((c) => c.word === id)?.word ?? null);
    if (next !== value) onSave(next);
  };
  return (
    <View style={styles.block} testID="area-panel-contribution">
      {canEdit ? (
        <View ref={node} collapsable={false} style={styles.row}>
          <Pressable
            onPress={() => {
              if (node.current?.measureInWindow === undefined) setAnchor(null);
              else node.current.measureInWindow((x, y, _w, h) => setAnchor({ x, y: y + h + 4 }));
            }}
            role="button"
            aria-haspopup="menu"
            accessibilityLabel={`How it helps the objective: ${contributionLabel(value)}`}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.pill, hovered && styles.pillHover]}
            testID="area-panel-contribution-pick"
          >
            <Text variant="treeMeta" style={value === null ? styles.muted : styles.word}>{contributionLabel(value)}</Text>
            <Icon name="chevronDown" size={12} color={colors.text2} />
          </Pressable>
        </View>
      ) : (
        <Text variant="treeMeta" style={styles.word}>{contributionLabel(value)}</Text>
      )}
      {detail === "" ? null : <Text variant="treeMeta" style={styles.muted}>{detail}</Text>}
      {anchor === undefined ? null : (
        <Menu<string>
          items={[
            ...CONTRIBUTIONS.map((c) => ({ id: c.word, label: contributionLabel(c.word), detail: c.detail, checked: c.word === value, testID: `area-panel-contribution-${c.word.replace(" ", "-")}` })),
            { id: NONE, label: "None", checked: value === null, testID: "area-panel-contribution-none" },
          ]}
          {...(anchor === null ? {} : { anchor })}
          title="How it helps the objective"
          onSelect={pick}
          onDismiss={() => setAnchor(undefined)}
        />
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    block: { gap: space.x1 },
    row: { flexDirection: "row" },
    pill: { flexDirection: "row", alignItems: "center", gap: 2, paddingVertical: 2, paddingLeft: space.x2, paddingRight: space.x1, borderRadius: radii.pill, backgroundColor: colors.chipFill },
    pillHover: { backgroundColor: colors.line },
    word: { color: colors.text, fontWeight: "600" },
    muted: { color: colors.muted },
  });
