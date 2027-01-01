/** The page's own size, and what it keeps clear of: on a phone it is all there is, so the clock and the home bar; everywhere, the keyboard. */

import { useContext, useRef, useState } from "react";
import type { LayoutChangeEvent, View } from "react-native";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { useKeyboardRoom } from "../../../../design/keyboardRoom";
import { ACROSS_FROM, SPLIT_FROM } from "./columns";

export function usePageRoom(compact: boolean) {
  const [width, setWidth] = useState(ACROSS_FROM + SPLIT_FROM);
  const system = useContext(SafeAreaInsetsContext);
  const root = useRef<View>(null);
  const keyboard = useKeyboardRoom(root);
  const edges = { paddingTop: compact ? (system?.top ?? 0) : 0, paddingBottom: Math.max(compact ? (system?.bottom ?? 0) : 0, keyboard) };
  return { width, root, edges, measure: (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width) };
}
