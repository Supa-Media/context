import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import { useColors } from "../theme";
import { space } from "../tokens";
import { SketchBox } from "./sketch/SketchBox";

/** The highlighter behind the name of the row that is picked, its two ends standing a little outside the name. */
export function PickedName({ on, seed, whole = false, children }: {
  on: boolean;
  seed: string;
  /** A short name that is never cut to fit. */
  whole?: boolean;
  children: ReactNode;
}) {
  const colors = useColors();
  if (!on) return <>{children}</>;
  return (
    <SketchBox look="pick" color={colors.pickWash} seed={seed} style={[styles.box, whole ? styles.whole : styles.fits]}>
      {children}
    </SketchBox>
  );
}

const styles = StyleSheet.create({
  box: { alignSelf: "flex-start", marginHorizontal: -space.x1, paddingHorizontal: space.x1 },
  whole: { flexShrink: 0 },
  fits: { flexShrink: 1, minWidth: 0 },
});
