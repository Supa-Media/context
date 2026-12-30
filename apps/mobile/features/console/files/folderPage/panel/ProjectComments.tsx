/**
 * The Comments section of a project's side panel (the plan, 2026-12-07): the comment threads of the project's front
 * note, drawn as Agent Mail draws a thread (`mailPage/CommentItem.tsx`), with Reply, Resolve and a composer whose
 * @ list is the one the margin shows (`comments/mentions.ts`). The threads are read out of the note and a comment,
 * a reply or a resolve is written into it (`projects/projectComments.ts`), so a bot's answer shows here with no new
 * store. Read on open, after each write, and every 30 seconds while the panel is up.
 *
 * A reader who may not write sees the threads and no composer; with `me` null nothing can be written.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View, type TextInput } from "react-native";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { layout, pointerType, space, touchType } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { focusFromKeyboard } from "../../../../design/focusModality";
import { densityFor } from "../../../../app/frame";
import type { MailNoteIO } from "../../../mailPage/MailThread";
import { personName } from "../../../mailPage/commentInbox";
import { CommentBox, CommentMessage, MentionPicks } from "../../../mailPage/CommentParts";
import { askLine, mayResolve, NO_ONE_TAGGED, untagged } from "../../comments/askState";
import { whenLabel } from "../../comments/model";
import { delegateLabel, filterRows, mentionRows, noMatch, stepActive, type MentionRow } from "../../comments/mentions";
import type { Mentionable } from "../../comments/tex/contract";
import type { FolderListSource } from "../../listBlock/model";
import { useMentionables } from "../../comments/tex/useTexInNote";
import type { Face } from "../Glyphs";
import {
  insertMention,
  mentionAt,
  projectThreads,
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
  /** A workspace owner, who may resolve any thread. */
  moderator: boolean;
  /** The people and bots a comment may @mention (`useMentionables`). */
  people: readonly Mentionable[];
  /** Whether `people` is everyone here, so a name nobody has can be said to be nobody's. */
  known: boolean;
  /** The face an author is drawn with (`faceFor`). */
  faceOf: (author: string) => Face;
  /** A phone: touch-sized rows and words. */
  phone: boolean;
  /**
   * The project's owners (its `owner:` line). A comment that tags nobody reaches them (the gateway's
   * `commentRecipients.js`); with none, it reaches nobody, and the box says so (Seyi, 2026-12-07).
   */
  owners: readonly string[];
}

/** What a project's panel is handed to read and write its comments (`FolderPageHost.comments`). */
export interface ProjectCommentsHost {
  readonly io: Pick<MailNoteIO, "read" | "write">;
  /** The viewer's @handle; null where they may not write. */
  readonly me: string | null;
  /** A workspace owner, who may resolve any thread. */
  readonly moderator?: boolean;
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
  owners,
}: {
  host: ProjectCommentsHost;
  path: string;
  source: FolderListSource | undefined;
  faceOf: (author: string) => Face;
  phone: boolean;
  owners: readonly string[];
}) {
  const found = useMentionables(host.members, source);
  const people = useMemo(() => (host.bots === undefined ? found.people : [...found.people, ...host.bots]), [found.people, host.bots]);
  return <ProjectComments path={path} io={host.io} me={host.me} moderator={host.moderator === true} people={people} known={found.known} faceOf={faceOf} phone={phone} owners={owners} />;
}

export function ProjectComments({ path, io, me, moderator, people, known, faceOf, phone, owners }: ProjectCommentsProps) {
  const styles = useThemedStyles(makeStyles);
  const windowWidth = useWindowDimensions().width;
  const [note, setNote] = useState<NoteState | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [pick, setPick] = useState(0);
  /** The words the @ list was closed over with Escape: it stays closed until they change. */
  const [shut, setShut] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The cursor goes back in the box after an @ pick (a click moves it to the row, which then goes) and on Reply.
  const box = useRef<null | TextInput>(null);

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
  const typing = writable && shut !== draft ? mentionAt(draft) : null;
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

  /** What was pressed from the keyboard is gone or changed, so the cursor goes to the box. */
  const backToBox = () => {
    if (focusFromKeyboard()) box.current?.focus();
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
      backToBox();
    }
  };

  const settle = async (thread: string, kind: "resolved" | "reopened") => {
    const author = me;
    if (author === null) return;
    if (await save((text) => withProjectEvent(text, thread, author, kind))) backToBox();
  };

  const pickRow = (row: MentionRow) => {
    if (typing === null || row.disabled) return;
    setDraft(insertMention(draft, typing.start, row.pick));
    setPick(0);
    box.current?.focus();
  };

  const onKeyPress = (key: string) => {
    if (key === "Escape") {
      // What is on top goes first: the list, then the reply. The words stay.
      if (shown.length > 0) setShut(draft);
      else setReplyTo(null);
      return;
    }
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

  // A side panel is as narrow as a phone on a computer too, where nothing needs a finger's room.
  const touch = phone && densityFor(windowWidth) === "compact";
  const act = touch ? styles.act : undefined;
  const canSend = draft.trim() !== "" && !busy;
  const count = threads.open.length;

  const message = (each: ProjectComment, reply: boolean) => {
    const signed = delegateLabel(each.author);
    return (
      <CommentMessage
        key={`${each.at}|${each.author}`}
        face={faceOf(signed.forWhom === null ? each.author : signed.name)}
        name={nameOf(signed.name)}
        forWhom={signed.forWhom}
        when={whenLabel(each.at)}
        text={each.text}
        faceSize={FACE}
        indent={reply}
        testID="project-comment-message"
      />
    );
  };

  const threadBlock = (thread: ProjectThread) => {
    const waiting = askLine(thread.source, me, nameOf);
    return (
      <View key={thread.id} style={styles.thread} testID={`project-comment-thread-${thread.id}`}>
        {thread.messages.map((each, at) => message(each, at > 0))}
        <View style={styles.foot}>
          {waiting !== null ? (
            <Text variant="treeMeta" style={styles.muted} testID="project-comment-waiting">
              {waiting}
            </Text>
          ) : null}
          {writable && thread.status === "open" ? (
            <TextLink
              label="Reply"
              onPress={() => {
                setReplyTo(thread.id);
                box.current?.focus();
              }}
              style={act}
              testID="project-comment-reply"
            />
          ) : null}
          {writable && thread.status === "open" && mayResolve(thread.source, me, moderator) ? (
            <TextLink label="Resolve" onPress={() => void settle(thread.id, "resolved")} style={act} testID="project-comment-resolve" />
          ) : null}
          {writable && thread.status === "resolved" ? (
            <TextLink label="Reopen" onPress={() => void settle(thread.id, "reopened")} style={act} testID="project-comment-reopen" />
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
            style={act}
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
              <TextLink label="Cancel" onPress={() => (setReplyTo(null), backToBox())} style={act} testID="project-comment-cancel" />
            </View>
          )}
          <CommentBox
            value={draft}
            onChangeText={(text) => {
              setDraft(text);
              setPick(0);
            }}
            onKeyPress={onKeyPress}
            placeholder={replyName === null ? "Comment, or @ someone…" : `Reply to ${replyName}…`}
            label={replyName === null ? "New comment" : `Reply to ${replyName}`}
            canSend={canSend}
            onSend={() => void send()}
            onSubmit={onSubmit}
            size={phone ? touchType.ui : pointerType.ui}
            touch={touch}
            inputTestID="project-comment-input"
            sendTestID="project-comment-send"
            inputRef={box}
          />
          <MentionPicks
            rows={shown}
            none={typing !== null && known && /[\w-]$/.test(typing.query) ? noMatch(typing.query) : null}
            active={pick}
            onPick={pickRow}
            faceOf={faceOf}
            touch={phone}
            testID="project-comment-mentions"
            rowTestID={(row) => `project-comment-mention-${row.pick}`}
          />
        </View>
      ) : null}
      {writable && owners.length === 0 && !/(^|\s)@[A-Za-z0-9]/.test(draft) ? (
        <Text variant="treeMeta" style={styles.warn} testID="project-comment-no-owner">
          No owner: a comment here reaches nobody unless you @mention someone
        </Text>
      ) : writable && replyThread === null && shown.length === 0 && untagged(draft) ? (
        <Text variant="treeMeta" style={styles.untagged} testID="project-comment-untagged">
          {NO_ONE_TAGGED}
        </Text>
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
    foot: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: space.x3 },
    resolvedBlock: { gap: space.x2, paddingTop: space.x2 },
    composer: { gap: space.x2, paddingTop: space.x3 },
    replyLine: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    untagged: { color: colors.chromeMuted, paddingTop: space.x2 },
    act: { minWidth: layout.minTouchTarget, lineHeight: layout.minTouchTarget, paddingVertical: 0 },
    warn: { color: colors.warnText, paddingTop: space.x2 },
    problem: { color: colors.critText },
  });
