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
}

export function WaitingSign({ change, title, say, onChoose }: Props) {
  const colors = useColors();
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const fontSize = phone ? layout.phoneRowMeta : pointerType.meta;
  const type = { fontSize, lineHeight: leading(fontSize, 1.4) };
  const kind = markOf([change], change.noteId, change.key)?.kind;
  if (kind !== "choose") {
    return (
      <StatusWords style={styles.status} tone={kind === "waiting" ? "waiting" : "blocked"} textStyle={type}>
        {kind === "waiting" ? "Waiting to sync" : "Not saved"}
      </StatusWords>
    );
  }
  const question = questionOf(change, title, say);
  return (
    <View style={styles.row}>
      <StatusWords tone="blocked" textStyle={type} style={styles.pick}>{question.row}</StatusWords>
      <Text aria-hidden style={type}>·</Text>
      <PressRow accessibilityLabel={`Choose: ${title}`} onPress={onChoose} style={styles.choose}>
        <Text style={[type, { color: colors.accent }]}>Choose</Text>
      </PressRow>
    </View>
  );
}

const styles = StyleSheet.create({
  status: { marginTop: space.x1 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x1 },
  pick: { alignSelf: "center", flexShrink: 1 },
  choose: { minHeight: layout.minTouchTarget, minWidth: layout.minTouchTarget, justifyContent: "center" },
});
