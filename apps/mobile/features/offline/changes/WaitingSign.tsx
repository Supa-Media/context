import { StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../app/frame";
import { PressRow } from "../../design/components/Button";
import { StatusWords } from "../../design/components/StatusWords";
import { TouchSlop } from "../../design/components/TouchSlop";
import { Text } from "../../design/components/Text";
import { useColors } from "../../design/theme";
import { layout, leading, pointerType, space } from "../../design/tokens";
import { markOf, questionOf, type Say } from "./conflicts";
import type { PropertyChange } from "./propertyChanges";

interface Props {
  change: PropertyChange;
  title: string;
  say: Say;
  onChoose(): void;
  onDismiss?(): void;
}

export function WaitingSign({ change, title, say, onChoose, onDismiss }: Props) {
  const colors = useColors();
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const fontSize = phone ? layout.phoneRowMeta : pointerType.meta;
  const type = { fontSize, lineHeight: leading(fontSize, 1.4) };
  const kind = markOf([change], change.noteId, change.key)?.kind;
  if (kind === "waiting") {
    return <StatusWords numberOfLines={1} style={styles.status} tone="waiting" textStyle={type}>Waiting to sync</StatusWords>;
  }
  const refused = kind === "refused";
  const value = change.value === null ? null : say(change.key, change.value);
  const words = refused ? (value === null ? "Not saved" : `Not saved: ${value}`) : questionOf(change, title, say).row;
  const label = refused ? "Dismiss" : "Choose";
  const pad = Math.ceil((layout.minTouchTarget - type.lineHeight) / 2);
  return (
    <View style={[styles.status, styles.row]}>
      {/* Never cut: for a refused change this is the only place its value can be read. */}
      <StatusWords tone="blocked" textStyle={type} style={styles.words}>
        {words}
        <Text aria-hidden style={type}>{" ·"}</Text>
      </StatusWords>
      <PressRow accessibilityLabel={`${label}: ${title}`} hitSlop={{ top: pad, bottom: pad }}
        onPress={(event) => {
          event.stopPropagation();
          if (refused) onDismiss?.();
          else onChoose();
        }} style={styles.choose}>
        <Text style={[type, { color: colors.accent }]}>{label}</Text>
        <TouchSlop y={pad} />
      </PressRow>
    </View>
  );
}

/** StatusWords' icon and the gap after it. */
const HANG = 22;

const styles = StyleSheet.create({
  status: { marginTop: space.x1 },
  // With no room beside the words, the action goes under them, not under their icon.
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.x1, paddingLeft: HANG },
  words: { marginLeft: -HANG, flexShrink: 1, alignSelf: "center" },
  choose: { flexShrink: 0, minWidth: layout.minTouchTarget, justifyContent: "center" },
});
