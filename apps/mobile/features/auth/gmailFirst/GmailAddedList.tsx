import { StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { pointerType as t, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { radii } from "../../design/tokens/radii";

/**
 * The Gmails already added, on the Gmail pages (Tex onboarding, req 5: "a list
 * of the emails already added with an Add another button"). The main email is
 * marked, so a person adding a work Gmail sees which one invitations go to.
 * Said in plain words: no pill, no dot (UI guide, sections 2 and 7).
 * Nothing is drawn before the first one.
 */
export function GmailAddedList({ gmails, mainEmail }: { gmails: readonly string[]; mainEmail: string | null }) {
  const styles = useThemedStyles(makeStyles);
  if (gmails.length === 0) return null;
  return (
    <View style={styles.box} testID="gmail-added-list">
      <Text variant="eyebrow" style={styles.cap}>Your Gmails</Text>
      {gmails.map((address, index) => (
        <View key={address} style={[styles.row, index > 0 && styles.rule]} testID="gmail-added-row">
          <Text style={styles.address} numberOfLines={1}>
            {address}
          </Text>
          {address === mainEmail ? <Text variant="meta" style={styles.tag}>Main email</Text> : null}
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
    },
    row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 },
    rule: { borderTopWidth: 1, borderTopColor: colors.line },
    address: { flex: 1, fontSize: t.body, color: colors.text },
    tag: { color: colors.muted },
  });
