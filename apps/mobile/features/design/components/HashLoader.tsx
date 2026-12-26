import { useEffect, useRef } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import { Path, Svg } from "react-native-svg";
import { useColors } from "../theme";
import { HASH_STROKES } from "./hashStrokes";

/** Longer than any of the strokes, so one dash covers a whole stroke. */
const DASH = 84;
/** One turn: the four strokes are drawn, the # rests, and it fades to be written again. */
const TURN_MS = 3000;
/** When each stroke starts, as a share of the turn, and how long it takes to draw. */
const STARTS = [0, 0.08, 0.16, 0.24] as const;
const STROKE = 0.09;
/** A stroke that has not started is not there: a round cap would show as a dot. */
const BLINK = 0.001;

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * The # writing itself, which is how the product waits (Dev, 2026-12-24, in
 * place of a spinner). `still` is the finished #: for reduced motion, which the
 * caller has already asked about, and for an empty page.
 */
export function HashLoader({ size, still = false, color, testID }: { size: number; still?: boolean; /** The accent by default; a filled button gives its own words' colour. */ color?: string; testID?: string }) {
  const { accent } = useColors();
  const turn = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (still) return;
    turn.setValue(0);
    const loop = Animated.loop(Animated.timing(turn, { toValue: 1, duration: TURN_MS, easing: Easing.linear, useNativeDriver: false }));
    loop.start();
    return () => loop.stop();
  }, [still, turn]);

  return (
    <View aria-hidden style={{ width: size, height: size }} testID={testID}>
      <Animated.View style={[StyleSheet.absoluteFill, still ? null : { opacity: turn.interpolate({ inputRange: [0, 0.8, 0.96, 1], outputRange: [1, 1, 0, 0] }) }]}>
        <Svg width={size} height={size} viewBox="0 0 100 100">
          {HASH_STROKES.map((d, index) => {
            const from = STARTS[index]!;
            return (
              <AnimatedPath
                key={d}
                d={d}
                fill="none"
                stroke={color ?? accent}
                strokeWidth={9}
                strokeLinecap="round"
                {...(still
                  ? {}
                  : {
                      strokeDasharray: [DASH, DASH],
                      strokeDashoffset: turn.interpolate({ inputRange: [from, from + STROKE], outputRange: [DASH, 0], extrapolate: "clamp" }),
                      strokeOpacity: turn.interpolate({ inputRange: [from, from + BLINK], outputRange: [0, 1], extrapolate: "clamp" }),
                    })}
              />
            );
          })}
        </Svg>
      </Animated.View>
    </View>
  );
}
