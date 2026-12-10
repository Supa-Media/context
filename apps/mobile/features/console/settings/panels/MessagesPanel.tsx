import { useState } from "react";
import { StyleSheet, View } from "react-native";
import type { MessagesBackupFiles } from "@context/desktop-bridge";
import { Button } from "../../../design/components/Button";
import { Switch } from "../../../design/components/Switch";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
// The component's own path, not the meetings barrel, which imports a router.
import { ThisMachineCard } from "../../../meetings/components/ThisMachineCard";
import { DeleteBackup } from "../../../messagesBackup/DeleteBackup";
import { ReadHistory } from "../../../messagesBackup/ReadHistory";
import { useBackupStatus } from "../../../messagesBackup/useBackupStatus";
import { backupOnThisMac, downloadLine, progressLines, whatsCopiedLines, whoseTexts } from "../../../messagesBackup/view";
import { settingsSectionLabel } from "../sections";
import { FlatRow, Group, PageLede, PageTitle } from "./FlatRows";

/**
 * Settings › Messages (board 2 of the Messages backup, approved by the owner
 * 2026-10-26): whether this Mac backs up its texts, how far it has got, what
 * is copied, your copy, who reads them, and deleting the backup
 * (`docs/decisions/communications/messages-backup.md`).
 *
 * Drawn as the settings home is (R10): one column, a serif title, sentence-case
 * group headings and flat rows, no cards.
 *
 * `owned` is whether this account has a personal workspace: the texts are
 * kept in it, and an account invited into somebody else's has nowhere to keep
 * them.
 */
export function MessagesPanel({ owned, workspaceId = null }: { owned: boolean; workspaceId?: string | null }) {
  const styles = useThemedStyles(makeStyles);
  const backup = useBackupStatus();

  return (
    <View style={styles.page}>
      <PageTitle>{settingsSectionLabel("messages")}</PageTitle>
      <PageLede>Texts from this Mac, copied into your own storage. Tex and your AIs read them when you ask.</PageLede>

      <Group title="This Mac">
        {!owned ? (
          <Text variant="paneSub" testID="messages-no-workspace">
            Texts are kept in a workspace of your own, which this account does not have.
          </Text>
        ) : (
          <ThisMac backup={backup} />
        )}
      </Group>

      {owned ? <YourCopy backup={backup} /> : null}

      <Group title="Who reads them">
        <FlatRow
          icon="eye"
          title={<Text variant="rowTitle">Only you, and AIs you connected with private access</Text>}
          sub={<Text variant="rowSub">Never members of a shared workspace. Never Tex in a group chat.</Text>}
        />
        {owned && workspaceId !== null ? <ReadHistory workspaceId={workspaceId} /> : null}
      </Group>

      <Text variant="hint">
        Turning the backup off stops copying and keeps what's already there.
      </Text>
      {owned && workspaceId !== null ? <DeleteBackup workspaceId={workspaceId} backup={backup} /> : null}
    </View>
  );
}

function ThisMac({ backup }: { backup: ReturnType<typeof useBackupStatus> }) {
  const styles = useThemedStyles(makeStyles);

  if (backup.bridge === null || backup.bridge.imessage === undefined) {
    return (
      <Text variant="paneSub" testID="messages-not-on-mac">
        Open Context on your Mac to back up the Messages there.
      </Text>
    );
  }
  if (backup.status === null) {
    return (
      <Text variant="paneSub" testID="messages-loading">
        Asking this Mac…
      </Text>
    );
  }
  const here = backupOnThisMac(backup.status);
  if (here.kind === "outdated") {
    return (
      <Text variant="paneSub" testID="messages-outdated">
        Update the Mac app to back up Messages from this Mac. It updates when you quit and reopen it.
      </Text>
    );
  }

  const progress = progressLines(here.enabled, here.view, { now: Date.now(), lastCopiedAt: backup.status.lastSyncedAt });
  return (
    <View style={styles.stack}>
      <FlatRow
        icon="phone"
        title={<Text variant="rowTitle">Back up Messages from this Mac</Text>}
        sub={
          <Text variant="rowSub" testID="messages-whose">
            {whoseTexts(here.view)}
          </Text>
        }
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
      <FlatRow
        divided
        icon="clock"
        title={
          <Text variant="rowTitle" testID="messages-progress">
            {progress.title}
          </Text>
        }
        sub={
          progress.detail === null ? null : (
            <Text variant="rowSub" testID="messages-progress-detail">
              {progress.detail}
            </Text>
          )
        }
        control={
          here.enabled && here.view.phase === "needs_permission" ? (
            <Button label="Open System Settings" kind="quiet" size="sm" onPress={backup.openFullDiskAccess} testID="messages-open-settings" />
          ) : null
        }
      />
      {/* The backup sends with this Mac's own grant: unconnected is why nothing is copied. */}
      {here.enabled && here.view.phase === "not_connected" ? <ThisMachineCard focus="chats" /> : null}
      <WhatsCopied backup={backup} files={here.view.files} />
    </View>
  );
}

/**
 * Your copy (board 2): the backup downloaded into a folder in Downloads as it
 * is kept, the texts as JSON lines with the pictures (owner, 2026-10-27). Only
 * the Mac app can write that folder; anywhere else, Download as folders
 * carries the texts.
 */
function YourCopy({ backup }: { backup: ReturnType<typeof useBackupStatus> }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const download = backup.download;
  return (
    <Group title="Your copy">
      <FlatRow
        icon="archive"
        title={<Text variant="rowTitle">Download messages</Text>}
        sub={
          <>
            <Text variant="rowSub" testID="messages-download-detail">
              {download === null
                ? "Your texts as they're kept, in JSON lines, with the pictures. Download them from the Mac app; Download as folders on your workspace has the texts."
                : "Your texts as they're kept, in JSON lines, with the pictures, in a new folder in Downloads."}
            </Text>
            {said === null ? null : (
              <Text variant="rowSub" testID="messages-download-result">
                {said}
              </Text>
            )}
          </>
        }
        control={
          download === null ? null : (
            <Button
              label={busy ? "Downloading…" : "Download"}
              kind="quiet"
              size="sm"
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
    </Group>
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
  const styles = useThemedStyles(makeStyles);
  if (files === undefined || backup.setFiles === null) {
    return (
      <Text variant="paneSub" testID="messages-files-outdated">
        Update the Mac app to copy pictures and documents too.
      </Text>
    );
  }
  const setFiles = backup.setFiles;
  const lines = whatsCopiedLines(files);
  return (
    <Group title="What's copied">
      <FlatRow
        icon="file"
        title={<Text variant="rowTitle">Pictures and documents</Text>}
        sub={
          <Text variant="rowSub" testID="messages-pictures-detail">
            {lines.pictures}
          </Text>
        }
        control={
          <Switch
            value={files.pictures}
            label="Copy pictures and documents"
            disabled={backup.changing}
            onValueChange={(next) => setFiles({ pictures: next })}
            testID="messages-pictures-switch"
          />
        }
      />
      <FlatRow
        divided
        icon="play"
        title={<Text variant="rowTitle">Videos</Text>}
        sub={
          <Text variant="rowSub" testID="messages-videos-detail">
            {lines.videos}
          </Text>
        }
        control={
          <Switch
            value={files.videos}
            label="Copy videos"
            disabled={backup.changing}
            onValueChange={(next) => setFiles({ videos: next })}
            testID="messages-videos-switch"
          />
        }
      />
    </Group>
  );
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    page: { width: "100%", maxWidth: 600, alignSelf: "center", gap: space.x6 },
    stack: { gap: space.x2 },
  });
