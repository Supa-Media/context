import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { useColors } from "../theme";
import { space } from "../tokens";
import { useTurnedOn } from "../useEased";
import { SketchBox } from "./sketch/SketchBox";

/** The highlighter behind the name of the row that is picked, its two ends standing a little outside the name. */
export function PickedName({ on, seed, whole = false, centered = false, cursor = false, children }: {
  on: boolean;
  seed: string;
  /** A short name that is never cut to fit. */
  whole?: boolean;
  /** The name stands in the middle of a column, under a face, and stays there picked. */
  centered?: boolean;
  /** Where the arrow keys are in a palette, not a pick: it is there at once, so holding a key down never leaves the mark behind. */
  cursor?: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  const justPicked = useTurnedOn(on);
  if (!on) return <>{children}</>;
  return (
    <SketchBox look="pick" color={colors.pickWash} seed={seed} arrives={justPicked && !cursor} style={[styles.box, whole ? styles.whole : styles.fits, centered && styles.centered]}>
      {children}
    </SketchBox>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: "flex-start", marginHorizontal: -space.x1, paddingHorizontal: space.x1 },
  whole: { flexShrink: 0 },
  centered: { alignSelf: "center" },
  fits: { flexShrink: 1, minWidth: 0 },
});
