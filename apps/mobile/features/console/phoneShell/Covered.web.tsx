import { useLayoutEffect, useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

/** `Covered.tsx`'s web half: `inert`, which keeps the Tab key out as well and which React Native Web does not pass on. */
export function Covered({ covered, children }: { covered: boolean; children: ReactNode }) {
  const root = useRef<View | null>(null);
  useLayoutEffect(() => {
    (root.current as unknown as HTMLElement | null)?.toggleAttribute("inert", covered);
  }, [covered]);
  return (
    <View ref={root} style={styles.fill}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 } });
