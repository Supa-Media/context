import { BlurView } from "expo-blur";
import { Platform, StyleSheet, View } from "react-native";
import { useColors, useScheme } from "../theme";
import { GLASS_FILL, type GlassProps } from "./glassStyle";

/**
 * The phone's glass, in the apps (`Glass.web.tsx` is the browser's). iOS blurs what is under it. Android's blur redraws
 * the page behind it every frame, so there it is the same paper with nothing showing through.
 */
export function Glass({ radius, deep = false, shadow }: GlassProps) {
  const colors = useColors();
  const dark = useScheme() === "dark";
  const round = { borderRadius: radius };
  const blurs = Platform.OS === "ios";
  return (
    <>
      <View pointerEvents="none" style={[GLASS_FILL, round, { boxShadow: shadow }]} />
      {blurs ? (
        // The blur is cut to the shape by a box of its own: a box that clips has no shadow.
        <View pointerEvents="none" style={[GLASS_FILL, round, styles.cut]}>
          <BlurView tint={dark ? "dark" : "light"} intensity={deep ? 48 : 36} style={GLASS_FILL} />
        </View>
      ) : null}
      <View
        pointerEvents="none"
        style={[GLASS_FILL, round, styles.edge, { borderColor: colors.lineStrong, backgroundColor: blurs ? colors.glass : colors.glassSolid }]}
      />
    </>
  );
}

const styles = StyleSheet.create({
  cut: { overflow: "hidden" },
  edge: { borderWidth: StyleSheet.hairlineWidth },
});
