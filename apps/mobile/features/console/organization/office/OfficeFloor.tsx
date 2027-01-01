import { StyleSheet, View } from "react-native";
import { PressRow } from "../../../design/components/PressRow";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import { memberWords, meterWords, tagWords, type CastMember } from "./officeCast";
import type { OfficeFloorProps } from "./officeFloorProps";

/**
 * The office on a phone or tablet app: the floor is a browser canvas (`OfficeFloor.web.tsx`), so the native app
 * lists who is in the office instead, each with its state and load, pressable as the figures are.
 */
export function OfficeFloor({ members, selected, onPick, testID = "office-floor" }: OfficeFloorProps) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.list} testID={testID}>
      {members.map((m) => (
        <PressRow key={m.id} onPress={() => onPick(m.id)} accessibilityLabel={memberWords(m)} style={styles.row} testID={`${testID}-${m.id}`}>
          <View style={styles.words}>
            <Text variant={selected === m.id ? "rowTitle" : "body"} numberOfLines={1}>
              {m.name}
            </Text>
            <Text variant="meta" numberOfLines={1}>
              {m.seats.map((s) => s.title ?? s.id).join(", ")}
            </Text>
          </View>
          <State member={m} />
          <Text variant="meta">{meterWords(m)}</Text>
        </PressRow>
      ))}
    </View>
  );
}

function State({ member }: { member: CastMember }) {
  if (member.status === "offline") return <StatusWords tone="blocked">Offline</StatusWords>;
  if (member.status === "paused") return <StatusWords tone="waiting">Paused</StatusWords>;
  if (member.status === "vacant" || member.status === "never") return <Text variant="meta">{tagWords(member).split(", ").pop()}</Text>;
  return <StatusWords tone="ok">{member.status === "idle" ? "Idle" : "In"}</StatusWords>;
}

/** No avatar canvas on native: the card shows the name alone. */
export function OfficeAvatar(_props: { member: CastMember; size?: number }) {
  return null;
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    list: { gap: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingVertical: space.x2 },
    words: { flex: 1, minWidth: 0 },
  });
