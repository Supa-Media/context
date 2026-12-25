/** A bot's own picture while it works: it has no eyes to move, so it fades to two thirds and back. Still under reduced motion. */

import { useEffect, useRef } from "react";
import { Animated, Easing, type ImageStyle, type StyleProp } from "react-native";
import { motion } from "../../design/tokens";
import { useReducedMotion } from "../../design/useReducedMotion";

const HALF_MS = 2000;

export function BreathingPicture({ src, style }: { src: string; style: StyleProp<ImageStyle> }) {
  const reduced = useReducedMotion();
  const fade = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduced) return;
    const to = (toValue: number) => Animated.timing(fade, { toValue, duration: HALF_MS, easing: Easing.bezier(...motion.easeBezier), useNativeDriver: false });
    const loop = Animated.loop(Animated.sequence([to(0.65), to(1)]));
    loop.start();
    return () => {
      loop.stop();
      fade.setValue(1);
    };
  }, [reduced, fade]);
  return <Animated.Image source={{ uri: src }} style={[style, { opacity: fade }]} testID="bot-avatar-logo" aria-hidden />;
}
