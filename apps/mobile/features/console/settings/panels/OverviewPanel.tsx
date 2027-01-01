import { ROW_FACE } from "../../../design/components/ListRow";
import { useState } from "react";
import { useCopy } from "../../../design/useCopy";
import { atName } from "../../format";
import { WorkspaceNameField } from "./WorkspaceNameField";
import { selectedContext, type ConsoleData } from "../../types";
import type { SettingsSectionKey } from "../sections";
import { useCustomEmoji } from "../../emoji/context";
import { useMeetingsOffWords, useMeetingsOn } from "../../plugins/meetingsOn";
import { INBOX_FOLDER } from "../../../meetings/destination";
import { useWorkspaceIcons } from "../../useWorkspaceIcons";
import { lazyView } from "../../../app/lazyView";
import { RowButton, RowDetail, SettingsGroup, SettingsRow } from "../rows/SettingsRow";
import { WorkspaceMark } from "../../WorkspaceMark";

const WorkspaceIconPicker: typeof import("./WorkspaceIconPicker").WorkspaceIconPicker =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("../../../workspace/WorkspacePictures").then((m) => m.WorkspaceIconPicker))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./WorkspaceIconPicker").WorkspaceIconPicker;

/**
 * Settings › General: this workspace's picture, name and address, and the
 * pages about what is in it.
 *
 * What an owner can change and what everybody else sees are the same rows: a
 * member sees the value and no button, absent rather than disabled.
 */
export function OverviewPanel({
  data,
  onSelect,
}: {
  data: ConsoleData;
  /**
   * Open another section. Absent on the landing page's console and on the
   * `/settings` fallback, which render every block at once. Its presence is
   * also how this knows a backend is mounted, so the controls that write to
   * one are drawn only where they can.
   */
  onSelect?: (key: SettingsSectionKey) => void;
}) {
  const current = selectedContext(data);
  const [pickingIcon, setPickingIcon] = useState(false);
  // The shared cache, so a photo the rail already fetched is drawn here without
  // a second request.
  const iconFor = useWorkspaceIcons();
  const icon = current === null ? undefined : iconFor(current);
  /*
    Owner-only, and absent rather than disabled. The icon and the name show in
    every member's rail, so they belong with the workspace rather than with the
    notes an editor may write — the server refuses anybody else either way.
  */
  const canChooseIcon = current !== null && current.role === "owner" && onSelect !== undefined;
  // The name field writes through `useMutation`, which the demo console has no
  // client for; there it is drawn read-only, like a member's.
  const canRename = canChooseIcon && !data.demo;

  const name = current?.displayName?.trim() || atName(current?.slug ?? "—");
  const address = atName(current?.slug ?? "—");
  const copy = useCopy(address);
  const meetingsOn = useMeetingsOn(data);
  const meetingsOffWords = useMeetingsOffWords(data);
  const emoji = useCustomEmoji()?.names?.length ?? null;

  return (
    <>
      <SettingsGroup title="Workspace" testID="overview-identity">
        {/*
          A chosen picture, falling back to the first letter, reversed from
          letters-only deliberately, by the owner: `@seyi` and `@supa` drew the
          same S in the switcher whose job is telling them apart.
        */}
        <SettingsRow
          title="Picture"
          picture={<WorkspaceMark label={address} icon={icon} size={ROW_FACE} />}
          value={icon === undefined ? null : icon.kind === "photo" ? "A photo" : "An emoji"}
          control={
            canChooseIcon ? (
              <RowButton
                label={pickingIcon ? "Close" : "Change"}
                expanded={pickingIcon}
                accessibilityLabel={pickingIcon ? "Close the picture picker" : "Change this workspace's picture"}
                onPress={() => setPickingIcon((open) => !open)}
                testID="overview-icon-trigger"
              />
            ) : null
          }
        />
        {canChooseIcon && pickingIcon ? (
          <RowDetail>
            <WorkspaceIconPicker workspaceId={current.id} icon={icon} onClose={() => setPickingIcon(false)} />
          </RowDetail>
        ) : null}
        {canRename ? (
          <WorkspaceNameField key={name} workspaceId={current.id} name={name} />
        ) : (
          <SettingsRow icon="home" title="Name" value={name} valueTestID="overview-name-value" />
        )}
        <SettingsRow
          icon="link"
          title="Address"
          value={address}
          control={<RowButton label={copy.label} accessibilityLabel="Copy this workspace's address" onPress={copy.copy} testID="overview-address-copy" />}
        />
      </SettingsGroup>

      {onSelect === undefined ? null : (
        <SettingsGroup title="In this workspace">
          {(
            [
              { key: "folders", icon: "folder", title: "Built-in folders", value: "Inbox, Projects, Archive…", label: "Change" },
              { key: "meetings", icon: "mic", title: "Meetings", value: meetingsOn ? INBOX_FOLDER : meetingsOffWords, label: "View" },
              { key: "emoji", icon: "smile", title: "Custom emoji", value: emoji === null ? null : emoji === 0 ? "None yet" : String(emoji), label: "Manage" },
            ] as const
          ).map((row) => (
            <SettingsRow
              key={row.key}
              icon={row.icon}
              title={row.title}
              value={row.value}
              onPress={() => onSelect(row.key)}
              control={<RowButton label={row.label} accessibilityLabel={`${row.label} ${row.title}`} onPress={() => onSelect(row.key)} testID={`overview-${row.key}-manage`} />}
            />
          ))}
        </SettingsGroup>
      )}
    </>
  );
}

