import { DownloadRow } from "../../settings/DownloadRow";
import { useEffect } from "react";
import { useSetupConnections } from "../../../agentSetup/useSetupConnections";
import { View } from "react-native";
import { useFlagWhereConnected } from "../../../flags/useFlag";
import { Button } from "../../../design/components/Button";
import { TextLink } from "../../../design/components/TextLink";
import { StatusWords } from "../../../design/components/StatusWords";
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
import { NO_BUCKET_NOTICE, isNoBucketNotice } from "./noBucketNotice";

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
  noBucket,
  moveNotices,
  setDismissedMoves,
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
  noBucket: boolean;
  moveNotices: BrowseNoticeState["moveNotices"];
  setDismissedMoves: BrowseNoticeState["setDismissedMoves"];
  storageMigration: BrowseNoticeState["storageMigration"];
  missingFolders: BrowseNoticeState["missingFolders"];
}) {
  const fixesOn = useFlagWhereConnected("mobile.small-page-fixes");
  const styles = useThemedStyles(makeStyles);
  // The intro, drawn as B2-02's welcome where it can be — see `sharedWelcome`.
  const personal = introVisible && intro != null && intro.kind !== "pinned" && !compact &&
    !data.demo && current != null && current.role !== "owner" && data.watchWelcomeConnections;
  const band = (own?: ReturnType<typeof useSetupConnections>) => {
    const welcome = introVisible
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
    <View style={[styles.notices, compact && styles.noticesCompact, onNote && !compact && styles.noticesNote, fixesOn && onFolder && !compact && styles.noticesFolder]}>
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

      {noBucket || isNoBucketNotice(files.notice) ? (
        /*
          ONE notice for a context with no bucket, whichever way we learned it.

          There used to be two, stacked: this card, from the binding being
          `null`, and the generic notice below carrying the server's
          STORAGE_NOT_CONNECTED refusal with a "Dismiss" under it. Same fact,
          said twice, and the second one's only control put the fact aside
          rather than fixing it. So the refusal's sentence is the one shown,
          and the control is the fix. `browseNoticeActions.test.ts` pins that
          exactly one is drawn.
        */
        <View style={[styles.notice, styles.noticeWarn]} testID="browse-no-bucket">
          <Text variant="hint" style={styles.noticeWarnText}>
            {NO_BUCKET_NOTICE}
          </Text>
          {onOpenSettings ? (
            <Button
              label="Connect a bucket"
              /*
                Called in a lambda, and with the section it means.

                `onPress={onOpenSettings}` read as a tidy pass-through and was
                a dead button: React Native hands a press handler its
                `GestureResponderEvent`, `onOpenSettings` takes an optional
                *section key*, so the event arrived as the section and the
                route was asked for `?settings=[object Object]` — which
                resolves to nothing. `browseNoticeActions.test.ts` presses it
                and asserts what it was called with.

                `storage` rather than nothing: the button says "Connect a
                bucket", and opening settings at Overview to go hunting for
                the Storage section is the same defect one screen further on.
              */
              onPress={() => onOpenSettings("storage")}
              style={styles.dismiss}
              testID="browse-connect-storage"
            />
          ) : null}
        </View>
      ) : null}

      {moveNotices.map((move) => (
        <View
          key={move.id}
          style={[styles.noticeInline, styles.noticeWarn]}
          testID={`browse-context-move-${move.id}`}
        >
          <StatusWords tone="waiting" style={styles.moveWords}>
            {move.text}
          </StatusWords>
          {/*
            Links on the sentence's own line, not buttons stacked under it: a
            move's notice is a status line, and two full buttons below a
            paragraph made a one-line fact the tallest thing in the band.
          */}
          {move.resumable ? (
            <TextLink
              label="Try again"
              onPress={() => files.resumeContextMove(move.id)}
              disabled={files.busy}
              testID={`browse-context-move-resume-${move.id}`}
            />
          ) : null}
          <TextLink
            /*
              "Not now" on a failure partway, because that is what the press
              does: its notice carries the single control that can finish
              it, so putting it aside is for the session. A failure that
              carried nothing, like a finished move, is answered for good
              (`dismissContextMove`), so it says "Dismiss".
            */
            label={move.dismissLabel}
            /*
              Both halves, and neither is the other's fallback. The server
              is where a durable answer lives — the row is listable for a
              day and reaches every device this person signs in on — but the
              query behind `files.contextMoves` does not turn around inside
              the press, and a notice that sits there for a beat after being
              dismissed is a button that looks broken. So the local set
              hides it now and the mutation, where it applies, keeps it
              hidden. Called unconditionally: which statuses are answerable
              is the server's rule, and a second copy of it here is a second
              thing to keep in step.
            */
            onPress={() => {
              setDismissedMoves((current) => new Set([...current, move.id]));
              files.dismissContextMove(move.id);
            }}
            testID={`browse-context-move-dismiss-${move.id}`}
          />
        </View>
      ))}

      {files.notice !== null && !isNoBucketNotice(files.notice) ? (
        <View style={[styles.notice, styles.noticeWarn]}>
          <Text variant="hint" role="status" style={styles.noticeWarnText}>
            {files.notice}
          </Text>
          {/*
            Also in a lambda, for the reason the button above gives: this one
            takes no arguments so the press event was harmless, and the next
            person to give it a parameter would inherit a silent bug rather
            than a failing test.
          */}
          <Button
            label="Dismiss"
            onPress={() => files.dismissNotice()}
            style={styles.dismiss}
            testID="browse-dismiss-notice"
          />
        </View>
      ) : null}

      {/*
        Last, and the only line here that is an *offer* rather than a report.

        No wash: the warn colours in this band mean "something is wrong and it
        is yours to fix", and nothing is wrong. It is the hint treatment the
        tier line uses, with two buttons — one to run it, one to stop being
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
