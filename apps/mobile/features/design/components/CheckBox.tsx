import { StyleSheet, View } from "react-native";
import { radii } from "../tokens";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { Icon } from "./Icon";

/**
 * The one check box: 16, blue with a white tick when it is on. The drawing
 * only; the row around it is the control, with its own name and state.
 *
 * `fixed` is a box that cannot be turned off, ticked in the quiet colors.
 */
export function CheckBox({ on, fixed = false }: { on: boolean; fixed?: boolean }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.box, on && styles.on, fixed && styles.fixed]} aria-hidden>
      {on ? <Icon name="check" size={12} color={fixed ? colors.muted : colors.switchKnob} /> : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: {
      width: 16,
      height: 16,
      flexShrink: 0,
      borderRadius: radii.sm,
      borderWidth: 1.5,
      borderColor: colors.controlLine,
      alignItems: "center",
      justifyContent: "center",
    },
    on: { borderColor: colors.switchOn, backgroundColor: colors.switchOn },
    fixed: { borderColor: colors.surface3, backgroundColor: colors.surface3 },
  });
