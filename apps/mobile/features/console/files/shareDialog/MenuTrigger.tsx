import { Pressable } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { useMenuAnchor } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles } from "../../../design/theme";
import { makeStyles } from "./styles";

/** Open a menu from a trigger, measuring where the trigger is once it can. */
export type OpenFrom = (measure: (done: (anchor: Anchor) => void) => void) => void;

/**
 * "Can read ⌄" — the quiet dropdown at the end of a row.
 *
 * Text and a chevron with no box until it is pressed, the way Google Docs
 * draws "Editor ⌄": a row of bordered buttons down the right edge was the
 * clunkiest thing on the old sheet.
 */
export function MenuTrigger({
  label,
  open,
  onOpen,
  accessibilityLabel,
  compact,
  testID,
}: {
  label: string;
  open: boolean;
  onOpen: OpenFrom;
  accessibilityLabel: string;
  compact: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const trigger = useMenuAnchor();
  return (
    <Pressable
      ref={trigger.ref}
      accessibilityLabel={accessibilityLabel}
      aria-haspopup="menu"
      aria-expanded={open}
      testID={testID}
      style={[styles.dropdown, open && styles.dropdownOpen]}
      onPress={() => onOpen(trigger.measure)}
    >
      <Text style={[styles.dropdownText, compact && styles.roleCompact]}>{label}</Text>
      <Icon name="chevronDown" size={14} color={colors.muted} />
    </Pressable>
  );
}
