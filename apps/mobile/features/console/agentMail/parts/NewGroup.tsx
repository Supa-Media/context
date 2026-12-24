/** New group, in the list's place: its name, who is in it, and the one key that opens its chat. */

import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Text } from "../../../design/components/Text";
import { useFieldFont } from "../../../design/fieldFont";
import { areasType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { GROUP_LEAST, GROUP_MOST, GROUP_NAME_MOST, nameFrom, TEAM_READS, type NewGroup as Picked } from "../data/groups";
import type { MailApi, MailParty } from "../data/types";
import { Bar, Key } from "./Bits";
import { useMailLook } from "./look";
import { PickPeople } from "./PickPeople";

export function NewGroup({ api, me, yours, onBack, onStart }: { api: MailApi; me: string; yours: ReadonlySet<string>; onBack: () => void; onStart: (group: Picked) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const fieldFont = useFieldFont(areasType.value);
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<MailParty[]>([]);
  const all = picked.length + 1;
  const label = [styles.label, { fontSize: look.meta }];
  return (
    <View style={styles.column} testID="agent-mail-new-group">
      <Bar>
        <Key icon="chevronLeft" label="Back to New message" onPress={onBack} testID="agent-mail-group-back" />
        <Text role="heading" aria-level={2} style={[styles.title, { fontSize: look.row }]}>New group</Text>
      </Bar>
      <Text style={label}>Name</Text>
      <TextInput
        value={name}
        onChangeText={setName}
        onKeyPress={(event) => event.nativeEvent.key === "Escape" && onBack()}
        maxLength={GROUP_NAME_MOST}
        accessibilityLabel="Name"
        placeholder={picked.length === 0 ? "Named after who is in it" : nameFrom(picked)}
        placeholderTextColor={colors.muted}
        style={[styles.name, look.compact && styles.nameTouch, fieldFont]}
        testID="agent-mail-group-name"
      />
      <Text style={label}>Who is in it</Text>
      <PickPeople api={api} me={me} yours={yours} inIt={[]} picked={picked} onPicked={setPicked} most={GROUP_MOST - 1} onEscape={onBack} />
      <View style={styles.foot}>
        <Text style={[styles.muted, { fontSize: look.meta }]}>{TEAM_READS}</Text>
        <Button kind="primary" size={look.compact ? "lg" : "md"} label={all < GROUP_LEAST ? "Start group" : `Start group of ${all}`} disabled={all < GROUP_LEAST} onPress={() => onStart({ name: name.trim(), with: picked })} style={styles.wide} testID="agent-mail-group-start" />
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { flex: 1, minHeight: 0, backgroundColor: colors.surface },
    title: { color: colors.text, fontWeight: "600", paddingLeft: space.x1 },
    label: { color: colors.muted, fontWeight: "600", lineHeight: 18, marginHorizontal: space.x3, marginBottom: 6 },
    name: { height: 36, flexShrink: 0, marginHorizontal: space.x3, marginBottom: space.x3, paddingHorizontal: 10, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.control, fontSize: areasType.value, color: colors.text, outlineStyle: "none" } as never,
    nameTouch: { height: 44 },
    muted: { color: colors.muted, textAlign: "center" },
    wide: { alignSelf: "stretch" },
    foot: { flexShrink: 0, gap: space.x2, padding: space.x3 },
  });
