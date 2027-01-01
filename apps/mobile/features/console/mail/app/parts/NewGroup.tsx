/** New group, in the list's place: its name, who is in it, and the one key that opens its chat. */

import { useRef, useState } from "react";
import { StyleSheet, View, type TextInput } from "react-native";
import { Button } from "../../../../design/components/Button";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { GROUP_LEAST, GROUP_MOST, GROUP_NAME_MOST, nameFrom, TEAM_READS, type NewGroup as Picked } from "../data/groups";
import type { MailApi } from "../data/types";
import { BackKey, Bar } from "./Bits";
import { useMailLook } from "./look";
import { usePhoneShell } from "../../../phoneShell/PhoneShellContext";
import { PickPeople } from "./PickPeople";

export function NewGroup({ api, me, yours, group, onGroup, onBack, onStart }: {
  api: MailApi;
  me: string;
  yours: ReadonlySet<string>;
  /** What is picked so far, kept by the page so that going back loses nothing. */
  group: Picked;
  onGroup: (group: Picked) => void;
  onBack: () => void;
  /** Answers why it can't start, or null. */
  onStart: (group: Picked) => string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const shell = usePhoneShell() !== null;
  const { name, with: picked } = group;
  const [problem, setProblem] = useState<string | null>(null);
  const nameBox = useRef<TextInput>(null);
  const all = picked.length + 1;
  /** A refusal is about the name, so the keyboard goes to it. */
  const start = () => {
    const refused = onStart({ name: name.trim(), with: picked });
    setProblem(refused);
    if (refused !== null) nameBox.current?.focus();
  };
  const label = [styles.label, { fontSize: look.meta }];
  return (
    <View style={[styles.column, look.compact && styles.columnTouch, shell && styles.columnShell]} testID="agent-mail-new-group">
      <Bar>
        <BackKey to="New message" onPress={onBack} testID="agent-mail-group-back" />
        <Text role="heading" aria-level={2} style={[styles.title, { fontSize: look.row }]}>New group</Text>
      </Bar>
      <Text style={label}>Name</Text>
      <TextField
        label="Name"
        labelHidden
        size="md"
        ref={nameBox}
        autoFocus
        value={name}
        onChangeText={(next) => (setProblem(null), onGroup({ ...group, name: next }))}
        onKeyPress={(event) => event.nativeEvent.key === "Escape" && onBack()}
        maxLength={GROUP_NAME_MOST}
        placeholder={picked.length === 0 ? "Named after who is in it" : nameFrom(picked)}
        containerStyle={styles.name}
        {...(problem === null ? {} : { error: problem })}
        testID="agent-mail-group-name"
      />
      <Text style={label}>Who is in it</Text>
      <PickPeople api={api} me={me} yours={yours} inIt={[]} picked={picked} onPicked={(next) => onGroup({ ...group, with: next })} most={GROUP_MOST - 1} onEscape={onBack} />
      <View style={styles.foot}>
        <Text style={[styles.muted, { fontSize: look.meta }]}>{TEAM_READS}</Text>
        <Button kind="primary" size={look.compact ? "lg" : "md"} label={all < GROUP_LEAST ? "Start group" : `Start group of ${all}`} disabled={all < GROUP_LEAST} onPress={start} style={styles.wide} testID="agent-mail-group-start" />
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { flex: 1, minHeight: 0, backgroundColor: colors.chromeSurface },
    columnTouch: { backgroundColor: colors.noteSheet },
    // In the phone's tabs every page that is not a note is on the ground.
    columnShell: { backgroundColor: colors.ground },
    title: { color: colors.text, fontWeight: "600", paddingLeft: space.x1 },
    label: { color: colors.muted, fontWeight: "600", lineHeight: 18, marginHorizontal: space.x4, marginBottom: 6 },
    name: { flexShrink: 0, marginHorizontal: space.x3, marginBottom: space.x3 },
    muted: { color: colors.muted, textAlign: "center" },
    wide: { alignSelf: "stretch" },
    foot: { flexShrink: 0, gap: space.x2, padding: space.x3 },
  });
