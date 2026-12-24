/**
 * "Files" on the Setup tab of a bot on Tex's system (SUPA-367): the notes beside its card that say how it works and what
 * it remembers. A row opens its note. Only notes that are there are listed, and with none the group is not drawn.
 */

import { View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { ListNote } from "../../listBlock/model";
import { SetupRow } from "./SetupRow";

const FILES: readonly (readonly [string, string])[] = [["Agent file", "agent.md"], ["Memory", "memory.md"]];

export function BotFilesRows({ card, notes, open }: { card: string; notes: readonly ListNote[]; open: (path: string) => void }) {
  const styles = useThemedStyles(makeStyles);
  const folder = card.slice(0, card.lastIndexOf("/") + 1);
  const found = FILES.flatMap(([label, leaf]) => {
    const note = notes.find((each) => each.path.startsWith(folder) && each.path.slice(folder.length).toLowerCase() === leaf);
    return note === undefined ? [] : [{ label, path: note.path, name: note.path.slice(folder.length) }];
  });
  if (found.length === 0) return null;
  return (
    <View testID="bot-files">
      <Text variant="treeMeta" style={styles.group}>Files</Text>
      {found.map((each) => (
        <SetupRow key={each.path} label={each.label} value={each.name} onPress={() => open(each.path)} testID={`bot-file-${each.name.toLowerCase()}`} />
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) => ({ group: { color: colors.text2, fontWeight: "600" as const, paddingTop: space.x3, paddingBottom: space.x1 } });
