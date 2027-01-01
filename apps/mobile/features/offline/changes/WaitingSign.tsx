import { StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../app/frame";
import { PressRow } from "../../design/components/Button";
import { StatusWords } from "../../design/components/StatusWords";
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
  const label = refused ? "Dismiss" : "Choose";
  const pad = Math.ceil((layout.minTouchTarget - type.lineHeight) / 2);
  return (
    <View style={[styles.status, styles.row]}>
      <StatusWords tone="blocked" numberOfLines={1} textStyle={type} style={styles.pick}>
        {refused ? "Not saved" : questionOf(change, title, say).row}
      </StatusWords>
      <Text aria-hidden style={type}>·</Text>
      <PressRow accessibilityLabel={`${label}: ${title}`} hitSlop={{ top: pad, bottom: pad }}
        onPress={(event) => {
          event.stopPropagation();
          if (refused) onDismiss?.();
          else onChoose();
        }} style={styles.choose}>
        <Text style={[type, { color: colors.accent }]}>{label}</Text>
      </PressRow>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { marginTop: space.x1 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x1 },
  pick: { alignSelf: "center", flexShrink: 1 },
  choose: { minWidth: layout.minTouchTarget, justifyContent: "center" },
});
