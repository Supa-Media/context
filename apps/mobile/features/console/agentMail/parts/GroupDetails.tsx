/** A group chat's panel: its name, who is in it, and, for whoever is in it, changing either. */

import { useState } from "react";
import { ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { useFieldFont } from "../../../design/fieldFont";
import { areasType, pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { GROUP_MOST, GROUP_NAME_MOST, TEAM_READS } from "../data/groups";
import { shownName } from "../data/names";
import type { GroupChange, MailApi, MailParty } from "../data/types";
import { Bar, Key } from "./Bits";
import { ChatFace } from "./Faces";
import { useMailLook } from "./look";
import { PartyWords } from "./PartyRow";
import { PickPeople } from "./PickPeople";

interface Props {
  title: string;
  /** Everyone in it but the reader. */
  parties: readonly MailParty[];
  /** The reader as a side, and whether they are in it. */
  self: MailParty;
  inIt: boolean;
  api: MailApi;
  yours: ReadonlySet<string>;
  /** Nothing about it can change just now. */
  fixed?: boolean;
  /** The fewest it can have, the reader counted. */
  least?: number;
  /** Answers why it did not change, or null. `added` are those `add` names. */
  onChange: (change: GroupChange, added: readonly MailParty[]) => Promise<string | null>;
  onClose: () => void;
}

export function GroupDetails(props: Props) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const { title, parties, self, inIt, fixed = false, least = 2, onChange, onClose } = props;
  const [doing, setDoing] = useState<"add" | "rename" | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const change = async (what: GroupChange, added: readonly MailParty[] = []) => {
    setBusy(true);
    const why = await onChange(what, added);
    setBusy(false);
    setProblem(why);
    if (why === null) setDoing(null);
  };
  const said = problem === null ? null : <Text variant="error" role="alert" style={[styles.problem, { fontSize: look.sub }]}>{problem}</Text>;
  const to = (next: typeof doing) => (setProblem(null), setDoing(next));
  if (doing === "add") return <AddSomeone {...props} busy={busy} said={said} onAdd={(added) => void change({ add: added.map((each) => each.id) }, added)} onBack={() => to(null)} />;

  const count = parties.length + (inIt ? 1 : 0);
  const may = inIt && !fixed;
  const row = [styles.row, look.compact && styles.rowTouch];
  return (
    <View style={styles.panel} role="complementary" accessibilityLabel="Who is in it" testID="agent-mail-group">
      <Bar>
        {look.compact ? <Key icon="chevronLeft" label="Back to the chat" onPress={onClose} testID="agent-mail-details-close" /> : null}
        <View style={styles.grow} />
        {look.compact ? null : <Key icon="close" label="Close details" onPress={onClose} testID="agent-mail-details-close" />}
      </Bar>
      <ScrollView style={styles.grow} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.who}>
          <ChatFace parties={parties} size={72} ground={look.compact ? colors.noteSheet : colors.chromeSurface} />
          {doing === "rename" ? (
            <Rename title={title} busy={busy} onRename={(name) => void change({ name })} onCancel={() => to(null)} />
          ) : (
            <>
              <Text role="heading" aria-level={2} style={styles.name}>{title}</Text>
              {may ? <TextLink label="Rename" onPress={() => to("rename")} style={{ fontSize: look.sub }} testID="agent-mail-group-rename" /> : null}
            </>
          )}
          {said}
        </View>
        <Text role="heading" aria-level={3} style={[styles.head, { fontSize: look.meta }]}>{`${count} in it`}</Text>
        {inIt ? <View style={row}><PartyWords party={self} name="You" /></View> : null}
        {parties.map((party) => (
          <View key={party.id} style={row} testID={`agent-mail-member-${party.id}`}>
            <PartyWords party={party} end={may && count > least ? <TextLink label="Remove" accessibilityLabel={`Remove ${shownName(party)}`} disabled={busy} onPress={() => void change({ remove: [party.id] })} style={{ fontSize: look.sub }} testID={`agent-mail-remove-${party.id}`} /> : null} />
          </View>
        ))}
        {may && count < GROUP_MOST ? (
          <PressRow accessibilityLabel="Add someone" onPress={() => to("add")} style={row} hoverStyle={styles.hover} testID="agent-mail-group-add">
            <View style={[styles.plus, { width: look.face }]}><Icon name="plus" size={16} color={colors.accentText} /></View>
            <Text style={[styles.add, { fontSize: look.row }]}>Add someone</Text>
          </PressRow>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Rename({ title, busy, onRename, onCancel }: { title: string; busy: boolean; onRename: (name: string) => void; onCancel: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const fieldFont = useFieldFont(areasType.value);
  const [name, setName] = useState(title);
  const ready = name.trim() !== "" && !busy;
  const save = () => (name.trim() === title ? onCancel() : ready ? onRename(name.trim()) : undefined);
  const size = look.compact ? "lg" : "md";
  return (
    <View style={styles.rename}>
      <TextInput
        value={name}
        onChangeText={setName}
        onSubmitEditing={save}
        onKeyPress={(event) => event.nativeEvent.key === "Escape" && onCancel()}
        autoFocus
        selectTextOnFocus
        maxLength={GROUP_NAME_MOST}
        accessibilityLabel="Name"
        style={[styles.field, look.compact && styles.fieldTouch, fieldFont]}
        testID="agent-mail-group-name"
      />
      <View style={styles.keys}>
        <Button kind="quiet" size={size} label="Cancel" onPress={onCancel} />
        <Button kind="primary" size={size} label="Save" disabled={!ready} onPress={save} testID="agent-mail-group-save" />
      </View>
    </View>
  );
}

function AddSomeone({ parties, self, api, yours, busy, said, onAdd, onBack }: Props & { busy: boolean; said: React.ReactNode; onAdd: (added: MailParty[]) => void; onBack: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [picked, setPicked] = useState<MailParty[]>([]);
  return (
    <View style={styles.panel} role="complementary" accessibilityLabel="Add someone" testID="agent-mail-add-someone">
      <Bar>
        <Key icon="chevronLeft" label="Back to who is in it" onPress={onBack} testID="agent-mail-add-back" />
        <Text role="heading" aria-level={2} style={[styles.title, { fontSize: look.row }]}>Add someone</Text>
      </Bar>
      <PickPeople api={api} me={self.name} yours={yours} inIt={parties} picked={picked} onPicked={setPicked} most={GROUP_MOST - parties.length - 1} onEscape={onBack} focus />
      <View style={styles.foot}>
        {said ?? <Text style={[styles.muted, { fontSize: look.meta }]}>{TEAM_READS}</Text>}
        <Button kind="primary" size={look.compact ? "lg" : "md"} label={picked.length < 2 ? "Add" : `Add ${picked.length}`} disabled={busy || picked.length === 0} onPress={() => onAdd(picked)} style={styles.wide} testID="agent-mail-add" />
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { flex: 1, minHeight: 0 },
    grow: { flex: 1 },
    body: { paddingBottom: space.x4 },
    title: { color: colors.text, fontWeight: "600", paddingLeft: space.x1 },
    who: { alignItems: "center", gap: space.x1, paddingTop: space.x2, paddingHorizontal: space.x4, paddingBottom: space.x5 },
    name: { marginTop: space.x3, fontSize: pointerType.h3, lineHeight: 28, fontWeight: "600", color: colors.text, textAlign: "center" },
    problem: { textAlign: "center" },
    head: { color: colors.muted, fontWeight: "600", lineHeight: 18, paddingHorizontal: space.x5, paddingBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 36, paddingHorizontal: space.x5 },
    rowTouch: { minHeight: 48, gap: space.x3 },
    hover: { backgroundColor: colors.rowSelected },
    plus: { alignItems: "center" },
    add: { color: colors.accentText },
    rename: { alignSelf: "stretch", gap: space.x3, marginTop: space.x3 },
    field: { height: 36, paddingHorizontal: space.x3, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.card, backgroundColor: colors.surface, fontSize: areasType.value, color: colors.text, outlineStyle: "none" } as never,
    fieldTouch: { height: 44 },
    keys: { flexDirection: "row", justifyContent: "center", gap: space.x2 },
    muted: { color: colors.muted, textAlign: "center" },
    wide: { alignSelf: "stretch" },
    foot: { flexShrink: 0, gap: space.x2, padding: space.x3 },
  });
