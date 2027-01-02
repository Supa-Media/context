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
  listRow?: boolean;
  change: PropertyChange;
  title: string;
  say: Say;
  onChoose(): void;
  onDismiss?(): void;
}

export function WaitingSign({ listRow, change, title, say, onChoose, onDismiss }: Props) {
  const colors = useColors();
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const fontSize = phone ? layout.phoneRowMeta : pointerType.meta;
  const type = { fontSize, lineHeight: leading(fontSize, 1.4) };
  const kind = markOf([change], change.noteId, change.key)?.kind;
  if (kind === "waiting") {
    return <StatusWords numberOfLines={1} style={styles.status} tone="waiting" textStyle={type}>Waiting to sync</StatusWords>;
  }
  const refused = kind === "refused";
  // Leave the action and the sentence around the value intact on a narrow line.
  const separateValue = (listRow || refused) && change.value !== null;
  const prefix = refused
    ? separateValue ? "Not saved: " : "Not saved"
    : separateValue ? "You picked " : questionOf(change, title, say).row;
  const label = refused ? "Dismiss" : "Choose";
  const pad = Math.ceil((layout.minTouchTarget - type.lineHeight) / 2);
  return (
    <View style={[styles.status, styles.row]}>
      <StatusWords tone="blocked" numberOfLines={listRow ? 1 : 2} textStyle={type} style={listRow || refused ? styles.pick : styles.cardPick}>
        {prefix}
      </StatusWords>
      {separateValue ? (
        <Text variant="meta" numberOfLines={1} style={[type, styles.value, { color: colors.text }]}>
          {say(change.key, change.value)}
        </Text>
      ) : null}
      <Text aria-hidden style={type}>·</Text>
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

const styles = StyleSheet.create({
  status: { marginTop: space.x1 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x1 },
  cardPick: { alignSelf: "center", flexShrink: 1 },
  pick: { alignSelf: "center", flexShrink: 0 },
  value: { minWidth: 0, flexShrink: 1, fontWeight: "400" },
  choose: { flexShrink: 0, minWidth: layout.minTouchTarget, justifyContent: "center" },
});
