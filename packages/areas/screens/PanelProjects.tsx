/** The projects that serve an area: those in progress, the rest behind a press, and a search that attaches another. */
import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { OwnerFace } from "@context/sdk/folder/parts";
import { Button, Icon, ListGroup, ListRow, MoreMenu, Popover, RowFact, StatusWords, Text, TextField, type Anchor } from "@context/sdk/screens";
import type { AreaPanelProps, PanelProject, PanelProjects as Projects } from "./contract";

const SHOWN = 8;

export function PanelProjects({ projects, compact, faceOf }: { projects: Projects; compact: boolean; faceOf: AreaPanelProps["faceOf"] }) {
  const [all, setAll] = useState(false);
  const { now, rest, restWords, attach } = projects;
  const shown = all ? [...now, ...rest] : now;
  return (
    <View style={styles.list} testID="area-panel-projects">
      {now.length + rest.length === 0 ? <RowFact>No projects yet</RowFact> : null}
      {shown.length === 0 ? null : (
        <ListGroup>
          {shown.map((project) => (
            <ListRow
              key={project.folder}
              title={project.name}
              role="link"
              sub={<Standing project={project} />}
              {...(project.owner === null ? {} : { side: <OwnerFace face={faceOf(project.owner)} size={20} /> })}
              {...(attach === null ? {} : {
                button: (
                  <MoreMenu
                    items={[{ id: "off", label: "Take off this area", testID: `area-panel-detach-${project.folder}` }]}
                    onSelect={() => attach(project.folder, false)}
                    label={`Options for ${project.name}`}
                    touch={compact}
                    testID={`area-panel-project-more-${project.folder}`}
                  />
                ),
              })}
              onPress={() => projects.open(project.folder)}
              testID={`area-panel-project-${project.folder}`}
            />
          ))}
        </ListGroup>
      )}
      <View style={styles.under}>
        {attach === null ? null : <Attach compact={compact} choices={projects.choices} onPick={(folder) => attach(folder, true)} />}
        {rest.length === 0 ? null : <Button label={all ? "Show only in progress" : `Show ${restWords}`} kind="quiet" size={compact ? "lg" : "sm"} onPress={() => setAll(!all)} testID="area-panel-projects-rest" />}
      </View>
    </View>
  );
}

function Standing({ project: { status, where } }: { project: PanelProject }) {
  return (
    <View style={styles.standing}>
      <StatusWords tone={status.tone}>{status.words}</StatusWords>
      {where === "" ? null : <RowFact>{where}</RowFact>}
    </View>
  );
}

function Attach({ choices, compact, onPick }: { compact: boolean; choices: readonly PanelProject[]; onPick: (folder: string) => void }) {
  const [from, setFrom] = useState<Anchor | null>(null);
  const [words, setWords] = useState("");
  const button = useRef<View>(null);
  const close = () => {
    setFrom(null);
    setWords("");
  };
  const said = words.trim().toLowerCase();
  const found = choices.filter(({ name, folder }) => `${name}\n${folder}`.toLowerCase().includes(said));
  const missed = choices.length === 0 ? "Every project is here already" : found.length === 0 ? "No project by that name" : found.length > SHOWN ? `${found.length - SHOWN} more. Type to find one.` : null;
  return (
    <>
      <View ref={button} collapsable={false}>
        <Button
          label="Attach a project"
          kind="quiet"
          size={compact ? "lg" : "sm"}
          icon={({ size, color }) => <Icon name="plus" size={size} color={color} />}
          hasPopup="dialog"
          expanded={from !== null}
          onPress={() => button.current?.measureInWindow((x, y, width, height) => setFrom({ x, y, width, height }))}
          testID="area-panel-attach"
        />
      </View>
      {from === null ? null : (
        <Popover
          name="Attach a project"
          anchor={from}
          width={300}
          onDismiss={close}
          head={<TextField label="Find a project" labelHidden size="md" value={words} onChangeText={setWords} placeholder="Find a project" autoFocus testID="area-panel-attach-filter" />}
          testID="area-panel-attach-list"
        >
          <View style={styles.choices}>
            <ListGroup>
              {found.slice(0, SHOWN).map((project) => (
                <ListRow
                  key={project.folder}
                  title={project.name}
                  oneLine
                  side={project.where === "" ? "No area" : project.where}
                  label={`Attach ${project.name}`}
                  onPress={() => {
                    close();
                    onPick(project.folder);
                  }}
                  testID={`area-panel-attach-${project.folder}`}
                />
              ))}
            </ListGroup>
            {missed === null ? null : <Text variant="rowSub">{missed}</Text>}
          </View>
        </Popover>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: 4 },
  under: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 12, paddingTop: 4 },
  standing: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: 8 },
  choices: { gap: 4, paddingHorizontal: 12 },
});
