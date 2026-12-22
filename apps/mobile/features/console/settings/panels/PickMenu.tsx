import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Menu } from "../../../design/components/Menu";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { RowButton } from "../rows/SettingsRow";
import type { MenuItem } from "../../files/menuItem";

export interface PickOption<K extends string> {
  key: K;
  label: string;
  /** Drawn red, for the one option that removes something. */
  danger?: boolean;
}

/**
 * "Anyone ▾", "Can edit ▾": a quiet trigger that opens the shared `Menu` from
 * its own button. The settings artboard draws both the Activity page's person
 * filter and a member's role this way, so they share one control.
 *
 * The trigger is measured on press and the list hangs from its rect, on a
 * pointer layout and on a phone alike (UI guide 3-components, "Menu"). A pick
 * or a dismiss closes it; the shared menu owns the outside-press and Escape
 * handling.
 */
export function PickMenu<K extends string>({
  label,
  options,
  selected,
  onPick,
  accessibilityLabel,
  disabled = false,
  testID,
}: {
  label: string;
  options: readonly PickOption<K>[];
  selected?: K | null;
  onPick: (key: K) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  testID: string;
}) {
  const trigger = useMenuAnchor();
  const [at, setAt] = useState<Anchor | null>(null);
  const open = at !== null;
  const items: MenuItem<K>[] = options.map((option) => ({
    id: option.key,
    label: option.label,
    danger: option.danger,
    // Every row reserves its tick gutter, so the labels line up; only the
    // selected one draws the tick.
    checked: option.key === selected,
    testID: `${testID}-option-${option.key}`,
  }));
  return (
    <View style={styles.wrap}>
      <View ref={trigger.ref}>
        <RowButton
          label={label}
          accessibilityLabel={accessibilityLabel}
          expanded={open}
          disabled={disabled}
          onPress={() => (open ? setAt(null) : trigger.measure(setAt))}
          testID={testID}
        />
      </View>
      {at === null ? null : (
        <Menu items={items} anchor={at} onSelect={onPick} onDismiss={() => setAt(null)} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ wrap: { alignSelf: "center", flexShrink: 0 } });
