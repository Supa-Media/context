import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Platform, StyleSheet } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { radii } from "../../../../design/tokens";
import { flight } from "./floorDrawing";
import { TRIP_MS } from "./officeTime";

type Point = readonly [number, number];
const SIZE = 20;
/**
 * Messages as envelopes going from one desk to another, each once (`officeTime.ts`). It is a picture of what Agent Mail
 * says in words, so a screen reader passes over it, and under reduced motion the office leaves it out.
 */
export function OfficeMail({ trips }: { trips: readonly { readonly key: string; readonly from: Point; readonly to: Point }[] }) {
  return trips.map((trip) => <Envelope key={trip.key} from={trip.from} to={trip.to} />);
}

/** It keeps the way it set out on, wherever the desks go meanwhile. */
function Envelope({ from, to }: { from: Point; to: Point }) {
  const styles = useThemedStyles(makeStyles);
  const along = useRef(new Animated.Value(0)).current;
  const [steps] = useState(() => flight(from, to));
  useEffect(() => {
    const going = Animated.timing(along, { toValue: 1, duration: TRIP_MS, easing: Easing.inOut(Easing.quad), useNativeDriver: Platform.OS !== "web" });
    going.start();
    return () => going.stop();
  }, [along]);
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
