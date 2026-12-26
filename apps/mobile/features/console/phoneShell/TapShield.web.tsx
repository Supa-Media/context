import { useEffect, useState } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

/** How long after a finger lifts a browser may still send the press it makes of it. */
const LIFT_MS = 350;

/**
 * Under a menu on a phone, and for a moment after it: a tap beside the menu closes it and presses nothing else. The
 * browser's menu closes as the finger lands, so without this the press that follows the lift goes to whatever the menu
 * was over: a note opens, a task is ticked.
 */
export function TapShield({ up }: { up: boolean }) {
  const [lingers, setLingers] = useState(false);
  useEffect(() => {
    if (up) return setLingers(true);
    const done = setTimeout(() => setLingers(false), LIFT_MS);
    return () => clearTimeout(done);
  }, [up]);
  return up || lingers ? <View aria-hidden style={styles.shield} testID="phone-tap-shield" /> : null;
}

const styles = StyleSheet.create({
  // Under the menu's own layers (`Menu.web.tsx`), over everything else.
  shield: { position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 9998 } as unknown as ViewStyle,
});
