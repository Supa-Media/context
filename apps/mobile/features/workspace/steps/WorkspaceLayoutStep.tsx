import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { RowButton, RowButtons, RowDetail, RowNote, RowPick, SettingsRow } from "../../console/settings/rows/SettingsRow";
import type { SettingsIconName } from "../../console/settings/rows/settingsDrawings";
import { DeleteButton } from "../../design/components/DeleteButton";
import { FormError, TextField } from "../../design/components/Input";
import { space } from "../../design/tokens";
import { FlowButton, FlowFoot, FlowGroup } from "../../flow/Flow";
import { addFolderRow, canAddFolderRow, paraFolderLines, removeFolderRow, setFolderRow } from "../../onboarding/structure";
import { WORKSPACE_PRIVACY_NOTE } from "../create";
import { WORKSPACE_PRESETS, type WorkspacePresetKey } from "../presets";
import type { CreateWorkspaceController } from "../useCreateWorkspace";

/** Each kind's drawing. */
const KIND_ICON: Record<WorkspacePresetKey, SettingsIconName> = {
  business: "people",
  product: "grid",
  project: "clock",
  para: "archive",
  custom: "plus",
};

/**
 * Step 3 — what kind of workspace this is, and the folders that follow.
 *
 * PARA sorts one person's work by how permanent it is, which is the right
 * question for a person and the wrong one for a company — see `../presets`. So
 * the step asks what the workspace is for, starts on a business, and says what
 * folders that lays down. Change opens them to rename, add to or remove; the
 * standard kind has no Change, because the control plane owns that list.
 *
 * The editor is the one onboarding uses, with the same validator: a folder
 * name here becomes a path in somebody's own storage, and there is exactly one
 * set of rules about what may be one.
 */
export function WorkspaceLayoutStep({ controller }: { controller: CreateWorkspaceController }) {
  const { preset, applying, structureFailure, folders } = controller;
  const [changing, setChanging] = useState(false);
  const own = preset === "custom";
  const editing = own || (changing && preset !== "para");
  const names = (preset === "para" ? paraFolderLines().map((line) => line.folder) : folders.map((row) => row.name.trim())).filter((name) => name !== "");

  return (
    <>
      <FlowGroup testID="workspace-preset">
        {WORKSPACE_PRESETS.map((kind) => (
          <SettingsRow
            key={kind.key}
            icon={KIND_ICON[kind.key]}
            title={kind.label}
            value={kind.summary}
            chosen={kind.key === preset}
            control={
              <RowPick
                chosen={kind.key === preset}
                name={kind.label}
                disabled={applying}
                onPress={() => controller.setPreset(kind.key)}
                testID={`workspace-preset-${kind.key}`}
              />
            }
          />
        ))}
      </FlowGroup>

      <FlowGroup title="It starts with">
        <SettingsRow
          icon="folder"
          title={names.length === 0 ? "No folders yet" : `${names.length} ${names.length === 1 ? "folder" : "folders"}`}
          value={names.length === 0 ? "Name at least one" : folderNames(names)}
          testID="workspace-folders"
          control={
            own || preset === "para" ? null : (
              <RowButton
                label={changing ? "Close" : "Change"}
                accessibilityLabel={changing ? "Close the folders" : "Change the folders"}
                expanded={changing}
                disabled={applying}
                onPress={() => setChanging((open) => !open)}
                testID="workspace-folders-change"
              />
            )
          }
        />
        {editing ? <FolderRows controller={controller} /> : null}
      </FlowGroup>

      {structureFailure ? <FormError headline={structureFailure.headline} next={structureFailure.next} /> : null}

      <FlowFoot>
        <FlowButton label="Skip" accessibilityLabel="Skip the folders" disabled={applying} onPress={controller.skipStructure} testID="workspace-layout-skip" />
        <FlowButton
          kind="primary"
          label={applying ? "Creating…" : "Continue"}
          accessibilityLabel="Create these folders and continue"
          disabled={!controller.canApply}
          onPress={() => void controller.applyStructure()}
          testID="workspace-layout-submit"
        />
      </FlowFoot>
    </>
  );
}

/** "Inbox, Projects, Areas, Clients": the names as the tree will show them. */
function folderNames(names: readonly string[]): string {
  return names.map((name) => name.charAt(0).toUpperCase() + name.slice(1)).join(", ");
}

/** The folders, open to change. A kind is a starting value for these rows, never a locked list. */
function FolderRows({ controller }: { controller: CreateWorkspaceController }) {
  const { folders, folderErrors, applying, setFolders } = controller;

  return (
    <RowDetail testID="workspace-folder-editor">
      {folders.map((row, index) => (
        <View key={index} style={styles.folderRow}>
          <TextField
            containerStyle={styles.folderName}
            label={index === 0 ? "Folder" : ""}
            accessibilityLabel={`Folder ${index + 1} name`}
            value={row.name}
            onChangeText={(text) => setFolders(setFolderRow(folders, index, { name: text }))}
            placeholder="handbook"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!applying}
            error={folderErrors[index]}
            testID={`workspace-folder-name-${index}`}
          />
          <TextField
            containerStyle={styles.folderDescription}
            label={index === 0 ? "What goes in it" : ""}
            accessibilityLabel={`Folder ${index + 1} description`}
            value={row.description}
            onChangeText={(text) => setFolders(setFolderRow(folders, index, { description: text }))}
            placeholder="Decisions, policies, onboarding"
            editable={!applying}
            testID={`workspace-folder-description-${index}`}
          />
          <View style={index === 0 ? styles.removeFirst : styles.remove}>
            <DeleteButton
              accessibilityLabel={`Remove folder ${index + 1}`}
              disabled={applying}
              onPress={() => setFolders(removeFolderRow(folders, index))}
              testID={`workspace-folder-remove-${index}`}
            />
          </View>
        </View>
      ))}
      <RowButtons>
        <RowButton
          label="Add folder"
          disabled={applying || !canAddFolderRow(folders)}
          onPress={() => setFolders(addFolderRow(folders))}
          testID="workspace-folder-add"
        />
      </RowButtons>
      <RowNote>{WORKSPACE_PRIVACY_NOTE}</RowNote>
    </RowDetail>
  );
}

const styles = StyleSheet.create({
  folderRow: { flexDirection: "row", gap: space.x2, flexWrap: "wrap" },
  folderName: { flexGrow: 1, flexBasis: 110 },
  folderDescription: { flexGrow: 3, flexBasis: 200 },
  remove: { justifyContent: "center" },
  removeFirst: { justifyContent: "flex-end", paddingBottom: 4 },
});
