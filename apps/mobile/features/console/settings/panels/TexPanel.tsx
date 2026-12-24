import { useCallback, useState } from "react";
import { useConvex } from "convex/react";
import { SettingsGroup, SettingsPage, SettingsRow, RowButton } from "../rows/SettingsRow";
import { settingsSectionLabel, type SettingsSectionKey } from "../sections";
import { ProviderConnectionsCard } from "./ProviderConnectionsCard";
import { TexHabitsLive } from "./TexHabits";
import { TexVoiceLive, ThisMac } from "./TexSettings";

/**
 * Settings › Voice and check-ins: everything about this person's own Tex on
 * one page (the settings board, approved by the owner, 2026-12-22), where it
 * was three: how he talks, when he texts, what he does overnight and the apps
 * he acts in. Messages backup keeps its own page, opened from its row here.
 */
export function TexPanel({
  workspaceId,
  handle,
  onSelect,
}: {
  /** Their personal workspace, whose Tex this is; `null` for somebody only invited into another's. */
  workspaceId: string | null;
  handle: string | null;
  onSelect?: (key: SettingsSectionKey) => void;
}) {
  // Nothing to read or save without a client: the demo and the render tests.
  const live = useConvex() !== undefined;
  // Check-in times is a page of its own inside this one: the rest is put away while it is open.
  const [onTimes, setOnTimes] = useState(false);
  const openTimes = useCallback(() => setOnTimes(true), []);
  const closeTimes = useCallback(() => setOnTimes(false), []);
  const messages = onSelect === undefined ? undefined : () => onSelect("messages");
  return (
    <SettingsPage title={onTimes ? "Check-in times" : settingsSectionLabel("tex")}>
      {live && !onTimes ? (
        <SettingsGroup title="How Tex talks">
          <TexVoiceLive />
        </SettingsGroup>
      ) : null}
      {workspaceId === null || handle === null ? (
        <SettingsGroup title="When Tex texts you">
          <SettingsRow icon="sun" title="Check-ins and quiet hours" value="Needs a workspace of your own" wrap testID="tex-no-workspace" />
        </SettingsGroup>
      ) : live ? (
        <>
          <TexHabitsLive workspaceId={workspaceId} handle={handle} onTimes={onTimes} openTimes={openTimes} closeTimes={closeTimes} />
          {onTimes ? null : <ProviderConnectionsCard workspaceId={workspaceId} />}
        </>
      ) : null}
      {onTimes ? null : <ThisMac />}
      {onTimes ? null : <SettingsGroup title="Messages">
        <SettingsRow
          icon="phone"
          title={settingsSectionLabel("messages")}
          onPress={messages}
          control={messages === undefined ? null : <RowButton label="Manage" accessibilityLabel="Manage Messages backup" onPress={messages} testID="tex-messages-manage" />}
          testID="tex-messages"
        />
      </SettingsGroup>}
    </SettingsPage>
  );
}
