import { Link } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { FlowPage } from "../../../features/design/components/FlowPage";
import { Text } from "../../../features/design/components/Text";
import { fonts, pointerType as t, space } from "../../../features/design/tokens";
import { useThemedStyles, type Colors } from "../../../features/design/theme";
import { PREVIEWS, plainPreviewTitle } from "../../../features/onboarding/redesign/registry";

/**
 * `/preview/onboarding`: the design review index for the redesigned onboarding
 * screens.
 *
 * A dev-only surface. Every new step lives here first, with sample props, so
 * reviewers can look at each screen without an account and CI can smoke-test
 * that every one renders. Outside the `(app)` group on purpose: the point is
 * to view the screens without an auth gate. Reachability's exemption list
 * carries the same explanation from the routing side.
 */
export default function PreviewIndex() {
  const styles = useThemedStyles(makeStyles);
  return (
    <FlowPage
      title="Onboarding screens"
      mark={false}
      width="wide"
      lede="Each new onboarding screen, drawn with sample content so you can see it without signing in."
    >
      <View style={styles.list}>
        {PREVIEWS.map((preview) => (
          <Link key={preview.key} href={`/preview/onboarding/${preview.key}`} asChild>
            <Pressable style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="link">
              <Text style={styles.rowTitle}>{plainPreviewTitle(preview.title)}</Text>
            </Pressable>
          </Link>
        ))}
      </View>
    </FlowPage>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    list: { alignSelf: "stretch", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
    row: {
      minHeight: 48,
      justifyContent: "center",
      paddingVertical: space.x3,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    rowTitle: { fontFamily: fonts.body, fontSize: t.ui, fontWeight: "500", color: colors.text },
    pressed: { opacity: 0.7 },
  });
