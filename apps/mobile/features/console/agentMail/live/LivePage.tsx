/**
 * A page opened inside Agent Mail, in the console's one editor. The editor is borrowed as a folder page's side panel
 * borrows it (`files.openBeside`): the same draft, autosave, unsaved-changes guard, live room and conflict as on the
 * page's own address, so there is never a second writer. Closing gives it back.
 */

import { useRouter, type Href } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { capabilitiesForRole } from "../../capabilities";
import { useOptionalConsoleData } from "../../ConsoleDataContext";
import { ConflictResolver } from "../../files/ConflictResolverEntry";
import { commenterFor } from "../../files/comments/model";
import type { Presence } from "../../presence/usePresence";
import { Loading } from "../../../design/components/Loading";
import { DidNotLoad } from "../parts/Bits";
import type { PageLink } from "../parts/MailWords";
import { PageEditor } from "../parts/PageEditor";
import type { PageHead } from "../ports";
import { headingOf, workspaceOf } from "./pageLink";

function NotHere({ onHead }: { onHead: (head: PageHead) => void }) {
  const styles = useThemedStyles(makeStyles);
  useEffect(() => {
    onHead({ missing: true });
    return () => onHead({});
  }, [onHead]);
  return <View style={styles.say}><Text style={styles.muted}>This page isn’t here, or isn’t shared with you.</Text></View>;
}

export function LivePage({ page, onHead, presence }: { page: PageLink; onHead: (head: PageHead) => void; presence: Presence | undefined }) {
  const styles = useThemedStyles(makeStyles);
  const data = useOptionalConsoleData();
  const router = useRouter();
  const here = data?.contexts.find((each) => each.id === data.selectedContextId);
  const there = workspaceOf(page.href);
  const elsewhere = there !== null && here !== undefined && there !== here.slug.toLowerCase();
  const files = data?.files;
  const latest = useRef(files);
  latest.current = files;
  const [refused, setRefused] = useState(false);
  const [round, setRound] = useState(0);
  const { path } = page;

  useEffect(() => {
    if (elsewhere) return;
    setRefused(latest.current?.openBeside?.(path) !== true);
    return () => void latest.current?.closeBeside?.(path);
  }, [path, elsewhere, round]);

  if (elsewhere) {
    return (
      <View style={styles.say}>
        <Text style={styles.muted}>{`This page is in @${there}.`}</Text>
        <TextLink label="Open it there" onPress={() => router.push(page.href.replace(/^https?:\/\/[^/]+/, "") as Href)} />
      </View>
    );
  }
  if (files === undefined || refused || files.unreadable === path) return <DidNotLoad what="This page" retry={() => setRound((n) => n + 1)} />;
  if (files.notFound === path) return <NotHere onHead={onHead} />;
  if (files.editor.path !== path) return <View style={styles.say}><Loading words="Loading" place="pane" /></View>;
  if (files.conflict !== null) return <ConflictResolver review={files.conflict} onKeepTheirs={files.useTheirs} onResolveWith={files.resolveWith} />;
  // Without the room the console keeps for this note, typing here could be written over by it.
  const canEdit = files.canEdit && presence !== undefined;
  const title = headingOf(files.editor.draft);
  return (
    <PageEditor
      onHead={onHead}
      {...(title === undefined ? {} : { title })}
      editor={{
        state: files.editor,
        canEdit,
        presence,
        say: files.say,
        commenter: canEdit ? commenterFor(data?.viewer?.name, false) : null,
        commentModerator: capabilitiesForRole(here?.role).isOwner,
        onOpenNote: (next) => files.select(next),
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
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    say: { alignItems: "center", gap: space.x2, padding: space.x6 },
    muted: { color: colors.muted },
  });
