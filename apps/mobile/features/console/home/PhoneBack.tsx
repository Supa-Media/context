import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { BackButton } from "../../design/components/BackButton";
import { Icon } from "../../design/components/Icon";
import { layout, radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors, type Shadows } from "../../design/theme";
import type { PhoneBackTarget } from "./phoneBack";

/**
 * The phone's top-left on any page below Home: ‹ and the name of where it
 * goes, up one level.
 *
 * The owner's second word on it (2026-10-15): *"Back button should just go
 * back, no need to click into specific folder i want to go back to. If needed
 * il click back three times to get to root folder"*. So one press is one level
 * — a note to its folder, a folder to the one it is in, the top to Home — and
 * there is no menu of levels to choose from (that was 2026-10-13's board C).
 * Holding it goes straight Home (2026-10-16), as does a swipe in from the
 * left edge (`EdgeSwipeHome`).
 *
 * It is the app's one Back (Dev, 2026-12-24): a chevron and the name of where
 * it goes. Over a page's cover or the map there is no paper to set words on,
 * so there it stays the round key alone.
 *
 * `after` is anything that has to stay beside it: a signed-out visitor's Sign
 * in, which is the one call to action the top bar carries and has nowhere else
 * to go.
 */
export function PhoneBack({
  levels,
  onGo,
  after,
  over = false,
}: {
  /** From `phoneBackLevels`: Home first, the page's own folder last. Never empty. */
  levels: PhoneBackTarget[];
  onGo: (target: PhoneBackTarget) => void;
  after?: ReactNode;
  /** Over a page's cover or the map: the round key alone, never a name beside it (owner, 2026-10-28). */
  over?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const nearest = levels[levels.length - 1]!;
  const home = levels[0]!;
  const press = {
    onPress: () => onGo(nearest),
    // Held: straight to Notes, the phone's first page, however deep (owner,
    // 2026-10-16). One level below it is the same place a press goes.
    onLongPress: () => onGo(home),
    testID: "phone-back",
  };
  const hint = home === nearest ? undefined : `Hold to go to ${home.label}`;
  return (
    <View style={styles.row}>
      {over ? (
        <Pressable
          {...press}
          accessibilityRole="button"
          accessibilityLabel={`Back to ${nearest.label}`}
          accessibilityHint={hint}
          style={({ pressed }) => [styles.key, pressed ? styles.pressed : null]}
        >
          <Icon name="chevronLeft" size={20} />
        </Pressable>
      ) : (
        <View style={styles.named}>
          <BackButton {...press} to={nearest.label} hint={hint} touch />
        </View>
      )}
      {after}
    </View>
  );
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minWidth: 0, flexShrink: 1 },
    // The bar starts 8 from the glass; the chevron's ink starts where the page's own words do.
    named: { flexShrink: 1, minWidth: 0, paddingLeft: space.x2 },
    key: {
      alignItems: "center",
      justifyContent: "center",
      width: layout.minTouchTarget,
      height: layout.minTouchTarget,
      minHeight: layout.minTouchTarget,
      borderRadius: radii.pill,
      backgroundColor: colors.chrome,
      boxShadow: shadows.floating,
    },
    pressed: { opacity: 0.7 },
  });
