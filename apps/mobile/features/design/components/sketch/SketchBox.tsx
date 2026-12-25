import { useEffect, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { motion } from "../../tokens/motion";
import { DrawOn } from "./DrawOn";
import { SketchMark } from "./SketchMark";
import type { SketchLook } from "./sketchGeometry";

/**
 * A row of content with a drawn mark behind it — the capsule's replacement
 * wherever the app shows a value or a filter (owner, 2026-11-04: note values
 * get the marker, underline or tape; a filter that is on gets the pencil
 * loop). It measures itself and hands its size to `SketchMark`; `look: null`
 * draws nothing, for a filter that is off.
 *
 * The highlighter (`pick`) swipes on when it arrives, in its own time (`highlightMs`, UI guide section 6), and goes at
 * once. One that was there when the box was first drawn is simply there.
 */
export function SketchBox({
  look,
  color,
  seed,
  strength,
  opaque,
  arrives = false,
  style,
  children,
  testID,
}: {
  look: SketchLook | null;
  color: string;
  /** Text naming what is drawn round, so it keeps one drawing. */
  seed: string;
  strength?: number;
  /** See `SketchMark`'s `opaque`. */
  opaque?: boolean;
  /** The box is drawn only while picked, and was picked just now (`useTurnedOn`), so its mark swipes on. */
  arrives?: boolean;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
  testID?: string;
}) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (size === null || size.width !== width || size.height !== height) setSize({ width, height });
  };
  const settled = useRef(look !== null && !arrives);
  useEffect(() => {
    if (look === null) settled.current = false;
  }, [look]);
  const mark =
    look === null || size === null ? null : (
      <SketchMark
        look={look}
        width={size.width}
        height={size.height}
        color={color}
        seed={seed}
        {...(strength === undefined ? {} : { strength })}
        {...(opaque === undefined ? {} : { opaque })}
        {...(testID === undefined ? {} : { testID: `${testID}-mark-${look}` })}
      />
    );
  return (
    <View style={[styles.box, style]} onLayout={onLayout} testID={testID}>
      {look === "pick" && size !== null ? (
        <DrawOn plays={!settled.current} ms={motion.highlightMs} width={size.width + BLEED * 2} height={size.height + BLEED * 2} style={styles.swipe}>
          <View style={styles.inset}>{mark}</View>
        </DrawOn>
      ) : (
        mark
      )}
      {children}
    </View>
  );
}

/** `SketchMark`'s own room round its box. */
const BLEED = 4;

const styles = StyleSheet.create({
  swipe: { position: "absolute", left: -BLEED, top: -BLEED },
  inset: { position: "absolute", left: BLEED, top: BLEED },
  box: { position: "relative", flexDirection: "row", alignItems: "center" },
});
