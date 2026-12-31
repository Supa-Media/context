/**
 * A meeting that did not reach its workspace, said where somebody is looking and not only on its own page. The host says
 * where it stands. Closing it hides the notice for this problem: the recording stays in Meetings with its Try again.
 * It stands down while anything records, which is the one thing not to be pulled away from.
 */
import { Pressable, StyleSheet, View } from "react-native";
import { CloseButton, layout, pointerType, radii, space, Text, useShadows, useThemedStyles, type Colors } from "@context/sdk/screens";
import type { MeetingsApp } from "../src/contract";
import { useMeetings } from "./useMeetingsApp";

export function NotSavedNotice({ app, showing, onOpen }: { app: MeetingsApp; /** The meeting whose page is up, which says all this itself. */ showing: string | null; onOpen: (id: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const { floating } = useShadows();
  const unsaved = useMeetings(app.state, (state) => state.unsaved());
  const recording = useMeetings(app.state, (state) => state.live() !== null);
  const [first, ...rest] = unsaved;
  if (first === undefined || first.outcome === null || recording || first.id === showing) return null;

  const { outcome, title } = first;
  const some = first.phase === "saved";
  const label = `${title} was not ${some ? "all " : ""}saved to your context. ${outcome.title}${rest.length > 0 ? ` And ${rest.length} more like it.` : ""}`;
  // Every one it names: closing "+2" and meeting the next would be a surprise.
  const close = () => unsaved.forEach(({ id }) => app.actions.dismissNotice(id));
  return (
    <View style={[styles.bar, { boxShadow: floating }]} accessibilityRole="alert" accessibilityLabel={label} testID="stranded-bar">
      <Pressable onPress={() => onOpen(first.id)} accessibilityRole="button" accessibilityLabel={`${label} Open the meeting.`} style={styles.middle} testID="stranded-bar-open">
        <View style={styles.dot} />
        <Text variant="foot" style={styles.title} numberOfLines={1}>{rest.length > 0 ? `${title} +${rest.length}` : title}</Text>
        <Text variant="foot" style={styles.reason} numberOfLines={1}>{some ? "not all saved" : "not saved"}</Text>
      </Pressable>
      {outcome.retry ? (
        <Pressable onPress={() => void app.actions.retry(first.id)} accessibilityRole="button" accessibilityLabel={`Try saving ${title} again`} style={({ pressed }) => [styles.action, pressed && styles.pressed]} testID="stranded-bar-retry">
          <Text variant="foot" style={styles.actionLabel}>Retry</Text>
        </Pressable>
      ) : null}
      <CloseButton onPress={close} label="Close this notice. The meeting stays in Meetings." size="sm" testID="stranded-bar-dismiss" />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { maxWidth: "100%", borderRadius: radii.pill, backgroundColor: colors.chrome, flexDirection: "row", alignItems: "center", gap: space.x1, paddingLeft: space.x3, paddingRight: space.x1, paddingVertical: 0 },
    middle: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: layout.minTouchTarget },
    dot: { width: 8, height: 8, borderRadius: radii.pill, backgroundColor: colors.crit },
    title: { color: colors.text, fontWeight: "600", flexShrink: 1 },
    reason: { color: colors.critText, flexShrink: 0 },
    action: { minHeight: layout.minTouchTarget, justifyContent: "center", paddingHorizontal: space.x2, borderRadius: radii.pill },
    actionLabel: { color: colors.text, fontWeight: "600", fontSize: pointerType.meta },
    pressed: { opacity: 0.6 },
  });
