import { StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { fonts, pointerType as t, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { radii } from "../../design/tokens/radii";

/**
 * The Gmails already added, on the Gmail pages (Tex onboarding, req 5: "a list
 * of the emails already added with an Add another button"). The main email is
 * marked, so a person adding a work Gmail sees which one invitations go to.
 * Nothing is drawn before the first one.
 */
export function GmailAddedList({ gmails, mainEmail }: { gmails: readonly string[]; mainEmail: string | null }) {
  const styles = useThemedStyles(makeStyles);
  if (gmails.length === 0) return null;
  return (
    <View style={styles.box} testID="gmail-added-list">
      <Text style={styles.cap}>Added</Text>
      {gmails.map((address, index) => (
        <View key={address} style={[styles.row, index > 0 && styles.rule]} testID="gmail-added-row">
          <View style={styles.dot} />
          <Text style={styles.address} numberOfLines={1}>
            {address}
          </Text>
          {address === mainEmail ? <Text style={styles.tag}>Main email</Text> : null}
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    box: {
      marginTop: space.x5,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.card,
      paddingHorizontal: 14,
      paddingBottom: space.x1,
    },
    cap: {
      paddingTop: 10,
      paddingBottom: space.x1,
      fontSize: t.meta,
      color: colors.muted,
      textTransform: "uppercase",
      letterSpacing: 0.5,
    },
    row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
    rule: { borderTopWidth: 1, borderTopColor: colors.line },
    dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.ok },
    address: { flex: 1, fontSize: t.body, color: colors.text },
    tag: {
      fontFamily: fonts.body,
      fontSize: t.meta,
      color: colors.accentText,
      backgroundColor: colors.accentDim,
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: radii.pill,
      overflow: "hidden",
    },
  });
