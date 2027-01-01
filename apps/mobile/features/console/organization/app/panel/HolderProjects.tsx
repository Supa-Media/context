import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { StatusWords } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { space } from "../../../../design/tokens";
import { AppChecks } from "../../../files/folderPage/appHost/AppChecks";
import { projectsFolderNow } from "../../../files/jobIcons/jobFoldersNow";
import { priorityWord } from "../../../files/folderPage/taskProps";
import type { OrgHolder } from "../model";
import { useOrg } from "../orgUi";
import { Group, PanelRow } from "./panelParts";

/** The overview is workspace-wide. A seat uses its bot's mail name or its person's handle. */
export function OrgController({ holder }: { holder?: OrgHolder }) {
  const { projectSource, workspace, projects } = useOrg();
  if (projectSource === undefined) return null;
  // A person without a handle can be shown by a display name shared with somebody else.
  if (holder?.kind === "human" && !/^@[^@\s]+$/.test(holder.name)) return null;
  const who = holder?.kind === "human" ? holder.name : holder?.id;
  if (holder !== undefined && !who?.trim()) return null;
  const inherited = new Set(holder && projects.kind === "ready" ? projects.of.get(holder.id)?.map(item => item.path) : []);
  return <AppChecks inherited={inherited} key={JSON.stringify([workspace.id, who])} source={projectSource} folder={projectsFolderNow()} {...(who === undefined ? {} : { holder: who })} />;
}

/** Every open project whoever holds the position has, most urgent first, each opening its own note. One list for all the positions they hold. */
export function HolderProjects({ holder }: { holder: OrgHolder }) {
  const { projects, openNote, readProjects, compact } = useOrg();
  const styles = useThemedStyles(makeStyles);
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
      {mine.length > 0 ? null : <Text variant="paneSub" style={styles.quiet}>{projects.kind === "failed" ? "Projects couldn’t be read." : projects.kind === "loading" ? "Reading them now." : "No open projects."}</Text>}
      {projects.kind === "failed" && readProjects !== undefined ? <View style={styles.again}><Button kind="quiet" size={compact ? "lg" : "md"} label="Try again" onPress={readProjects} testID="org-projects-retry" /></View> : null}
      <OrgController holder={holder} />
    </Group>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    quiet: { color: colors.muted },
    again: { flexDirection: "row", marginTop: space.x2 },
    // A long reason gives way to the name.
    state: { alignSelf: "center", maxWidth: "50%", flexShrink: 0 },
  });
