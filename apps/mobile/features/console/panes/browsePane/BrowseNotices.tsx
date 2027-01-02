import { DownloadRow } from "../../settings/DownloadRow";
import { useEffect } from "react";
import { useSetupConnections } from "../../../agentSetup/useSetupConnections";
import { View } from "react-native";
import { Button } from "../../../design/components/Button";
import { Text } from "../../../design/components/Text";
import { useThemedStyles } from "../../../design/theme";
import type { FileBrowser } from "../../files/browser";
import {
  STORAGE_MIGRATION_OFFER,
  StorageMigrationActions,
} from "../../storage/StorageMigration";
import type { ConsoleData, selectedContext } from "../../types";
import { setupPromptVisible } from "../../setup";
import { SetupPrompt } from "../../setup/SetupPrompt";
import type { BrowsePaneProps } from "./props";
import { makeStyles } from "./styles";
import type { BrowseNoticeState } from "./useBrowseNotices";
import { sharedWelcome } from "../../sharedWelcome";
import { SharedWelcomeCard } from "./SharedWelcomeCard";
import { MainFoldersNotice } from "./MainFoldersNotice";

function PersonalWelcome({ data, children }: {
  data: ConsoleData;
  children: (own: ReturnType<typeof useSetupConnections>) => React.ReactNode;
}) {
  const own = useSetupConnections(data.contexts);
  const watch = data.watchWelcomeConnections;
  useEffect(() => own.fallback ? watch?.() : undefined, [own.fallback, watch]);
  return children(own);
}

/**
 * The band itself, drawn from `useBrowseNotices`. Where it sits — above the
 * region on a pointer, inside the document on a phone — is `BrowsePane`'s.
 */
export function BrowseNotices({
  data,
  files,
  current,
  compact,
  onOpenSettings,
  onNavigate,
  onConnectAgent,
  setup,
  introVisible,
  intro,
  introAnswer,
  storageMigration,
  missingFolders,
  onNote = false,
  onFolder = false,
}: {
  /** Over a written note, whose column these keep to. */
  onNote?: boolean;
  /** Over a folder's page, likewise. */
  onFolder?: boolean;
  data: ConsoleData;
  files: FileBrowser;
  current: ReturnType<typeof selectedContext>;
  compact: boolean;
  onOpenSettings: BrowsePaneProps["onOpenSettings"];
  onNavigate?: BrowsePaneProps["onNavigate"];
  onConnectAgent?: BrowsePaneProps["onConnectAgent"];
  setup: BrowseNoticeState["setup"];
  introVisible: boolean;
  intro: BrowseNoticeState["intro"];
  introAnswer: BrowseNoticeState["introAnswer"];
  storageMigration: BrowseNoticeState["storageMigration"];
  missingFolders: BrowseNoticeState["missingFolders"];
}) {
  const styles = useThemedStyles(makeStyles);
  // The intro, drawn as B2-02's welcome where it can be — see `sharedWelcome`.
  const personal = introVisible && intro != null && intro.kind !== "pinned" && !compact &&
    !data.demo && current != null && current.role !== "owner" && data.watchWelcomeConnections;
  const band = (own?: ReturnType<typeof useSetupConnections>) => {
    // Still asking which apps they connected: never ask somebody who has one to connect one.
    if (own && !own.fallback && own.grants === undefined) return null;
    // The console's own list stands in, and may still be on its way: the plain sentence until it has answered.
    const unknown = own !== undefined && own.grants === undefined && data.clientsKnown === false;
    const welcome = introVisible && !unknown
      ? sharedWelcome({
          intro,
          current,
          contexts: data.contexts,
          demo: data.demo === true,
          compact,
          clients: own?.grants ?? data.clients,
        })
      : null;
    return welcome !== null ? (
        <SharedWelcomeCard
          welcome={welcome}
          text={intro!.text}
          onDismiss={introAnswer.dismiss}
          onNavigate={onNavigate}
          onConnectAgent={onConnectAgent}
          workspaceId={current?.id}
          grants={own && !own.fallback ? (own.grants ?? []).filter(row => row.workspaceId === current?.id) : undefined}
        />
      ) : introVisible ? (
        <View style={styles.notice} testID="browse-context-intro">
          {/*
            The sentence without the chip. The chip is in the top bar, on
            every route of this context — repeating it two inches below
            reads as two different claims rather than one. What earns its
            height here is the sentence: a private folder in this tree is
            not dimmed, it is *absent*, so somebody reading a short list
            otherwise cannot tell a small context from a filtered one.
          */}
          <Text variant="hint">{intro!.text}</Text>
          {data.demo === true || (compact && !onNote) ? null : (
            <Button
              /*
                "Got it", not "Dismiss". Every other control in this band puts
                aside a thing that needs somebody — a failed move, a warning, an
                offer to run something. This one is read, and the word should
                say that the reader is finished with it rather than that a
                problem has been deferred. The fact itself does not go anywhere:
                it is on the chip above, on every route of this context.
              */
              label="Got it"
              onPress={introAnswer.dismiss}
              style={styles.dismiss}
              testID="browse-context-intro-dismiss"
            />
          )}
        </View>
      ) : null;
  };
  return (
    <View style={[styles.notices, compact && styles.noticesCompact, onNote && !compact && styles.noticesNote, onFolder && !compact && styles.noticesFolder]}>
      {/*
        First in the band, and above the privacy warning it is the answer to.

        On an empty context both are drawn: there is no `privacy.md` in a bucket
        nothing has ever been written to, so the manifest notice below is
        correct, alarming, and — for this one state — something the owner can do
        nothing about directly. Writing a layout writes the manifest with it, so
        the card above the warning is the fix above the symptom. Ordered rather
        than conditional: the warning is still true until the scaffold lands,
        and hiding a fails-closed privacy notice because a fix is on offer is
        the wrong way round.
      */}

      <DownloadRow data={data} browse />
      {setupPromptVisible(setup) && current?.id !== undefined ? (
        <SetupPrompt
          setup={setup}
          workspaceId={current.id}
          shared={current.kind === "shared"}
          autoStart={data.visitor === undefined && data.demo !== true}
          /*
            The importer is Settings → Storage's and is not rebuilt here. A
            lambda with the section it means, for `browse-connect-storage`'s
            reason: a press handler is called with a gesture event, and passing
            `onOpenSettings` bare sends the route `?settings=[object Object]`.
          */
          onImportVault={onOpenSettings === undefined ? undefined : () => onOpenSettings("storage")}
        />
      ) : null}

      {personal ? <PersonalWelcome data={data}>{band}</PersonalWelcome> : band()}

      {/*
        Offers, and nothing that went wrong: that is the quiet line at the foot
        of the page (`quietLines.ts`), and missing storage is the page's own
        (`Empty`). It is the hint treatment the tier line uses, with two buttons — one to run it, one to stop being
        asked — and the dialog behind the first is the same one both entry
        points raise.
      */}
      {missingFolders.visible ? <MainFoldersNotice
          files={files}
          dismiss={missingFolders.dismiss}
          onChoose={onOpenSettings === undefined ? undefined : () => onOpenSettings("folders")}
        /> : null}

      {storageMigration.visible && files.updateStorageLayout !== undefined ? (
        <View style={styles.notice} testID="browse-storage-migration">
          <Text variant="hint">{STORAGE_MIGRATION_OFFER}</Text>
          <StorageMigrationActions
            run={files.updateStorageLayout}
            onDismiss={storageMigration.dismiss}
            style={styles.noticeActions}
          />
        </View>
      ) : null}
    </View>
  );
}
