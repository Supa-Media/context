import { useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Path, Svg } from "react-native-svg";
import { seedOf, sketchStrokes } from "../../../../design/components/sketch/sketchGeometry";
import { useColors, type Colors } from "../../../../design/theme";
import type { Standing } from "../readingWords";

/** What the strip is made of: plain masking tape, one of the two standings the Color look tints, or lit as a place to drop on. */
export type TapeTone = "plain" | "good" | "off" | "drop";
export const toneOf = (standing: Standing, look: "rings" | "color"): TapeTone => (look === "color" && (standing === "good" || standing === "off") ? standing : "plain");
const wash = (colors: Colors): Record<TapeTone, string> => ({ plain: colors.tapeWash, good: colors.okBorder, off: colors.warnBorder, drop: colors.accentDim });

/** Room beside the box for the torn ends. */
const BLEED = 4;
/** The shared strip is drawn this much past its box, above and below; here one strip sits close under another. */
const OVER = 2;

/**
 * A strip of masking tape behind something, torn at both ends. The shared `SketchBox` draws the same strip in one paper
 * colour only; the Color look needs it in a standing's own wash.
 */
export function Tape({ tone, seed, strong = false, style, children }: { tone: TapeTone; seed: string; strong?: boolean; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const colors = useColors();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const strokes = useMemo(() => sketchStrokes("tape", size.width, size.height - OVER * 2, seedOf(seed)), [size, seed]);
  return (
    <View
      style={style}
      onLayout={({ nativeEvent: { layout } }) => setSize((was) => (was.width === layout.width && was.height === layout.height ? was : { width: layout.width, height: layout.height }))}
    >
      {strokes.length === 0 ? null : (
        <Svg width={size.width + BLEED * 2} height={size.height + BLEED * 2} style={styles.strip} pointerEvents="none" aria-hidden>
          {strokes.flatMap(({ d }, i) => (strong ? [0, 1] : [0]).map((pass) => <Path key={`${i}-${pass}`} d={d} transform={`translate(${BLEED},${BLEED + OVER})`} fill={wash(colors)[tone]} />))}
        </Svg>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ strip: { position: "absolute", left: -BLEED, top: -BLEED } });
