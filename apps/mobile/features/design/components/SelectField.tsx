import { useState } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { fonts, pointerType as t, radii } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { FocusRing } from "./FocusRing";
import { Icon } from "./Icon";
import { INPUT_HEIGHT } from "./Input";
import { Menu } from "./Menu";
import { useMenuAnchor } from "./menuAnchor";
import type { Anchor } from "./popoverPlacement";
import { Text } from "./Text";

/** Menu rows are looked up by id for an icon ("search" has one); an answer is words alone, so its id is never a verb's. */
const ROW = "answer:";
const CLEAR = "clear-answer";

/**
 * One answer out of a few, in a form where the question is small beside the rest of the page (Dev2, 2026-12-30): the
 * form box (`TextField` `lg`), the answer in it, and the app's own Menu under it, as wide as the box. `ChoiceGroup`
 * is still the one for a question the page is about: it shows every answer at once.
 *
 * `onChange(null)` takes the answer back: the last row, there once something is picked, or the picked row again.
 */
export function SelectField<T extends string>({
  label,
  optional = false,
  placeholder = "Choose one",
  options,
  value,
  onChange,
  testID,
  style,
}: {
  label: string;
  optional?: boolean;
  placeholder?: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T | null) => void;
  testID?: string;
  /** Where the field sits. Its box is not the caller's. */
  style?: ViewStyle;
}) {
  const styles = useThemedStyles(makeStyles);
  const button = useMenuAnchor();
  const [menu, setMenu] = useState<{ anchor: Anchor } | null>(null);
  const [focused, setFocused] = useState(false);
  const picked = options.find((option) => option.value === value);

  // Opened once the box is measured, so the menu never draws somewhere else first.
  const open = () => button.measure((anchor) => setMenu({ anchor }));
  const select = (id: string) => {
    setMenu(null);
    const next = options.find((option) => ROW + option.value === id);
    onChange(next === undefined || next.value === value ? null : next.value);
  };

  return (
    <View style={style}>
      <View style={styles.labelRow}>
        <Text variant="eyebrow">{label}</Text>
        {optional ? <Text variant="eyebrow" style={styles.optional}>optional</Text> : null}
      </View>
      <Pressable
        ref={button.ref}
        role="button"
        accessibilityLabel={`${label} ${picked?.label ?? placeholder}`}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onPress={open}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.box, menu !== null && styles.boxOpen]}
        testID={testID}
      >
        <Text numberOfLines={1} style={[styles.answer, picked === undefined && styles.placeholder]}>
          {picked?.label ?? placeholder}
        </Text>
        <Icon name="chevronDown" size={16} />
        <FocusRing visible={focused && menu === null} radius={radii.control} />
      </Pressable>
      {menu !== null ? (
        <Menu<string>
          items={[
            ...options.map((option) => ({ id: ROW + option.value, label: option.label, checked: option.value === value })),
            ...(picked === undefined ? [] : [{ id: CLEAR, label: "Clear answer", separatorBefore: true }]),
          ]}
          anchor={menu.anchor}
          matchAnchorWidth
          onSelect={select}
          onDismiss={() => setMenu(null)}
        />
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    labelRow: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
    optional: { color: colors.muted, fontWeight: "400" },
    box: {
      height: INPUT_HEIGHT.lg,
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingHorizontal: 14,
      borderWidth: 1,
      borderColor: colors.controlLine,
      borderRadius: radii.control,
    },
    boxOpen: { borderColor: colors.accent },
    answer: { flex: 1, minWidth: 0, fontFamily: fonts.body, fontSize: t.lede, color: colors.text },
    placeholder: { color: colors.muted },
  });
