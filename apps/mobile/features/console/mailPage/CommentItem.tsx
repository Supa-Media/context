/**
 * A comment for you, opened in Agent Mail (projects/doc-collaboration, part 1): the reading pane on a wide page, the
 * whole screen on a phone. The head says who commented and where, with Mute, Unsubscribe (only when a subscription to
 * the doc brought it), Open in note and Close. Then the commented words in their sentence, the thread, and one row at
 * the bottom with the reply box and Resolve. A resolved item is read-only, with Reopen in Resolve's place.
 *
 * The thread is read out of the note itself and a reply or a resolve is written into it, as the margin writes them
 * (`commentThread.ts`); the comments door is told the item was answered, and Mute and Unsubscribe are its calls
 * (`commentsRoute.ts`), each also an MCP action. Without a door, Mute and Unsubscribe are not drawn.
 */

import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text as Span, TextInput, View } from "react-native";
import { Text } from "../../design/components/Text";
import { Icon } from "../../design/components/Icon";
import { fonts, pointerType, radii, space, touchType } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { useFieldFont } from "../../design/fieldFont";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { follow, markRead, type CommentsAsk } from "../files/comments/commentsRoute";
import { delegateLabel } from "../files/comments/mentions";
import { commentKey, docTitle, overdueLine, personName, viaSubscription, type CommentInboxItem } from "./commentInbox";
import { itemThread, withThreadEvent, type ItemThread } from "./commentThread";
import { MentionWords } from "./CommentRow";
import { MAIL_BAR, type MailNoteIO } from "./MailThread";
import { clockLabel } from "./model";
import type { FaceOf } from "./useBotFaces";

type Read = { status: "reading" } | { status: "gone" } | { status: "ready"; thread: ItemThread; text: string; etag: string; readOnly: boolean };

export function CommentItem({
  item,
  io,
  ask,
  me,
  faceOf,
  wide,
  onOpenNote,
  onAnswered,
  onChanged,
  onClose,
  onBack,
}: {
  item: CommentInboxItem;
  io: MailNoteIO;
  ask: CommentsAsk | null;
  me: string | undefined;
  faceOf: FaceOf;
  wide: boolean;
  onOpenNote: (path: string, thread: string) => void;
  onAnswered: (key: string, resolved: boolean | null) => void;
  /** Mute or Unsubscribe went through: the door's answer, the list as it is now. */
  onChanged: (answer: unknown) => void;
  onClose?: () => void;
  onBack?: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fieldFont = useFieldFont(wide ? pointerType.ui : 16);
  const [read, setRead] = useState<Read>({ status: "reading" });
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const note = await io.read(item.path);
      const thread = note.encrypted === true ? null : itemThread(note.text, item.thread);
      setRead(thread === null ? { status: "gone" } : { status: "ready", thread, text: note.text, etag: note.etag, readOnly: note.readOnly });
    } catch {
      setRead({ status: "gone" });
    }
  }, [io, item.path, item.thread]);
  useEffect(() => {
    setRead({ status: "reading" });
    setDraft("");
    setProblem(null);
    void load();
  }, [load]);

  // The thread shown is the thread read: the comment email leaves it out (`commentsRoute.ts` `markRead`).
  const shown = read.status === "ready";
  useEffect(() => {
    if (shown && ask !== null) markRead(ask, item.path, item.thread);
  }, [shown, ask, item.path, item.thread]);

  const name = personName(item.from);
  const ready = read.status === "ready" ? read : null;
  const resolved = ready !== null ? ready.thread.thread.status === "resolved" : item.resolved;
  const title = docTitle(item.path, ready?.thread.heading ?? null);
  const overdue = overdueLine(item);
  const writable = ready !== null && !ready.readOnly && me !== undefined;

  /** Writes one event into the thread, tells the door it was answered, and reads the note again. */
  const write = async (kind: "comment" | "resolved" | "reopened", body = "") => {
    if (ready === null || me === undefined || busy) return;
    const next = withThreadEvent(ready.text, item.thread, me, kind, body);
    if ("error" in next) return setProblem(next.error);
    setBusy(true);
    setProblem(null);
    try {
      await io.write(item.path, next.text, ready.etag);
      if (kind === "comment") setDraft("");
      // The workspace object sees the note saved and marks the item answered; the list says so at once.
      onAnswered(commentKey(item), kind === "comment" ? null : kind === "resolved");
      await load();
    } catch {
      setProblem("This couldn't be saved just now. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const followAs = async (mode: "mute" | "unsubscribe") => {
    if (ask === null) return;
    const done = await follow(ask, item.path, mode, mode === "mute" ? item.thread : undefined);
    if (done.ok) onChanged(done.answer);
    else setProblem("This couldn't be changed just now. Try again.");
  };

  const actions = (
    <>
      {ask !== null ? (
        <Pressable onPress={() => void followAs("mute")} accessibilityRole="button" accessibilityLabel="Mute this thread" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.quiet, !wide && styles.touch, hovered && styles.hover]} testID="comment-mute">
          <Icon name="bellOff" size={wide ? 14 : 18} color={colors.text2} />
          <Text variant="treeMeta" style={[styles.quietWord, !wide && styles.touchWord]}>
            Mute
          </Text>
        </Pressable>
      ) : null}
      {ask !== null && viaSubscription(item) ? (
        <Pressable onPress={() => void followAs("unsubscribe")} accessibilityRole="button" accessibilityLabel="Unsubscribe from this doc" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.quiet, !wide && styles.touch, hovered && styles.hover]} testID="comment-unsubscribe">
          <Text variant="treeMeta" style={[styles.quietWord, !wide && styles.touchWord]}>
            Unsubscribe
          </Text>
        </Pressable>
      ) : null}
    </>
  );
  const openNote = (
    <Pressable onPress={() => onOpenNote(item.path, item.thread)} accessibilityRole="link" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.openNote, !wide && styles.touch, hovered && styles.hover]} testID="comment-open-note">
      <Text variant="treeMeta" style={[styles.openWord, !wide && styles.touchWord]}>
        Open in note
      </Text>
    </Pressable>
  );
  const overduePill =
    overdue !== null ? (
      <View style={styles.overdue} testID="comment-item-overdue">
        <View style={[styles.dot, { backgroundColor: colors.warn }]} />
        <Text variant="treeMeta" style={styles.overdueWord} numberOfLines={1}>
          {overdue}
        </Text>
      </View>
    ) : null;

  const head = wide ? (
    <View style={styles.head}>
      <OwnerFace face={faceOf(item.from)} size={32} />
      <View style={styles.grow}>
        <View style={styles.titleRow}>
          <Text variant="tree" style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {overduePill}
        </View>
        <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
          {`${name} commented for you · ${item.path}`}
        </Text>
      </View>
      {actions}
      {openNote}
      {onClose !== undefined ? (
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close Agent Mail" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.quiet, hovered && styles.hover]} testID="mail-close">
          <Text variant="treeMeta" style={styles.quietWord}>
            Close
          </Text>
        </Pressable>
      ) : null}
    </View>
  ) : (
    <View style={styles.phoneHead}>
      {onBack !== undefined ? (
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back to Comments" style={styles.back} testID="mail-back">
          <Icon name="chevronLeft" size={20} color={colors.accent} />
          <Text style={styles.backWord}>Comments</Text>
        </Pressable>
      ) : null}
      <Text style={styles.phoneTitle} numberOfLines={2}>
        {title}
      </Text>
      {overduePill}
      <Text variant="treeMeta" style={[styles.muted, styles.phoneMeta]} numberOfLines={1}>
        {`${name} commented for you`}
      </Text>
      <View style={styles.phoneActions}>
        {openNote}
        {actions}
      </View>
    </View>
  );

  const context = ready?.thread.context ?? { before: "", words: item.quote, after: "" };
  const quote = (
    <Text style={[styles.quote, !wide && styles.quotePhone]} numberOfLines={1} testID="comment-item-quote">
      {/* The words lead; what came before them in the sentence is the "…", and the line is cut at its end. */}
      {`“${context.before === "" ? "" : "…"}`}
      <Span style={styles.quoteWords}>{context.words}</Span>
      {`${context.after}”`}
    </Text>
  );

  const thread = (
    <ScrollView style={styles.scroll} contentContainerStyle={[styles.body, !wide && styles.bodyPhone]} testID="comment-item">
      {quote}
      {read.status === "reading" ? (
        <Text variant="treeMeta" style={styles.muted}>
          Reading…
        </Text>
      ) : read.status === "gone" ? (
        <Text variant="treeMeta" style={styles.muted}>
          This thread isn't in the note any more.
        </Text>
      ) : (
        read.thread.messages.map((event) => {
          const signed = delegateLabel(event.author);
          return (
            <View key={`${event.at}|${event.author}`} style={styles.message}>
              <OwnerFace face={faceOf(signed.forWhom === null ? event.author : signed.name)} size={32} />
              <View style={styles.grow}>
                <View style={styles.who}>
                  <Text variant="tree" style={styles.whoName}>
                    {personName(signed.name)}
                  </Text>
                  {signed.forWhom !== null ? <Text variant="treeMeta" style={styles.muted}>{`for ${signed.forWhom}`}</Text> : null}
                  <Text variant="treeMeta" style={styles.muted}>
                    {clockLabel(event.at)}
                  </Text>
                </View>
                <Text style={styles.words}>
                  <MentionWords text={event.text} style={styles.mention} />
                </Text>
              </View>
            </View>
          );
        })
      )}
      {problem !== null ? (
        <Text variant="treeMeta" style={styles.problem}>
          {problem}
        </Text>
      ) : null}
    </ScrollView>
  );

  const canSend = draft.trim() !== "" && !busy;
  const composer = writable ? (
    <View style={[styles.composer, !wide && styles.composerPhone]} testID="comment-composer">
      {resolved ? null : (
        <View style={styles.box}>
          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder={`Reply to ${name}…`}
            placeholderTextColor={colors.muted}
            accessibilityLabel={`Reply to ${name}`}
            style={[styles.input, fieldFont]}
            onSubmitEditing={() => canSend && void write("comment", draft.trim())}
            testID="comment-reply"
          />
          <Pressable onPress={() => canSend && void write("comment", draft.trim())} disabled={!canSend} accessibilityRole="button" accessibilityLabel="Send" style={[styles.send, !canSend && styles.sendOff]} testID="comment-send">
            <Icon name="arrowUp" size={16} color={colors.surface} />
          </Pressable>
        </View>
      )}
      <Pressable
        onPress={() => void write(resolved ? "reopened" : "resolved")}
        accessibilityRole="button"
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.resolve, !wide && styles.resolvePhone, hovered && styles.hover, resolved && styles.reopen]}
        testID={resolved ? "comment-reopen" : "comment-resolve"}
      >
        {resolved ? null : <Icon name="check" size={16} color={colors.ok} />}
        <Text style={[styles.resolveWord, !wide && styles.resolveWordPhone]}>{resolved ? "Reopen" : "Resolve"}</Text>
      </Pressable>
    </View>
  ) : null;

  return (
    <View style={styles.pane} testID="comment-pane">
      {head}
      {thread}
      {composer}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    pane: { flex: 1, minHeight: 0, minWidth: 0, backgroundColor: colors.ground },
    head: { height: MAIL_BAR, flexDirection: "row", alignItems: "center", gap: space.x3, paddingHorizontal: space.x4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    titleRow: { flexDirection: "row", alignItems: "center", gap: space.x2, minWidth: 0 },
    title: { fontWeight: "700", fontSize: pointerType.body, flexShrink: 1 },
    muted: { color: colors.muted },
    hover: { backgroundColor: colors.chrome },
    quiet: { flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control },
    quietWord: { color: colors.text2 },
    openNote: { paddingVertical: space.x1, paddingHorizontal: space.x3, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.line },
    openWord: { color: colors.text },
    // A phone's action row is touch-sized: 44px rows and 16px words (ui-spec, global rules).
    touch: { minHeight: 44, justifyContent: "center", borderRadius: radii.control },
    touchWord: { fontSize: touchType.ui },
    overdue: { flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingHorizontal: space.x2, paddingVertical: 2, borderRadius: radii.pill, backgroundColor: colors.warnWash, flexShrink: 0 },
    dot: { width: 6, height: 6, borderRadius: 3 },
    overdueWord: { color: colors.warnText, fontWeight: "600" },
    phoneHead: { paddingHorizontal: space.x4, paddingTop: space.x2, gap: space.x1 },
    back: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44, alignSelf: "flex-start" },
    backWord: { color: colors.accent, fontSize: touchType.ui },
    phoneTitle: { fontSize: touchType.h3, fontWeight: "700", color: colors.text },
    phoneMeta: { fontSize: pointerType.ui },
    phoneActions: { flexDirection: "row", alignItems: "center", gap: space.x2, marginTop: space.x2, flexWrap: "wrap" },
    scroll: { flex: 1 },
    body: { padding: space.x4, gap: space.x4 },
    bodyPhone: { paddingTop: space.x3 },
    quote: { fontFamily: fonts.reading, fontSize: pointerType.body, lineHeight: 26, color: colors.text2 },
    quotePhone: { fontSize: touchType.ui },
    quoteWords: { backgroundColor: colors.commentWash },
    message: { flexDirection: "row", gap: space.x3, alignItems: "flex-start" },
    who: { flexDirection: "row", alignItems: "baseline", gap: space.x2, flexWrap: "wrap" },
    whoName: { fontWeight: "700" },
    words: { fontSize: pointerType.ui, lineHeight: 21, color: colors.text },
    mention: { color: colors.accentText, fontWeight: "600" },
    problem: { color: colors.critText },
    composer: { flexDirection: "row", alignItems: "center", gap: space.x2, padding: space.x4, paddingTop: space.x2 },
    composerPhone: { paddingBottom: space.x4 },
    box: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 42, paddingLeft: space.x3, paddingRight: 4, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    input: { flex: 1, minWidth: 0, paddingVertical: space.x2, color: colors.text },
    send: { width: 32, height: 32, borderRadius: radii.tile, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
    sendOff: { opacity: 0.35 },
    resolve: { height: 42, flexDirection: "row", alignItems: "center", gap: space.x2, paddingHorizontal: space.x4, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    resolvePhone: { height: 44 },
    reopen: { marginLeft: "auto" },
    resolveWord: { fontWeight: "600", color: colors.text, fontSize: pointerType.ui },
    resolveWordPhone: { fontSize: pointerType.lede },
  });
