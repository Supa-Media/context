import { useMeetingsOffWords } from "../../plugins/meetingsOn";
import type { ConsoleData } from "../../types";
import { RowButton, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
import { settingsSectionLabel, type SettingsSectionKey } from "../sections";
import { CloudTranscriptionSettings } from "./CloudTranscriptionSettings";
import { DictationSettings } from "./DictationSettings";

/**
 * Settings › Meetings with Meetings off: what dictation still uses. Whether sound may be sent away to be written down is
 * asked for both, so the way to say no stays whatever is off.
 */
export function MeetingsOffPanel({ data, onSelect }: { data: ConsoleData; onSelect?: (key: SettingsSectionKey) => void }) {
  const words = useMeetingsOffWords(data);
  return (
    <SettingsPage title={settingsSectionLabel("meetings")}>
      <SettingsGroup>
        <SettingsRow
          icon="plugin"
          title="Meetings"
          value={words}
          {...(onSelect === undefined || words !== "Off" ? {} : { control: <RowButton label="Open Apps" accessibilityLabel="Open Apps to see Meetings" onPress={() => onSelect("workspaceApps")} testID="meetings-off-apps" /> })}
          testID="meetings-off"
        />
      </SettingsGroup>
      {data.demo === true ? null : (
        <SettingsGroup>
          <CloudTranscriptionSettings />
          <DictationSettings />
        </SettingsGroup>
      )}
    </SettingsPage>
  );
}
