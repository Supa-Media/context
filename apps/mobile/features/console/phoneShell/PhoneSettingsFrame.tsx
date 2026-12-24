import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Text } from "../../design/components/Text";
import { layout, motion, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { useReducedMotion } from "../../design/useReducedMotion";
import { PhoneKey } from "./PhoneKeys";
import { PushedPage } from "./PushedPage";

/**
 * Settings in the phone's three tabs: a page pushed over You, with a round Back, its name between the ends, and a swipe
 * right anywhere to go back. It closes once it is off the screen, so what is under it is there the whole way.
 */
export function PhoneSettingsFrame({ onBack, onClose, children }: { /** Out of a page inside Settings; absent on its first. */ onBack?: () => void; onClose: () => void; children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  // Drawn empty once, so the page has somewhere to come from.
  const [on, setOn] = useState(false);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    setOn(true);
    return () => clearTimeout(leaving.current);
  }, []);
  const back = () => {
    if (onBack !== undefined) return onBack();
    setOn(false);
    leaving.current = setTimeout(onClose, reduced ? 0 : motion.crossMs);
  };
  return (
    <PushedPage
      onBack={back}
      over={
        on ? (
          <View style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]} testID="phone-settings-page">
            <View style={styles.head}>
              <PhoneKey icon="chevronLeft" label={onBack === undefined ? "Back to You" : "Back to Settings"} onPress={back} testID="settings-overlay-back" />
              <Text style={styles.name} accessibilityRole="header">
                Settings
              </Text>
              <View style={styles.end} />
            </View>
            {children}
          </View>
        ) : null
      }
    >
      {null}
    </PushedPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, backgroundColor: colors.ground },
    head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: layout.phoneTopBar, paddingHorizontal: space.x3 },
    name: { fontSize: touchType.ui, fontWeight: "600", color: colors.text },
    end: { width: layout.minTouchTarget },
  });
