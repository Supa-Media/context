import { useEffect, useRef } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { layout, radii } from "../../design/tokens";
import { meetings } from "../controller";
import { TransportMark } from "./TransportMark";

const SIDE = { sm: 28, md: 36, lg: layout.minTouchTarget } as const;

/**
 * Pause, as its mark, and Resume in its place as a word once it is held (the
 * approved mock, Dev, 2026-12-27). One control in two shapes, so a keyboard
 * that pressed the one is left on the other.
 */
export function PauseKey({ paused, size, disabled, testID }: { paused: boolean; size: "sm" | "md" | "lg"; disabled: boolean; testID: string }) {
  const place = useRef<View | null>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (Platform.OS === "web") (place.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[role="button"], button')?.focus();
  }, [paused]);
  const press = () => {
    pressed.current = true;
    void (paused ? meetings.resume() : meetings.pause());
  };
  const key = paused ? (
    <Button kind="quiet" size={size} label="Resume" disabled={disabled} onPress={press} accessibilityLabel="Resume recording" testID={testID} />
  ) : (
    <Pressable
      onPress={press}
      role="button"
      accessibilityLabel="Pause recording"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed: held }) => [styles.key, { width: SIDE[size], height: SIDE[size] }, (held || disabled) && styles.dim]}
      testID={testID}
    >
      <TransportMark paused={false} tone="ink" size={size === "sm" ? 14 : 16} />
    </Pressable>
  );
  return (
    <View ref={place} style={styles.place}>
      {key}
    </View>
  );
}

const styles = StyleSheet.create({
  place: { alignSelf: "center" },
  key: { alignItems: "center", justifyContent: "center", borderRadius: radii.control },
  dim: { opacity: 0.5 },
});
