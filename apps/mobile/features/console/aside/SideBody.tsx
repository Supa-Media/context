import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet } from "react-native";
import { space } from "../../design/tokens";

const FillContext = createContext<((fills: boolean) => void) | null>(null);

/**
 * Called by what a page put in the panel when it scrolls itself (a bot's chat: its head stays at the top and its box at
 * the foot). While it is drawn it gets the panel's whole height and width, as Tex's chat does. Outside a panel it does
 * nothing.
 */
export function useFillSide() {
  const setFills = useContext(FillContext);
  useLayoutEffect(() => {
    setFills?.(true);
    return () => setFills?.(false);
  }, [setFills]);
}

/** The right panel's room for what a page offers it (`pageSide.tsx`): padded and scrolling, unless its content fills it. */
export function SideBody({ children }: { children: ReactNode }) {
  const [fills, setFills] = useState(false);
  return (
    <FillContext.Provider value={setFills}>
      <ScrollView style={styles.body} contentContainerStyle={fills ? styles.fill : styles.padded} scrollEnabled={!fills} testID="aside-area">
        {children}
      </ScrollView>
    </FillContext.Provider>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, minHeight: 0 },
  fill: { flex: 1, minHeight: 0 },
  padded: { paddingHorizontal: space.x4, paddingTop: space.x2, paddingBottom: space.x6 },
});
