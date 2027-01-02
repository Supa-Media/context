/**
 * A page opened inside Agent Mail, in the console's one editor. The editor is borrowed as a folder page's side panel
 * borrows it (`files.openBeside`): the same draft, autosave, unsaved-changes guard, live room and conflict as on the
 * page's own address, so there is never a second writer. Closing gives it back.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, Platform, StyleSheet, View } from "react-native";
import { isSheetPath } from "@context/shared/src/fileKinds.cjs";
import { commenterFor, useNoteComments } from "@context/mail/host/comments";
import { ConflictResolver } from "@context/mail/host/editor";
import { LinkTakerProvider } from "@context/mail/host/notes";
import { useFolderLists } from "@context/mail/host/offline";
import type { Presence } from "@context/mail/host/people";
import { type MailData, type MailWorkspace, capabilitiesForRole, cloudIdOf, consoleOrigin, useOpenAddress, useOptionalConsoleData } from "@context/mail/host/places";
import { type Colors, space, Text, TextLink, useThemedStyles } from "@context/sdk/screens";
import { PageWaiting } from "@context/sdk/page";
import { useNoteLinks } from "../data/noteLinks";
import { useMailLook } from "../parts/look";
import { DidNotLoad } from "../parts/Bits";
import type { PageLink } from "../parts/MailWords";
import { PageEditor } from "../parts/PageEditor";
import type { PageHead } from "../ports";
import { headingOf, workspaceOf } from "./pageLink";

// Hand the original workspace and page back to the host for comment recipients.
interface PageComments {
  useComments(data: MailData | null, here: MailWorkspace | null | undefined, source: Parameters<typeof useNoteComments>[2]): ReturnType<typeof useNoteComments>;
}
const usePageComments: PageComments["useComments"] = useNoteComments;

function NotHere({ onHead }: { onHead: (head: PageHead) => void }) {
  const styles = useThemedStyles(makeStyles);
  useEffect(() => {
    onHead({ missing: true });
    return () => onHead({});
  }, [onHead]);
  return <View style={styles.say}><Text style={styles.muted}>This page isn’t here, or isn’t shared with you.</Text></View>;
}

/** A page this mailbox can't show, said plainly, with the way to where it is. */
function Elsewhere({ page, there, onHead }: { page: PageLink; there: string; onHead: (head: PageHead) => void }) {
  const styles = useThemedStyles(makeStyles);
  const openAddress = useOpenAddress();
  // No "Full page" over it: that opens this workspace's pages.
  useEffect(() => {
    onHead({ missing: true });
    return () => onHead({});
  }, [onHead]);
  return (
    <View style={styles.say} testID="agent-mail-page-elsewhere">
      <Text style={styles.muted}>{`This page is in @${there}. Mail shows one workspace’s pages at a time.`}</Text>
      <TextLink label={`Open it in @${there}`} onPress={() => openAddress(page.href.replace(/^https?:\/\/[^/]+/, ""))} />
    </View>
  );
}

export function LivePage({ page, onHead, onOpen, presence }: { page: PageLink; onHead: (head: PageHead) => void; onOpen: (page: PageLink) => void; presence: Presence | undefined }) {
  const styles = useThemedStyles(makeStyles);
  const data = useOptionalConsoleData();
  const links = useNoteLinks();
  const here = data?.contexts.find((each) => each.id === data.selectedContextId);
  const device = useFolderLists(data?.folderLists === undefined ? (cloudIdOf(here) ?? undefined) : undefined, here?.role);
  const texInNote = usePageComments(data, here, data?.folderLists ?? device);
  const there = workspaceOf(page.href);
  const elsewhere = there !== null && here !== undefined && there !== here.slug.toLowerCase();
  const files = data?.files;
  const latest = useRef(files);
  latest.current = files;
  const [refused, setRefused] = useState(false);
  const [round, setRound] = useState(0);
  const { path } = page;
  const sheet = isSheetPath(path);
  const { compact } = useMailLook();

  useEffect(() => {
    if (elsewhere) return;
    setRefused(latest.current?.openBeside?.(path) !== true);
    return () => void latest.current?.closeBeside?.(path);
  }, [path, elsewhere, round]);

  /** A web address in the page that is one of our notes opens here; any other is the browser's. */
  const take = useCallback(
    (url: string) => {
      const next = links?.read(url) ?? null;
      if (next !== null) onOpen(next);
      return next !== null;
    },
    [links, onOpen],
  );
  const openNote = (next: string) => {
    const to = links?.at(next) ?? null;
    // A folder with no page of its own, or a file: only the console shows one.
    if (to === null) files?.select(next);
    else onOpen(to);
  };

  if (elsewhere) {
    return <Elsewhere page={page} there={there} onHead={onHead} />;
  }
  if (files === undefined || refused || files.unreadable === path) return <DidNotLoad place="pane" what="This page" retry={() => setRound((n) => n + 1)} />;
  if (files.notFound === path) return <NotHere onHead={onHead} />;
  if (files.editor.path !== path) return <PageWaiting words="Opening the page" />;
  if (files.conflict !== null) return <ConflictResolver review={files.conflict} onKeepTheirs={files.useTheirs} onResolveWith={files.resolveWith} />;
  // Without the room the console keeps for this note, typing here could be written over by it.
  const canEdit = files.canEdit && presence !== undefined;
  // A sheet's heading is its file's name, drawn by the sheet itself.
  const title = sheet ? page.title : headingOf(files.editor.draft);
  return (
    <LinkTakerProvider value={take}>
    {/* A note keeps its own margin; a sheet takes its pane's, and on a phone draws its own. */}
    <View style={[styles.page, sheet && !compact && styles.sheet]}>
    <PageEditor
      onHead={onHead}
      {...(title === undefined ? {} : { title })}
      editor={{
        state: files.editor,
        canEdit,
        presence,
        say: files.say,
        visibility: files.editor.visibility,
        people: (data?.members?.members ?? []).flatMap((member) => (member.name ? [member.name] : [])),
        texInNote,
        ...(page.sheetRow ? { sheetRow: page.sheetRow } : {}),
        commenter: canEdit ? commenterFor(data?.viewer?.name, data?.visitor !== undefined) : null,
        commentModerator: data?.visitor === undefined && capabilitiesForRole(here?.role).isOwner,
        onOpenNote: openNote,
        onOpenLink: (next, mode) => {
          const to = links?.at(next);
          if (mode === "background" && Platform.OS === "web" && to != null) void Linking.openURL(`${consoleOrigin()}${to.href}`);
          else openNote(next);
        },
        onSubmitForm: files.submitForm,
        onReadFormResponses: files.readFormResponses,
        onVoteForm: files.voteForm,
        onUpdateFormResponse: files.updateFormResponse,
        onRetractFormResponse: files.retractFormResponse,
        onLoadImage: files.loadImage,
        onStoreImage: files.storeImage,
        onImageProblem: files.say,
        notePaths: files.linkPaths,
        onChange: files.setDraft,
        onSave: files.save,
        onDiscard: files.discard,
        onUseTheirs: files.useTheirs,
        onKeepMine: files.keepMine,
      }}
    />
    </View>
    </LinkTakerProvider>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { flex: 1, minHeight: 0 },
    // The margin a sheet has on its full page.
    sheet: { paddingHorizontal: space.x4, paddingBottom: space.x4 },
    say: { alignItems: "center", gap: space.x2, padding: space.x6 },
    muted: { color: colors.muted },
  });
