/**
 * The area panel's Mail: the area's open threads across its `mail/` folder,
 * asks waiting longest first, then notes and answered ones, each with where it
 * stands (`projects/mail-threading`, draft 3 §3; closed ones are left to Agent
 * Mail), and a box to start
 * your own with whoever holds the area (the owner, 2026-11-25: "when people
 * look in areas, they are able to sort of dialogue with that grokbot, like
 * send it mail and it be able to send mail back"). A conversation opens as its
 * note, whose own mail box answers in place.
 */

import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { FieldButton } from "../../../../design/components/FieldButton";
import { Icon } from "../../../../design/components/Icon";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { agoLabel } from "../../mail/model";
import { OwnerFace, type Face } from "../Glyphs";
import { titleOf } from "@context/shared/src/texShared/mailThreads.cjs";
import { ThreadState } from "../../../mail/page/ThreadState";
import { stateWords } from "../../../mail/page/threads";
import { areaThreadsOf, firstMailNote, senderNote, threadOf, type AreaThread, type Thread } from "../areaMail";
import { cardSlug } from "../cards";
import { positionWords } from "../../../mail/page/positionNames";

/** Threads the panel lists before "Show more" (a 300-point panel; the area's full list is in Agent Mail). */
export const THREAD_ROWS = 5;
/** Threads quiet longer than this, from mail before threads, count in an area's view but aren't drawn here. */
export const LEGACY_MS = 14 * 24 * 60 * 60 * 1000;

/** What the panel needs to show and start an area's mail. */
export interface PanelMailTools {
  /** The area's mail notes (`mailNotesOf`). */
  notesIn: (area: string) => readonly string[];
  /** A note's text at the reader's clearance; absent where nothing can be read. */
  read?: (path: string) => Promise<{ text: string; encrypted: boolean } | null>;
  /** Writes a new note, refused when one is there; absent where the reader may not write. */
  create?: (path: string, text: string) => Promise<unknown>;
  /** The reader's own `@handle`, who a new conversation is from. */
  me?: string;
  /** Opens a note. */
  open: (path: string) => void;
  /** A sender's face, for a bot (its logo, where its card names one); null draws the mail mark. */
  faceOf?: (sender: string) => Face | null;
}

/** Why a message can't be mail, for the person writing it: the mail format's own reasons are written for bots. */
function refusal(reason: string): string {
  return /too long/.test(reason) ? "That's too long. Keep it under 4,000 characters." : "That can't be sent the way it is written. Change the first words and try again.";
}

/** Each conversation's count and newest message, read once per path and text change. */
function useThreads(paths: readonly string[], read: PanelMailTools["read"]): ReadonlyMap<string, Thread> {
  const [threads, setThreads] = useState<ReadonlyMap<string, Thread>>(new Map());
  const key = paths.join("\n");
  useEffect(() => {
    if (read === undefined || paths.length === 0) return;
    let live = true;
    void Promise.all(paths.map(async (path) => [path, await read(path).catch(() => null)] as const)).then((found) => {
      if (!live) return;
      const next = new Map<string, Thread>();
      for (const [path, body] of found) if (body !== null && !body.encrypted) next.set(path, threadOf(body.text));
      setThreads(next);
    });
    return () => {
      live = false;
    };
    // `key` stands for `paths`, whose array is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read]);
  return threads;
}

export function PanelMail({ area, holder, label, tools }: { area: string; holder: string | null; label: (owner: string) => string; tools: PanelMailTools }) {
  const styles = useThemedStyles(makeStyles);
  const paths = tools.notesIn(area);
  const threads = useThreads(paths, tools.read);
  const mine = tools.me === undefined ? null : senderNote(area, tools.me);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const hasMine = mine !== null && (paths.includes(mine) || sent === mine);
  const canStart = holder !== null && mine !== null && tools.create !== undefined && tools.me !== undefined && !hasMine;

  const start = async () => {
    if (!canStart || holder === null || mine === null || tools.me === undefined || tools.create === undefined) return;
    if (text.trim() === "") return setProblem("Write a message first.");
    const note = firstMailNote(label(holder), tools.me, text);
    if ("error" in note) return setProblem(refusal(note.error));
    try {
      await tools.create(mine, note.text);
      setText("");
      setProblem(null);
      setSent(mine);
    } catch {
      setProblem("That didn't send. Try again.");
    }
  };

  const listed = useMemo(() => {
    const { waiting, rest } = areaThreadsOf(threads);
    // Mail from before threads can hold hundreds of open asks; older than two weeks they count, but aren't drawn.
    const recent = (thread: AreaThread) => Date.now() - (Date.parse(thread.lastAt) || 0) < LEGACY_MS;
    return [...waiting, ...rest].filter(recent);
  }, [threads]);
  const [shown, setShown] = useState(THREAD_ROWS);
  const name = (mailName: string) => (tools.me !== undefined && cardSlug(mailName) === cardSlug(tools.me) ? "you" : (positionWords(mailName) ?? mailName));

  return (
    <View style={styles.mail} testID="area-panel-mail">
      {paths.length === 0 && sent === null ? <Text variant="treeMeta" style={styles.muted}>No mail yet.</Text> : null}
      {paths.length > 0 && threads.size > 0 && listed.length === 0 ? <Text variant="treeMeta" style={styles.muted}>No open threads: nothing waits on anyone here.</Text> : null}
      {listed.slice(0, shown).map((thread) => {
        const face = tools.faceOf?.(thread.from) ?? null;
        return (
          <Pressable
            key={`${thread.path}|${thread.at}`}
            onPress={() => tools.open(thread.path)}
            role="link"
            accessibilityLabel={`${titleOf(thread)}, from ${thread.from}`}
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.thread, hovered && styles.hover]}
            testID={`area-panel-thread-${thread.id}`}
          >
            {face === null ? <Icon name="mail" size={16} /> : <OwnerFace face={face} size={16} />}
            <View style={styles.threadText}>
              <Text variant="tree" numberOfLines={1}>{titleOf(thread)}</Text>
              <ThreadState state={stateWords(thread, name)} lead={name(thread.from)} />
            </View>
            <Text variant="treeMeta" numberOfLines={1} style={styles.when}>{agoLabel(thread.lastAt)}</Text>
          </Pressable>
        );
      })}
      {listed.length > shown ? (
        <Pressable onPress={() => setShown(shown + THREAD_ROWS)} role="button" style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.thread, hovered && styles.hover]} testID="area-panel-mail-more">
          <Text variant="treeMeta" style={styles.muted}>{`Show ${Math.min(THREAD_ROWS, listed.length - shown)} more of ${listed.length - shown}`}</Text>
        </Pressable>
      ) : null}
      {canStart && holder !== null ? (
        <View style={styles.write}>
          <TextField
            label={`Write to ${label(holder)}`}
            labelHidden
            size="sm"
            value={text}
            onChangeText={(next) => {
              setText(next);
              setProblem(null);
            }}
            onSubmitEditing={() => void start()}
            placeholder={`Write to ${label(holder)}…`}
            containerStyle={styles.input}
            {...(problem === null ? {} : { error: problem })}
            testID="area-panel-mail-input"
          />
          <FieldButton label="Send" kind="primary" size="sm" onPress={() => void start()} testID="area-panel-mail-send" />
        </View>
      ) : null}
      {sent === null ? null : <Text variant="treeMeta" style={styles.muted} testID="area-panel-mail-sent">Sent. Open the conversation to read the answer and reply.</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    mail: { gap: space.x1 },
    muted: { color: colors.muted },
    when: { color: colors.muted, flexShrink: 0 },
    thread: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 34, paddingHorizontal: space.x1, marginHorizontal: -space.x1, borderRadius: radii.sm },
    hover: { backgroundColor: colors.chipFill },
    threadText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    write: { flexDirection: "row", alignItems: "flex-start", gap: space.x2, marginTop: space.x1 },
    input: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
  });
