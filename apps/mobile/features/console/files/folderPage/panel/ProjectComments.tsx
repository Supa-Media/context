/**
 * The Comments section of a project's side panel (the plan, 2026-12-07): the comment threads of the project's front
 * note, drawn as Agent Mail draws a thread (`mailPage/CommentItem.tsx`), with Reply, Resolve and a composer whose
 * @ list is the one the margin shows (`comments/mentions.ts`). The threads are read out of the note and a comment,
 * a reply or a resolve is written into it (`projects/projectComments.ts`), so a bot's answer shows here with no new
 * store. Read on open, after each write, and every 30 seconds while the panel is up.
 *
 * A reader who may not write sees the threads and no composer; with `me` null nothing can be written.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Icon } from "../../../../design/components/Icon";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { pointerType, radii, space, touchType } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useFieldFont } from "../../../../design/fieldFont";
import type { MailNoteIO } from "../../../mailPage/MailThread";
import { personName } from "../../../mailPage/commentInbox";
import { MentionWords } from "../../../mailPage/CommentRow";
import { whenLabel } from "../../comments/model";
import { delegateLabel, filterRows, mentionRows, stepActive, type MentionRow } from "../../comments/mentions";
import type { Mentionable } from "../../comments/tex/contract";
import type { FolderListSource } from "../../listBlock/model";
import { useMentionables } from "../../comments/tex/useTexInNote";
import { OwnerFace, type Face } from "../Glyphs";
import {
  insertMention,
  mentionAt,
  projectThreads,
  waitingNames,
  withNewProjectComment,
  withProjectEvent,
  type ProjectComment,
  type ProjectThread,
} from "../projects/projectComments";

/** A message's face, the same size as the thread's (`CommentItem.tsx`), and the gap a reply is indented by. */
const FACE = 24;
const SAVE_FAILED = "This couldn't be saved just now. Try again.";

interface NoteState {
  readonly text: string;
  readonly etag: string;
  readonly readOnly: boolean;
}

export interface ProjectCommentsProps {
  /** The project's front note: the note whose comments these are. */
  path: string;
  io: Pick<MailNoteIO, "read" | "write">;
  /** The viewer's handle, signed on what they write; null where they may not write. */
  me: string | null;
  /** The people and bots a comment may @mention (`useMentionables`). */
  people: readonly Mentionable[];
  /** The face an author is drawn with (`faceFor`). */
  faceOf: (author: string) => Face;
  /** A phone: touch-sized rows and words. */
  phone: boolean;
}

/** What a project's panel is handed to read and write its comments (`FolderPageHost.comments`). */
export interface ProjectCommentsHost {
  readonly io: Pick<MailNoteIO, "read" | "write">;
  /** The viewer's @handle; null where they may not write. */
  readonly me: string | null;
  readonly members: readonly { handle?: string; name?: string }[];
  /** Bots the page knows without the Areas folder's cards (the fixture's); listed after the ones `useMentionables` finds. */
  readonly bots?: readonly Mentionable[];
}

/** The section with the workspace's people and bots as its @ list (`useMentionables`): what TaskPanel renders. */
export function ProjectCommentsFor({
  host,
  path,
  source,
  faceOf,
  phone,
}: {
  host: ProjectCommentsHost;
  path: string;
  source: FolderListSource | undefined;
  faceOf: (author: string) => Face;
  phone: boolean;
}) {
  const found = useMentionables(host.members, source);
  const people = useMemo(() => (host.bots === undefined ? found : [...found, ...host.bots]), [found, host.bots]);
  return <ProjectComments path={path} io={host.io} me={host.me} people={people} faceOf={faceOf} phone={phone} />;
}

export function ProjectComments({ path, io, me, people, faceOf, phone }: ProjectCommentsProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const fieldFont = useFieldFont(phone ? touchType.ui : pointerType.ui);
  const [note, setNote] = useState<NoteState | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const [pick, setPick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const readNote = useCallback(async (): Promise<NoteState | null> => {
    const read = await io.read(path);
    // An encrypted note has no comments this panel may read.
    if (read.encrypted === true) return null;
    return { text: read.text, etag: read.etag, readOnly: read.readOnly };
  }, [io, path]);

  const load = useCallback(async () => {
    try {
      setNote(await readNote());
    } catch {
      // A failed read keeps what was drawn; the next read tries again.
    }
  }, [readNote]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const threads = useMemo(() => (note === null ? { open: [], resolved: [] } : projectThreads(note.text)), [note]);
  const writable = me !== null && note !== null && !note.readOnly;
  const rows = useMemo(() => mentionRows(people, false), [people]);
  const typing = writable ? mentionAt(draft) : null;
  const shown: MentionRow[] = typing === null ? [] : filterRows(rows, typing.query);
  const replyThread = replyTo === null ? null : threads.open.find((thread) => thread.id === replyTo) ?? null;
  // A person is drawn with the name the workspace knows them by (`@bo` is "Bo"), else as Agent Mail draws a handle.
  const nameOf = (author: string) => people.find((each) => each.handle.toLowerCase() === author.toLowerCase())?.name ?? personName(author);
  const replyName = replyThread === null ? null : nameOf(delegateLabel(replyThread.messages[0]!.author).name);

  /** Writes one change: the note is read again and changed once more if the first write lost a race. */
  const save = async (build: (text: string) => { text: string } | { error: string }): Promise<boolean> => {
    if (me === null || note === null || note.readOnly || busy) return false;
    setBusy(true);
    setProblem(null);
    try {
      let current: NoteState = note;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const next = build(current.text);
        if ("error" in next) {
          setProblem(next.error);
          return false;
        }
        try {
          await io.write(path, next.text, current.etag);
          await load();
          return true;
        } catch {
          if (attempt === 1) break;
          const fresh = await readNote();
          if (fresh === null) break;
          current = fresh;
        }
      }
      setProblem(SAVE_FAILED);
      return false;
    } catch {
      setProblem(SAVE_FAILED);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    const body = draft.trim();
    const author = me;
    if (body === "" || author === null) return;
    const done = replyTo === null
      ? await save((text) => withNewProjectComment(text, author, body))
      : await save((text) => withProjectEvent(text, replyTo, author, "comment", body));
    if (done) {
      setDraft("");
      setReplyTo(null);
      setPick(0);
    }
  };

  const settle = async (thread: string, kind: "resolved" | "reopened") => {
    const author = me;
    if (author === null) return;
    await save((text) => withProjectEvent(text, thread, author, kind));
  };

  const pickRow = (row: MentionRow) => {
    if (typing === null || row.disabled) return;
    setDraft(insertMention(draft, typing.start, row.pick));
    setPick(0);
  };

  const onKeyPress = (key: string) => {
    if (shown.length === 0) return;
    if (key === "ArrowDown" || key === "ArrowUp") {
      const at = stepActive(shown, pick, key === "ArrowDown" ? 1 : -1);
      if (at >= 0) setPick(at);
    }
  };

  const onSubmit = () => {
    const row = shown[pick];
    if (shown.length > 0 && row !== undefined && !row.disabled) return pickRow(row);
    void send();
  };

  const canSend = draft.trim() !== "" && !busy;
  const count = threads.open.length;

  const message = (each: ProjectComment, reply: boolean) => {
    const signed = delegateLabel(each.author);
    return (
      <View key={`${each.at}|${each.author}`} style={[styles.message, reply && styles.reply]} testID="project-comment-message">
        <OwnerFace face={faceOf(signed.forWhom === null ? each.author : signed.name)} size={FACE} />
        <View style={styles.grow}>
          <View style={styles.who}>
            <Text variant="tree" style={styles.whoName}>
              {nameOf(signed.name)}
            </Text>
            {signed.forWhom !== null ? <Text variant="treeMeta" style={styles.muted}>{`for ${signed.forWhom}`}</Text> : null}
            <Text variant="treeMeta" style={styles.muted}>
              {whenLabel(each.at)}
            </Text>
          </View>
          <Text style={styles.words}>
            <MentionWords text={each.text} style={styles.mention} />
          </Text>
        </View>
      </View>
    );
  };

  const threadBlock = (thread: ProjectThread) => {
    const waiting = waitingNames(thread.waitingOn, people);
    return (
      <View key={thread.id} style={styles.thread} testID={`project-comment-thread-${thread.id}`}>
        {thread.messages.map((each, at) => message(each, at > 0))}
        <View style={styles.foot}>
          {waiting.length > 0 ? (
            <Text variant="treeMeta" style={styles.muted} testID="project-comment-waiting">
              {`Waiting on ${waiting.join(", ")}`}
            </Text>
          ) : null}
          {writable && thread.status === "open" ? (
            <TextLink label="Reply" onPress={() => setReplyTo(thread.id)} testID="project-comment-reply" />
          ) : null}
          {writable && thread.status === "open" ? (
            <TextLink label="Resolve" onPress={() => void settle(thread.id, "resolved")} testID="project-comment-resolve" />
          ) : null}
          {writable && thread.status === "resolved" ? (
            <TextLink label="Reopen" onPress={() => void settle(thread.id, "reopened")} testID="project-comment-reopen" />
          ) : null}
        </View>
      </View>
    );
  };

  return (
    <View style={styles.section} role="region" aria-label="Comments" testID="task-panel-comments">
      <Text variant="eyebrow" style={styles.head}>
        {count === 0 ? "Comments" : `Comments · ${count} open`}
      </Text>
      {count === 0 && threads.resolved.length === 0 ? (
        <View style={styles.line}>
          <Text variant="meta" style={styles.muted}>
            No comments yet
          </Text>
        </View>
      ) : (
        threads.open.map(threadBlock)
      )}
      {threads.resolved.length === 0 ? null : (
        <View style={styles.resolvedBlock}>
          <TextLink
            label={showResolved ? "Hide resolved" : `${threads.resolved.length} resolved`}
            onPress={() => setShowResolved(!showResolved)}
            testID="project-comment-resolved-toggle"
          />
          {showResolved ? threads.resolved.map(threadBlock) : null}
        </View>
      )}
      {writable ? (
        <View style={styles.composer} testID="project-comment-composer">
          {replyThread === null ? null : (
            <View style={styles.replyLine}>
              <Text variant="treeMeta" style={styles.muted}>{`Replying to ${replyName}`}</Text>
              <TextLink label="Cancel" onPress={() => setReplyTo(null)} testID="project-comment-cancel" />
            </View>
          )}
          <View style={[styles.box, focused && styles.boxFocused]}>
            <TextInput
              value={draft}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChangeText={(text) => {
                setDraft(text);
                setPick(0);
              }}
              onKeyPress={(event: { nativeEvent: { key: string } }) => onKeyPress(event.nativeEvent.key)}
              placeholder={replyName === null ? "Comment, or @ someone…" : `Reply to ${replyName}…`}
              placeholderTextColor={colors.muted}
              accessibilityLabel={replyName === null ? "New comment" : `Reply to ${replyName}`}
              style={[styles.input, fieldFont]}
              onSubmitEditing={onSubmit}
              testID="project-comment-input"
            />
            <Pressable
              onPress={() => canSend && void send()}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel="Send"
              style={[styles.send, !canSend && styles.sendOff]}
              testID="project-comment-send"
            >
              <Icon name="arrowUp" size={16} color={colors.surface} />
            </Pressable>
          </View>
          {shown.length === 0 ? null : (
            <View style={styles.picks} testID="project-comment-mentions">
              {shown.map((row, at) => (
                <Pressable
                  key={row.pick}
                  onPress={() => pickRow(row)}
                  disabled={row.disabled}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: row.disabled }}
                  style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [
                    styles.pickRow,
                    phone && styles.pickPhone,
                    hovered && !row.disabled && styles.hover,
                    at === pick && !row.disabled && styles.hover,
                    row.disabled && styles.dim,
                  ]}
                  testID={`project-comment-mention-${row.pick}`}
                >
                  <OwnerFace face={row.bot ? faceOf(row.name) : faceOf(row.handle ?? row.name)} size={20} />
                  <Text variant="tree" style={styles.pickName}>
                    {row.name}
                  </Text>
                  {row.hint === null ? null : (
                    <Text variant="treeMeta" style={styles.muted}>
                      {row.hint.text}
                    </Text>
                  )}
                </Pressable>
              ))}
            </View>
          )}
        </View>
      ) : null}
      {problem === null ? null : (
        <Text variant="treeMeta" style={styles.problem} testID="project-comment-problem">
          {problem}
        </Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { gap: 0 },
    head: { paddingBottom: space.x1 },
    muted: { color: colors.chromeMuted },
    /** One line of a section, at the mock's height, over a hairline (`PanelProjectRows`' `line`). */
    line: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    thread: { gap: space.x2, paddingVertical: space.x2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    grow: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 2 },
    message: { flexDirection: "row", gap: space.x3, alignItems: "flex-start" },
    // A reply sits under the first message, indented by the face's width and its gap.
    reply: { marginLeft: FACE + space.x3 },
    who: { flexDirection: "row", alignItems: "baseline", gap: space.x2, flexWrap: "wrap" },
    whoName: { fontWeight: "700" },
    words: { fontSize: pointerType.ui, lineHeight: 21, color: colors.text },
    mention: { color: colors.accentText, fontWeight: "600" },
    foot: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x3 },
    resolvedBlock: { gap: space.x2, paddingTop: space.x2 },
    composer: { gap: space.x2, paddingTop: space.x3 },
    replyLine: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    // CommentItem's box, send arrow and their sizes.
    box: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 42, paddingLeft: space.x3, paddingRight: 4, borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
    // The accent hairline is the focus mark; the browser's own ring is never drawn (`design/components/Input.tsx`).
    boxFocused: { borderColor: colors.accent },
    input: { flex: 1, minWidth: 0, paddingVertical: space.x2, color: colors.text, outlineStyle: "none" } as never,
    send: { width: 32, height: 32, borderRadius: radii.tile, alignItems: "center", justifyContent: "center", backgroundColor: colors.accent },
    sendOff: { opacity: 0.35 },
    // The @ list: rows over hairlines, as the project's lines are.
    picks: { borderRadius: radii.card, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, overflow: "hidden" },
    pickRow: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 26, paddingHorizontal: space.x3, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
    pickPhone: { minHeight: 44 },
    pickName: { color: colors.text, flexShrink: 1 },
    hover: { backgroundColor: colors.chrome },
    dim: { opacity: 0.35 },
    problem: { color: colors.critText },
  });
