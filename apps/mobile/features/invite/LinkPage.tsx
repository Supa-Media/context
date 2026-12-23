import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { CenteredScroll } from "../design/components/CenteredScroll";
import { Text } from "../design/components/Text";
import { useThemedStyles, type Colors } from "../design/theme";

/**
 * The chrome of the pages an emailed or texted link opens (an account, a text, a
 * vault entry, a connection): one dark ground, the wordmark, and
 * a column that centres on a tall window and scrolls on a short one.
 *
 * `CenteredScroll` is not optional here for the reason it is not optional on
 * a sign-in. The window it lands in is often a 390x700 phone somebody opened
 * a message in, and centred inside a clipped flex box the buttons would be off
 * the bottom of the screen with nothing to scroll.
 */
export function InvitePage({
  children,
  testID,
}: {
  children: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.ground}>
      <CenteredScroll testID={testID}>
        <View style={styles.wrap}>
          <Text variant="mark" style={styles.mark}>
            Context
            <Text variant="mark" style={styles.markSuffix}>
              .lc
            </Text>
          </Text>
          {children}
        </View>
      </CenteredScroll>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    ground: { flex: 1, backgroundColor: colors.ground, overflow: "hidden" },
    wrap: {
      width: "100%",
      maxWidth: 560,
      marginHorizontal: "auto",
      paddingHorizontal: 28,
      paddingVertical: 48,
    },
    mark: { alignSelf: "flex-start", marginBottom: 30 },
    markSuffix: { color: colors.accent },
  });
