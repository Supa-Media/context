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
  const value = change.value === null ? null : say(change.key, change.value);
  const prefix = refused
    ? value === null ? "Not saved" : "Not saved: "
    : value === null ? questionOf(change, title, say).row : "You picked ";
  const label = refused ? "Dismiss" : "Choose";
  const pad = Math.ceil((layout.minTouchTarget - type.lineHeight) / 2);
  return (
    <View style={[styles.status, styles.row, !listRow && styles.card]}>
      <StatusWords tone="blocked" textStyle={type} style={styles.pick}>
        {prefix}
      </StatusWords>
      {/* Keep the picked word and its action together when a card runs short.
          On a list the line stays put, and only the value can shorten. */}
      <View style={styles.ending}>
        {value !== null ? (
          <Text variant="meta" numberOfLines={1} style={[type, styles.value, { color: colors.text }]}>
            {value}
          </Text>
        ) : null}
        <Text aria-hidden style={[type, value === null && styles.afterClear]}>·</Text>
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
    </View>
  );
}

const styles = StyleSheet.create({
  status: { marginTop: space.x1 },
  row: { flexDirection: "row", alignItems: "center" },
  card: { flexWrap: "wrap" },
  ending: { flexDirection: "row", alignItems: "center", gap: space.x1, minWidth: 0, maxWidth: "100%", flexShrink: 1 },
  afterClear: { marginLeft: space.x1 },
  pick: { alignSelf: "center", flexShrink: 0 },
  value: { minWidth: 0, flexShrink: 1, fontWeight: "400" },
  choose: { flexShrink: 0, minWidth: layout.minTouchTarget, justifyContent: "center" },
});
