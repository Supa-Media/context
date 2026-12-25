import { useState } from "react";
import type { MessagesBackupFiles, MessagesLiveView } from "@context/desktop-bridge";
import { Switch } from "../../../design/components/Switch";
import { RowButton, RowDetail, RowNote, SettingsGroup, SettingsPage, SettingsRow } from "../rows/SettingsRow";
// The component's own path, not the meetings barrel, which imports a router.
import { ThisMachineCard } from "../../../meetings/components/ThisMachineCard";
import { DeleteBackup } from "../../../messagesBackup/DeleteBackup";
import { ReadHistory } from "../../../messagesBackup/ReadHistory";
import { useBackupStatus } from "../../../messagesBackup/useBackupStatus";
import { backupOnThisMac, downloadLine, liveLines, progressLines, whatsCopiedLines, whoseTexts } from "../../../messagesBackup/view";
import { settingsSectionLabel } from "../sections";

/**
 * Settings › Messages (board 2 of the Messages backup, approved by the owner
 * 2026-10-26): whether this Mac backs up its texts, how far it has got, what
 * is copied, your copy, who reads them, and deleting the backup
 * (`docs/decisions/communications/messages-backup.md`).
 *
 * `owned` is whether this account has a personal workspace: the texts are
 * kept in it, and an account invited into somebody else's has nowhere to keep
 * them.
 */
export function MessagesPanel({ owned, workspaceId = null }: { owned: boolean; workspaceId?: string | null }) {
  const reported = useBackupStatus();
  // A Mac app with no backup has nothing to download with, and nothing to turn off before a delete.
  const missing = reported.status !== null && backupOnThisMac(reported.status).kind === "outdated";
  const backup = missing ? { ...reported, download: null, forget: null } : reported;

  return (
    <SettingsPage title={settingsSectionLabel("messages")}>
      <SettingsGroup title="This Mac">
        {owned ? (
          <ThisMac backup={backup} />
        ) : (
          <SettingsRow icon="phone" title="Back up Messages" value="Needs a workspace of your own" valueTestID="messages-no-workspace" />
        )}
      </SettingsGroup>
      {owned ? (
        <SettingsGroup title="Your copy">
          {/* A Mac app that copies nothing has nothing to write there. */}
          {backup.status?.live === undefined ? <DownloadRow backup={backup} missing={missing} /> : null}
          {workspaceId === null ? null : <WhoReadsRow workspaceId={workspaceId} />}
          {workspaceId === null ? null : <DeleteBackup workspaceId={workspaceId} backup={backup} />}
        </SettingsGroup>
      ) : null}
    </SettingsPage>
  );
}

/** A Mac app that reports no backup: a release without Messages in it, or one from before the backup. */
const NOT_IN_VERSION = "Not in this version of the Mac app";

function ThisMac({ backup }: { backup: ReturnType<typeof useBackupStatus> }) {
  if (backup.bridge === null || backup.bridge.imessage === undefined) {
    return <SettingsRow icon="phone" title="Back up Messages" value="Turn it on in the Mac app" valueTestID="messages-not-on-mac" />;
  }
  if (backup.status === null) {
    return <SettingsRow icon="phone" title="Messages" value="Asking this Mac" valueTestID="messages-loading" />;
  }
  const here = backupOnThisMac(backup.status);
  if (here.kind === "outdated") {
    return <SettingsRow icon="phone" title="Back up Messages" value={`${NOT_IN_VERSION}. What's already copied stays.`} wrap valueTestID="messages-not-in-version" />;
  }

  if (here.kind === "live") return <ReadLive backup={backup} enabled={here.enabled} view={here.view} />;

  const progress = progressLines(here.enabled, here.view, { now: Date.now(), lastCopiedAt: backup.status.lastSyncedAt });
  return (
    <>
      <SettingsRow
        icon="phone"
        title="Back up Messages"
        value={whoseTexts(here.view)}
        valueTestID="messages-whose"
        control={
          <Switch
            value={here.enabled}
            label="Back up Messages from this Mac"
            disabled={backup.changing}
            onValueChange={(next) => backup.setEnabled(next)}
            testID="messages-switch"
          />
        }
      />
      <SettingsRow
        icon="clock"
        title={progress.title}
        value={progress.detail}
        wrap
        testID="messages-progress"
        valueTestID="messages-progress-detail"
        control={
          here.enabled && here.view.phase === "needs_permission" ? (
            <RowButton label="Settings" accessibilityLabel="Open System Settings" onPress={backup.openFullDiskAccess} testID="messages-open-settings" />
          ) : null
        }
      />
      {/* The backup sends with this Mac's own grant: unconnected is why nothing is copied. */}
      {here.enabled && here.view.phase === "not_connected" ? <ThisMachineCard focus="chats" /> : null}
      <WhatsCopied backup={backup} files={here.view.files} />
    </>
  );
}

/**
 * The Mac app that copies nothing: its texts are read on this Mac when asked
 * (`docs/decisions/communications/messages-live.md`).
 */
function ReadLive({ backup, enabled, view }: { backup: ReturnType<typeof useBackupStatus>; enabled: boolean; view: MessagesLiveView }) {
  const lines = liveLines(enabled, view);
  return (
    <>
      <SettingsRow
        icon="phone"
        title="Read Messages"
        value={whoseTexts(view)}
        valueTestID="messages-whose"
        control={
          <Switch
            value={enabled}
            label="Let your AIs read Messages on this Mac"
            disabled={backup.changing}
            onValueChange={(next) => backup.setEnabled(next)}
            testID="messages-switch"
          />
        }
      />
      <SettingsRow
        icon="clock"
        title={lines.title}
        value={lines.detail}
        wrap
        testID="messages-live"
        valueTestID="messages-live-detail"
        control={
          enabled && view.phase === "needs_permission" ? (
            <RowButton label="Settings" accessibilityLabel="Open System Settings" onPress={backup.openFullDiskAccess} testID="messages-open-settings" />
          ) : null
        }
      />
      {enabled && view.phase === "not_connected" ? <ThisMachineCard focus="chats" /> : null}
    </>
  );
}

/**
 * The backup downloaded into a folder in Downloads as it is kept, the texts as
 * JSON lines with the pictures (owner, 2026-10-27). Only the Mac app can write
 * that folder; anywhere else, Download a copy carries the texts.
 */
function DownloadRow({ backup, missing }: { backup: ReturnType<typeof useBackupStatus>; missing: boolean }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const download = backup.download;
  return (
    <SettingsRow
      icon="archive"
      title="Download messages"
      value={said ?? (missing ? NOT_IN_VERSION : download === null ? "In the Mac app" : "To your Downloads folder")}
      wrap={said !== null}
      valueTestID={said === null ? "messages-download-detail" : "messages-download-result"}
      control={
        download === null ? null : (
          <RowButton
            label={busy ? "Working" : "Download"}
            accessibilityLabel="Download messages"
            disabled={busy}
            onPress={() => {
              setBusy(true);
              setSaid(null);
              void download()
                .then((result) => setSaid(downloadLine(result)))
                .finally(() => setBusy(false));
            }}
            testID="messages-download"
          />
        )
      }
    />
  );
}

/** Who can read them: the rule as the row's value, the latest reads behind View. */
function WhoReadsRow({ workspaceId }: { workspaceId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingsRow
        icon="people"
        title="Who can read them"
        value="You, and AIs with private access"
        control={
          <RowButton label={open ? "Close" : "View"} expanded={open} accessibilityLabel={open ? "Close who read them" : "View who read them"} onPress={() => setOpen(!open)} testID="messages-readers" />
        }
      />
      {open ? (
        <RowDetail>
          <RowNote>Never members of a shared workspace. Never Tex in a group chat.</RowNote>
          <ReadHistory workspaceId={workspaceId} />
        </RowDetail>
      ) : null}
    </>
  );
}

/** Pictures and documents, and videos: each its own switch (owner's pick: pictures on, videos off). */
function WhatsCopied({
  backup,
  files,
}: {
  backup: ReturnType<typeof useBackupStatus>;
  files: MessagesBackupFiles | undefined;
}) {
  if (files === undefined || backup.setFiles === null) {
    return <SettingsRow icon="video" title="Pictures and documents" value="Update the Mac app to copy these too" valueTestID="messages-files-outdated" />;
  }
  const setFiles = backup.setFiles;
  const lines = whatsCopiedLines(files);
  return (
    <>
      <SettingsRow
        icon="grid"
        title="Pictures and documents"
        value={lines.pictures}
        valueTestID="messages-pictures-detail"
        control={
          <Switch value={files.pictures} label="Copy pictures and documents" disabled={backup.changing} onValueChange={(next) => setFiles({ pictures: next })} testID="messages-pictures-switch" />
        }
      />
      <SettingsRow
        icon="video"
        title="Videos"
        value={lines.videos}
        valueTestID="messages-videos-detail"
        control={<Switch value={files.videos} label="Copy videos" disabled={backup.changing} onValueChange={(next) => setFiles({ videos: next })} testID="messages-videos-switch" />}
      />
    </>
  );
}
