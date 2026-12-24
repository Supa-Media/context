import { Switch } from "../design/components/Switch";
import { SettingsRow } from "../console/settings/rows/SettingsRow";
import type { useBackupStatus } from "./useBackupStatus";

/**
 * "Send texts from this Mac": whether a text the person said yes to may go out through Messages here
 * (`docs/decisions/communications/messages-send.md`). Absent off the Mac app and on one that can't text.
 */
export function SendTexts({ backup }: { backup: ReturnType<typeof useBackupStatus> }) {
  const sending = backup.status?.sending;
  const setSending = backup.setSending;
  if (sending === undefined || setSending === null) return null;
  const refused = sending.automation === "denied";
  const unread = sending.enabled && backup.status?.permission === "denied";
  return (
    <SettingsRow
      icon="chat"
      title="Send texts"
      value={
        refused
          ? "Allow Context to control Messages in System Settings › Privacy & Security › Automation"
          : unread
            ? "Needs Full Disk Access, to see whether a text was delivered"
            : "Only ones you say yes to, while this Mac is on"
      }
      wrap
      valueTestID="messages-sending-detail"
      control={<Switch value={sending.enabled} label="Send texts from this Mac" disabled={backup.changing} onValueChange={setSending} testID="messages-sending-switch" />}
    />
  );
}
