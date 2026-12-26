import { StyleSheet, View } from "react-native";
import { StatusWords } from "../../../design/components/StatusWords";
import { Text } from "../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { priorityWord } from "../../files/folderPage/taskProps";
import type { OrgHolder } from "../model";
import { useOrg } from "../orgUi";
import { Group, PanelRow } from "./panelParts";

/** Every open project whoever holds the position has, most urgent first, each opening its own note. One list for all the positions they hold. */
export function HolderProjects({ holder }: { holder: OrgHolder }) {
  const { projects, openNote } = useOrg();
  const styles = useThemedStyles(makeStyles);
  if (projects.kind === "loading") return null;
  const mine = projects.kind === "ready" ? (projects.of.get(holder.id) ?? []) : [];
  return (
    <Group title={`${holder.name}’s projects`} testID="org-panel-projects">
      {mine.map(({ path, name, priority, state }) => (
        <PanelRow
          key={path}
          name={name}
          sub={priority === null ? "" : priorityWord(priority)}
          right={<View style={styles.state}><StatusWords tone={state.tone} numberOfLines={1}>{state.words}</StatusWords></View>}
          says={state.words}
          {...(openNote === undefined ? {} : { onPress: () => openNote(path) })}
          testID={`org-panel-row-${path}`}
        />
      ))}
      {mine.length > 0 ? null : <Text variant="paneSub" style={styles.quiet}>{projects.kind === "failed" ? "Projects couldn’t be read." : "No open projects."}</Text>}
    </Group>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    quiet: { color: colors.muted },
    // A long reason gives way to the name.
    state: { alignSelf: "center", maxWidth: "50%", flexShrink: 0 },
  });
