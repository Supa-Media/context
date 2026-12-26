import { Pressable, StyleSheet, View } from "react-native";
import { Icon } from "../../design/components/Icon";
import { layout, radii } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";

/** The end of the phone's message box: a microphone, and a round Send in ink that is always there, grey until it can. */
export function TexPageKeys({ mic, send }: { mic: { live: boolean; disabled: boolean; onPress: () => void } | null; send: { stops: boolean; label: string; enabled: boolean; onPress: () => void } }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  return (
    <View style={styles.keys}>
      {mic === null ? null : (
        <Pressable onPress={mic.onPress} disabled={mic.disabled} accessibilityRole="button" accessibilityLabel={mic.live ? "Stop dictating" : "Dictate"} style={({ pressed }) => [styles.key, mic.live && styles.live, pressed && styles.pressed]} testID="tex-mic">
          <Icon name="mic" size={20} color={colors.text} />
        </Pressable>
      )}
      <Pressable onPress={send.onPress} disabled={!send.enabled} accessibilityRole="button" accessibilityLabel={send.label} accessibilityState={{ disabled: !send.enabled }} style={({ pressed }) => [styles.key, send.enabled ? styles.send : styles.quiet, pressed && styles.pressed]} testID="tex-send">
        <Icon name={send.stops ? "stop" : "arrowUp"} size={20} color={send.enabled ? colors.ground : colors.muted} />
      </Pressable>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    keys: { flexDirection: "row", alignItems: "center" },
    key: { width: layout.minTouchTarget, height: layout.minTouchTarget, borderRadius: radii.pill, alignItems: "center", justifyContent: "center" },
    live: { backgroundColor: colors.rowSelected },
    send: { backgroundColor: colors.text },
    quiet: { backgroundColor: colors.chipFill },
    pressed: { transform: [{ scale: 0.92 }] },
  });
