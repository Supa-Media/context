import { SettingsRow } from "../rows/SettingsRow";

export function MeetingsDestination({ kind }: { kind: string }) {
  return (
    <SettingsRow
      icon="folder"
      title="Save to"
      value={kind === "personal" ? "meetings / YYYY-MM" : "In your personal workspace"}
    />
  );
}
