/**
 * The AI tab's one picker on a phone (board 22): the rail folds into a single
 * button naming the part open, and its menu lists every part of the rail.
 */

import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text, space, useThemedStyles, type Colors } from "../design";
import { Icon } from "../design/components/Icon";
import { Menu } from "../design/components/Menu";
import { useMenuAnchor } from "../design/components/menuAnchor";
import type { Anchor } from "../design/components/popoverPlacement";
import type { MenuItem } from "../console/files/menuItem";
import type { AiPlace, AiViewKey } from "./aiPlace";
import { radii } from "../design/tokens/radii";

type PickId = `view:${AiViewKey}`;

/** What the button says: the part of the rail open. */
export function pickedLabel(place: AiPlace, rail: readonly { key: string; label: string }[]): string {
  if (place.view === "files") return "Files: the ai/ folder";
  return rail.find((item) => item.key === place.view)?.label ?? rail[0]?.label ?? "AI";
}

export function pickerMenu(place: AiPlace, rail: readonly { key: string; label: string }[], counts: Record<string, number | null>): MenuItem<PickId>[] {
  const items: MenuItem<PickId>[] = rail.map((item) => {
    const count = counts[item.key] ?? null;
    return { id: `view:${item.key as AiViewKey}`, label: item.label, value: count === null ? undefined : String(count), checked: place.view === item.key };
  });
  items.push({ id: "view:files", label: "Files: the ai/ folder", checked: place.view === "files", separatorBefore: true });
  return items;
}

export function AiPhonePicker({ place, rail, counts, onView }: {
  place: AiPlace;
  rail: readonly { key: string; label: string }[];
  counts: Record<string, number | null>;
  onView: (key: AiViewKey) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const button = useMenuAnchor();
  const [menu, setMenu] = useState<{ anchor?: Anchor } | null>(null);
  const label = pickedLabel(place, rail);
  const open = () => {
    setMenu((was) => was ?? {});
    button.measure((anchor) => setMenu({ anchor }));
  };
  const pick = (id: PickId) => {
    setMenu(null);
    onView(id.slice(5) as AiViewKey);
  };
  return (
    <View>
      <Pressable ref={button.ref} role="button" accessibilityLabel={`AI: ${label}. Change`} onPress={open} style={styles.button} testID="admin-ai-picker">
        <Text variant="rowTitle" numberOfLines={1} style={styles.label}>{label}</Text>
        <Icon name="chevronDown" size={16} />
      </Pressable>
      {menu !== null ? <Menu<PickId> items={pickerMenu(place, rail, counts)} {...(menu.anchor === undefined ? {} : { anchor: menu.anchor })} title="AI" onSelect={pick} onDismiss={() => setMenu(null)} /> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    button: { flexDirection: "row", alignItems: "center", gap: space.x2, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.control, paddingHorizontal: space.x3, paddingVertical: space.x2, minWidth: 0 },
    label: { flex: 1, minWidth: 0, color: colors.text },
  });
