/** Tex: its # on its blue, wherever Tex is drawn as who did something. No bot's character is ever a #. */

import { StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { radii } from "../../design/tokens";
import { TEX_MARK } from "./botCharacter";

export function TexFace({ size }: { size: number }) {
  const themed = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={[themed.tex, { width: size, height: size }]} testID="tex-face" aria-hidden>
      <Svg width={size * 0.48} height={size * 0.48} viewBox="0 0 1 1" fill="none">
        <Path d={TEX_MARK} stroke={colors.switchKnob} strokeWidth={0.13} strokeLinecap="round" />
      </Svg>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    tex: { borderRadius: radii.pill, backgroundColor: colors.emptyMark, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  });
