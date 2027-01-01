import { useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { INPUT_HEIGHT, useFieldSize } from "../../../../design/components/Input";
import { measureAnchor } from "../../../../design/components/menuAnchor";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import type { Anchor } from "../../../../design/components/popoverPlacement";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { leading, radii, space, touchType } from "../../../../design/tokens";

/** A field answered from a menu: the text field's own box, with what it is now and the arrow. `menu` draws the menu from the box's place. */
export function PickBox({ label, value, lead, disabled = false, menu, testID }: {
  label: string;
  value: string;
  lead?: ReactNode;
  disabled?: boolean;
  menu: (anchor: Anchor, close: () => void) => ReactNode;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const size = useFieldSize("md");
  const box = useRef<View | null>(null);
  const [open, setOpen] = useState<Anchor | null>(null);
  return (
    <View>
      <Text variant="eyebrow" style={styles.label}>{label}</Text>
      <View ref={box} collapsable={false}>
        <PressRow
          onPress={() => measureAnchor(box.current, setOpen)}
          accessibilityLabel={`${label}, ${value}`}
          ariaHasPopup="menu"
          ariaExpanded={open !== null}
          disabled={disabled}
          radius={radii.control}
          style={[styles.box, size === "lg" && styles.boxTouch, { height: INPUT_HEIGHT[size] }, disabled && styles.off]}
          hoverStyle={styles.hover}
          testID={testID}
        >
          {lead}
          <Text variant="rowTitle" numberOfLines={1} style={[styles.value, size === "lg" && styles.touch]}>{value}</Text>
          <Icon name="chevronDown" size={16} />
        </PressRow>
      </View>
      {open === null ? null : menu(open, () => setOpen(null))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    label: { marginBottom: 6 },
    box: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingHorizontal: 10, borderWidth: 1, borderColor: colors.controlLine, borderRadius: radii.control },
    boxTouch: { paddingHorizontal: 14 },
    hover: { backgroundColor: colors.chipFill },
    off: { opacity: 0.45 },
    value: { flex: 1, minWidth: 0 },
    touch: { fontSize: touchType.ui, lineHeight: leading(touchType.ui, 1.4) },
  });
