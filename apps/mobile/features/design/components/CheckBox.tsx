import { Animated, StyleSheet, View } from "react-native";
import { radii } from "../tokens";
import { motion } from "../tokens/motion";
import { useColors, useThemedStyles, type Colors } from "../theme";
import { useEased } from "../useEased";
import { Icon } from "./Icon";

/**
 * The one check box: 16, blue with a white tick when it is on. The drawing
 * only; the row around it is the control, with its own name and state.
 *
 * The box fills as the tick is drawn from its short end (120, the UI guide's section 6). Unchecked, the tick goes at
 * once and the fill fades.
 *
 * `fixed` is a box that cannot be turned off, ticked in the quiet colors.
 */
export function CheckBox({ on, fixed = false }: { on: boolean; fixed?: boolean }) {
  const colors = useColors();
  const styles = useThemedStyles(makeStyles);
  const drawn = useEased(on, motion.quickMs);
  return (
    <View style={[styles.box, on && styles.on, fixed && styles.fixed]} aria-hidden>
      <Animated.View style={[styles.fill, fixed && styles.fixed, { opacity: drawn }]} />
      <Animated.View style={[styles.tick, { width: drawn.interpolate({ inputRange: [0, 1], outputRange: [0, TICK] }) }]}>
        {on ? <Icon name="check" size={TICK} color={fixed ? colors.muted : colors.switchKnob} /> : null}
      </Animated.View>
    </View>
  );
}

const TICK = 12;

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
    on: { borderColor: colors.switchOn },
    fill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, borderRadius: radii.sm - 1.5, backgroundColor: colors.switchOn },
    tick: { width: TICK, height: TICK, overflow: "hidden", alignSelf: "center", position: "absolute", left: 0.5, top: 0.5 },
    fixed: { borderColor: colors.surface3, backgroundColor: colors.surface3 },
  });
