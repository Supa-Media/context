/**
 * A meeting that did not reach its workspace, said where somebody is looking and not only on its own page. The host says
 * where it stands. Closing it hides the notice for this problem: the recording stays in Meetings with its Try again.
 * It stands down while anything records, which is the one thing not to be pulled away from.
 */
import { Pressable, StyleSheet, View } from "react-native";
import { CloseButton, layout, radii, space, StatusWords, Text, TextLink, useShadows, useThemedStyles, type Colors } from "@context/sdk/screens";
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
        <Text variant="foot" style={styles.title} numberOfLines={1}>{rest.length > 0 ? `${title} +${rest.length}` : title}</Text>
        <StatusWords tone="blocked" variant="foot" numberOfLines={1} style={styles.reason}>{some ? "not all saved" : "not saved"}</StatusWords>
      </Pressable>
      {outcome.retry ? (
        <TextLink label="Try again" onPress={() => void app.actions.retry(first.id)} accessibilityLabel={`Try saving ${title} again`} style={styles.action} testID="stranded-bar-retry" />
      ) : null}
      <View style={styles.close}><CloseButton onPress={close} label="Close this notice. The meeting stays in Meetings." size="sm" testID="stranded-bar-dismiss" /></View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    bar: { maxWidth: "100%", borderRadius: radii.popup, backgroundColor: colors.chrome, flexDirection: "row", alignItems: "center", gap: space.x1, paddingLeft: space.x3, paddingRight: space.x1, paddingVertical: 0 },
    middle: { flexShrink: 1, flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: layout.minTouchTarget },
    title: { color: colors.text, fontWeight: "600", flexShrink: 1 },
    reason: { flexShrink: 0, alignSelf: "center" },
    action: { flexShrink: 0, paddingHorizontal: space.x2, paddingVertical: space.x3 },
    close: { alignSelf: "center" },
  });
