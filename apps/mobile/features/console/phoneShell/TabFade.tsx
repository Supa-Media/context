import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Platform, StyleSheet } from "react-native";
import { motion } from "../../design/tokens";
import { useSharedReducedMotion } from "../../design/components/Reveal";

/** A tab that lies over the console: it comes in softly, goes at once, and is kept while it is away. */
export function TabFade({ shown, children }: { shown: boolean; children: ReactNode }) {
  const reduced = useSharedReducedMotion();
  const seen = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!shown) return seen.setValue(0);
    if (reduced) return seen.setValue(1);
    const coming = Animated.timing(seen, { toValue: 1, duration: motion.layoutMs, useNativeDriver: Platform.OS !== "web" });
    coming.start();
    return () => coming.stop();
  }, [shown, reduced, seen]);
  return <Animated.View style={[styles.over, { opacity: seen }, !shown && styles.away]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  over: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
  away: { display: "none" },
});
