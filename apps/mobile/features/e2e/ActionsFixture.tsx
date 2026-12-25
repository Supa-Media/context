import { useState } from "react";
import { ScrollView, View } from "react-native";
import { crossOut } from "../console/files/crossedOut";
import { FolderView } from "../console/files/FolderView";
import type { FileEntry } from "../console/files/types";
import { Button, PressRow } from "../design/components/Button";
import { CheckBox } from "../design/components/CheckBox";
import { StatusWords, type StatusTone } from "../design/components/StatusWords";
import { Switch } from "../design/components/Switch";
import { SwipeChoice } from "../design/components/sketch/SwipeChoice";
import { useColors } from "../design/theme";
import { space } from "../design/tokens";

const FOLDER = "projects/harbor";
const NAMES = ["Slip rail quotes", "Slipway survey", "Call with the yard", "Crane booking"];
const row = (name: string): FileEntry => ({ kind: "file", path: `${FOLDER}/${name}.md`, name: `${name}.md`, visibility: "team", inherited: "team", exception: false, readOnly: false });
const STATUSES: readonly { tone: StatusTone; words: string }[] = [
  { tone: "track", words: "On track" },
  { tone: "blocked", words: "Blocked: no crane" },
  { tone: "done", words: "Done" },
];

/**
 * What moves when somebody does something (UI guide, section 6), on the real components: a press, a switch, picking
 * one and several, a status changing, and a note archived out of its folder. Invented data, no network.
 *
 * `/e2e-fixture?screen=actions`
 */
export function ActionsFixture() {
  const colors = useColors();
  const [on, setOn] = useState(false);
  const [who, setWho] = useState("Everyone");
  const [meetings, setMeetings] = useState(false);
  const [status, setStatus] = useState(0);
  const [names, setNames] = useState<readonly string[]>(NAMES);
  const { tone, words } = STATUSES[status % STATUSES.length]!;
  const archive = () => {
    const [first, ...rest] = names;
    if (first === undefined) return;
    crossOut(row(first).path);
    setNames(rest);
  };
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.pageSurface }} contentContainerStyle={{ padding: space.x6, gap: space.x5, maxWidth: 720 }} testID="actions-fixture">
      <View style={{ flexDirection: "row", gap: space.x3 }}>
        <Button kind="primary" label="Save" onPress={() => {}} testID="act-save" />
        <Button kind="quiet" label="Cancel" onPress={() => {}} testID="act-cancel" />
        <Button kind="quiet" label="Archive the first note" onPress={archive} testID="act-archive" />
      </View>
      <Switch value={on} onValueChange={setOn} label="Tell me about comments" testID="act-switch" />
      <View role="radiogroup" style={{ flexDirection: "row", gap: space.x4 }}>
        {["Everyone", "Only me", "Some people"].map((label) => (
          <SwipeChoice key={label} radio label={label} on={who === label} onPress={() => setWho(label)} testID={`act-${label.split(" ")[0]!.toLowerCase()}`} />
        ))}
      </View>
      <PressRow role="checkbox" accessibilityLabel="Meetings" ariaChecked={meetings} onPress={() => setMeetings(!meetings)} style={{ alignSelf: "flex-start", padding: space.x1 }} testID="act-check">
        <CheckBox on={meetings} />
      </PressRow>
      <PressRow accessibilityLabel="Change status" onPress={() => setStatus(status + 1)} style={{ alignSelf: "flex-start" }} testID="act-status">
        <StatusWords tone={tone}>{words}</StatusWords>
      </PressRow>
      <FolderView
        entry={{ ...row("harbor"), kind: "folder", path: FOLDER, name: "harbor" }}
        listing={{ path: FOLDER, folderDefault: "team", entries: names.map(row), truncated: false, manifestUsable: true }}
        canSetVisibility={false}
        contextLabel="@nora"
        onSelect={() => {}}
      />
    </ScrollView>
  );
}
