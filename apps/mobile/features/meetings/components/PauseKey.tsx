import { useEffect, useRef } from "react";
import { Platform, StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { Icon } from "../../design/components/Icon";
import { meetings } from "../controller";

/**
 * Pause, and Resume in its place once it is held: the shared outlined button,
 * a mark and a word (Dev2, 2026-12-29, of the bare mark it was: "make the
 * buttons look better"). A keyboard that pressed the one is left on the other.
 */
export function PauseKey({ paused, bare = false, size, disabled, testID }: { paused: boolean; /** The word alone, where there is no room for its mark. */ bare?: boolean; size: "sm" | "md" | "lg"; disabled: boolean; testID: string }) {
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
  return (
    <View ref={place} style={styles.place}>
      <Button
        kind="quiet"
        size={size}
        label={paused ? "Resume" : "Pause"}
        {...(bare ? {} : { icon: ({ size: glyph }: { size: number }) => <Icon name={paused ? "play" : "pause"} size={glyph} /> })}
        disabled={disabled}
        onPress={press}
        accessibilityLabel={paused ? "Resume recording" : "Pause recording"}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  place: { alignSelf: "center" },
});
