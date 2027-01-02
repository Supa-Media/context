import { useMemo } from "react";
import { Path, Rect, Svg } from "react-native-svg";
import { lightColors } from "../design/tokens/colors";
import { TEXT_TEX_COPY as COPY } from "./textTex";
import { qrPath } from "./textTexQr";

/** The QR of the "Text Tex" page (`TextTexHandoff.tsx`), loaded only when one is drawn. */
export function TextTexCode({ text, drawn }: { text: string; drawn: number }) {
  const { size, d } = useMemo(() => qrPath(text), [text]);
  const quiet = 2;
  return (
    <Svg width={drawn} height={drawn} viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`} accessibilityLabel={COPY.underQr}>
      {/* Ink on paper from the light palette in either theme: a scanner reads dark on light, and an inverted code fails on many phones. */}
      <Rect x={-quiet} y={-quiet} width={size + quiet * 2} height={size + quiet * 2} fill={lightColors.ground} />
      <Path d={d} fill={lightColors.text} />
    </Svg>
  );
}
