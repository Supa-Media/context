/** The edge between two columns: drag it, or focus it and press the arrow keys. */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanResponder, Platform, StyleSheet, View, type ViewStyle } from "react-native";
import { holdDocumentStill } from "../../../../app/appFrame/holdDocumentStill";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { layout } from "../../../../design/tokens";

export function ColumnEdge({ label, width, from, onResize, onStep, onDone, testID }: {
  label: string;
  /** The column's width as drawn. */
  width: number;
  /** The side of its row the column is measured from. */
  from: "left" | "right";
  onResize: (to: number) => void;
  /** An arrow key: wider (1) or narrower (-1). */
  onStep: (way: 1 | -1) => void;
  /** The drag ended, or a key was pressed. */
  onDone: () => void;
  testID: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const [active, setActive] = useState(false);
  // Refs, never dependencies: a responder rebuilt mid-drag starts its distance again from zero (see `ExplorerResizer`).
  const live = useRef({ width, onResize, onDone });
  useEffect(() => {
    live.current = { width, onResize, onDone };
  });
  const start = useRef(width);
  const release = useRef<(() => void) | null>(null);
  const toward = from === "left" ? 1 : -1;
  const end = useCallback(() => {
    release.current?.();
    release.current = null;
    setActive(false);
    live.current.onDone();
  }, []);
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          start.current = live.current.width;
          release.current = holdDocumentStill();
          setActive(true);
        },
        onPanResponderMove: (_event, gesture) => live.current.onResize(start.current + toward * gesture.dx),
        // The browser's text selection asks for the gesture as soon as the pointer crosses a word.
        onPanResponderTerminationRequest: () => false,
        onPanResponderRelease: end,
        onPanResponderTerminate: end,
      }),
    [end, toward],
  );
  const keys = Platform.OS === "web" ? {
    tabIndex: 0 as const,
    onFocus: () => setActive(true),
    onBlur: () => setActive(false),
    onKeyDown: (event: { key: string; preventDefault: () => void }) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      onStep((event.key === "ArrowRight") === (from === "left") ? 1 : -1);
      onDone();
    },
  } : null;
  return (
    <View
      {...responder.panHandlers}
      {...keys}
      role="separator"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      style={[styles.edge, { [from]: width - layout.explorerSeamOverhang - 1 }, active && styles.active]}
      testID={testID}
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    edge: { position: "absolute", top: 0, bottom: 0, zIndex: 1, width: layout.seamWidth, ...(Platform.OS === "web" ? ({ cursor: "col-resize", outlineStyle: "none", touchAction: "none" } as unknown as ViewStyle) : null) },
    active: { backgroundColor: colors.accentDim },
  });
