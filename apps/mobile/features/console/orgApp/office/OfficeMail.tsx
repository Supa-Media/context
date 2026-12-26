import { useEffect, useMemo, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { motion, radii } from "../../../design/tokens";
import { flight } from "./floorDrawing";

type Point = readonly [number, number];
const SIZE = 20;
/** A trip across the office is something live to watch, not a change to follow: slow, and then a rest. */
const TRIP = motion.highlightMs * 1.6;
const REST = motion.breathMs * 2;

/**
 * The day's mail as an envelope going from one desk to the next, one at a time. It is a picture of what Agent Mail says
 * in words, so a screen reader passes over it, and under reduced motion the office leaves it out.
 */
export function OfficeMail({ trips }: { trips: readonly (readonly [Point, Point])[] }) {
  const styles = useThemedStyles(makeStyles);
  const [turn, setTurn] = useState(0);
  const along = useRef(new Animated.Value(0)).current;
  const trip = trips.length === 0 ? undefined : trips[turn % trips.length];
  const key = trip?.flat().join(" ");
  const steps = useMemo(() => (trip === undefined ? null : flight(trip[0], trip[1])), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (steps === null) return;
    along.setValue(0);
    const going = Animated.sequence([
      Animated.delay(REST),
      Animated.timing(along, { toValue: 1, duration: TRIP, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== "web" }),
    ]);
    going.start(({ finished }) => finished && setTurn((was) => was + 1));
    return () => going.stop();
  }, [along, steps, turn]);
  if (steps === null) return null;
  const inputRange = steps.map((_, i) => i / (steps.length - 1));
  return (
    <Animated.View
      aria-hidden
      testID="org-office-mail"
      style={[
        styles.envelope,
        {
          opacity: along.interpolate({ inputRange: [0, 0.15, 0.85, 1], outputRange: [0, 1, 1, 0] }),
          transform: [
            { translateX: along.interpolate({ inputRange, outputRange: steps.map(([x]) => x - SIZE / 2) }) },
            { translateY: along.interpolate({ inputRange, outputRange: steps.map(([, y]) => y - SIZE / 2) }) },
          ],
        },
      ]}
    >
      <Icon name="mail" size={SIZE} />
    </Animated.View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({ envelope: { position: "absolute", left: 0, top: 0, pointerEvents: "none", backgroundColor: colors.cardSurface, borderRadius: radii.xs } });
