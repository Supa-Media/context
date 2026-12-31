import { useEffect, useRef } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Button, Icon } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";

/** Pause, and Resume in its place once it is held. A keyboard that pressed the one is left on the other. */
export function PauseButton({ app, paused, disabled, size, bare = false, testID }: { app: MeetingsApp; paused: boolean; disabled?: boolean; size: "sm" | "md" | "lg"; /** The word alone, where there is no room for its mark. */ bare?: boolean; testID: string }) {
  const place = useRef<View | null>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    if (Platform.OS === "web") (place.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>('[role="button"], button')?.focus();
  }, [paused]);
  const press = () => {
    pressed.current = true;
    void (paused ? app.actions.resume() : app.actions.pause());
  };
  return (
    <View ref={place} style={styles.place}>
      <Button
        kind="quiet"
        size={size}
        label={paused ? "Resume" : "Pause"}
        {...(bare ? {} : { icon: ({ size: mark }: { size: number }) => <Icon name={paused ? "play" : "pause"} size={mark} /> })}
        disabled={disabled}
        onPress={press}
        accessibilityLabel={paused ? "Resume recording" : "Pause recording"}
        testID={testID}
      />
    </View>
  );
}

const styles = StyleSheet.create({ place: { alignSelf: "center" } });
