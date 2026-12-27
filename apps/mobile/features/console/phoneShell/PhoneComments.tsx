import { useEffect, useMemo, useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import type { CommentThread } from "@context/shared/src/comments.cjs";
import { Button } from "../../design/components/Button";
import { TextField } from "../../design/components/Input";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { fonts, layout, radii, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { PersonFace } from "../faces/PersonFace";
import { BotAvatar } from "../faces/BotAvatar";
import { askLine, mayResolve } from "../files/comments/askState";
import { keepFocus } from "../agentMail/parts/keepFocus";
import { isPerson, messages, quoteLabel, whenLabel } from "../files/comments/model";

/** The open note's comments: the words each is about, what was said, Reply and Resolve. */
export function PhoneComments({
  threads,
  wanted,
  me,
  moderator,
  onReply,
  onResolve,
}: {
  threads: readonly CommentThread[];
  /** The thread whose words were pressed in the note: brought to the top. */
  wanted: string | null;
  /** The reader as they sign, and whether they own the workspace: who may resolve what (`mayResolve`). */
  me: string | null;
  moderator: boolean;
  /** Why not, or `null`. Absent for somebody who may only read. */
  onReply?: (thread: string, body: string) => string | null;
  onResolve?: (thread: string) => string | null;
}) {
  const styles = useThemedStyles(makeStyles);
  const list = useRef<ScrollView>(null);
  const boxes = useRef(new Map<string, { top: number; height: number }>());
  // What of the list can be seen: how tall, and how far down it is scrolled.
  const seen = useRef({ height: 0, y: 0 });
  // One reply at a time, so one Send on the page; what was typed in another is kept for when it is opened again.
  const [replying, setReplying] = useState<string | null>(null);
  const open = useRef(replying);
  open.current = replying;
  useEffect(() => {
    const top = wanted === null ? undefined : boxes.current.get(wanted)?.top;
    if (top !== undefined) list.current?.scrollTo({ y: Math.max(0, top - space.x2), animated: false });
  }, [wanted]);
  // The thread being replied to is kept whole above the foot of the list, which a keyboard raises: its box and its Send.
  const keepReply = () => {
    const box = open.current === null ? undefined : boxes.current.get(open.current);
    if (box === undefined || seen.current.height === 0) return;
    const short = box.top + box.height + space.x3 - (seen.current.y + seen.current.height);
    if (short > 0) list.current?.scrollTo({ y: seen.current.y + short, animated: false });
  };
  return (
    <ScrollView
      ref={list}
      style={styles.root}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      onLayout={(event) => {
        seen.current.height = event.nativeEvent.layout.height;
        keepReply();
      }}
      onScroll={(event) => {
        seen.current.y = event.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={16}
      testID="phone-comments"
    >
      {threads.length === 0 ? <Text style={styles.none}>No comments yet. Select words in the note to leave one.</Text> : null}
      {threads.map((thread, at) => (
        <View
          key={thread.id}
          onLayout={(event) => {
            boxes.current.set(thread.id, { top: event.nativeEvent.layout.y, height: event.nativeEvent.layout.height });
            if (thread.id === open.current) keepReply();
          }}
        >
          <Thread thread={thread} next={(threads[at + 1] ?? threads[at - 1])?.id ?? null} waits={askLine(thread, me)} onReply={onReply} onResolve={mayResolve(thread, me, moderator) ? onResolve : undefined} replying={replying === thread.id} onReplying={(on) => setReplying(on ? thread.id : null)} />
        </View>
      ))}
    </ScrollView>
  );
}

function Thread({
  thread,
  next,
  waits,
  onReply,
  onResolve,
  replying,
  onReplying,
}: {
  thread: CommentThread;
  /** The thread after it, or before it when it is the last, where the keyboard goes once it is resolved; null for the only one. */
  next: string | null;
  /** What it waits on, in words, or null. */
  waits: string | null;
  onReply?: (thread: string, body: string) => string | null;
  onResolve?: (thread: string) => string | null;
  replying: boolean;
  onReplying: (on: boolean) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const [reply, setReply] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const said = useMemo(() => messages(thread), [thread]);
  /** The box goes, and the keyboard with it, back to the key that opened it. */
  const stop = () => {
    onReplying(false);
    keepFocus(`phone-reply-${thread.id}`);
  };
  const resolve = () => {
    const why = onResolve?.(thread.id) ?? null;
    setProblem(why);
    if (why === null) keepFocus(`phone-reply-${next}`, "phone-tools-pane-comments");
  };
  const send = () => {
    const body = reply.trim();
    if (body === "") return;
    const why = onReply?.(thread.id, body) ?? null;
    setProblem(why);
    if (why !== null) return;
    setReply("");
    stop();
  };
  return (
    <View style={styles.card} testID={`phone-comment-${thread.id}`}>
      {thread.quote === "" ? null : (
        <View style={styles.quote}>
          <Text style={styles.quoted}>{quoteLabel(thread.quote, 120)}</Text>
        </View>
      )}
      {said.map((event, at) => (
        <View key={`${event.at}-${at}`} style={styles.message}>
          <View style={styles.who}>
            {isPerson(event.author) ? <PersonFace name={event.author} size={24} /> : <BotAvatar bot={{ name: event.author, src: null }} size={24} />}
            <Text style={styles.name} numberOfLines={1}>
              {event.author}
            </Text>
            <Text style={styles.when}>{whenLabel(event.at)}</Text>
          </View>
          <Text style={styles.words}>{event.text}</Text>
        </View>
      ))}
      {waits === null ? null : <Text style={styles.waits}>{waits}</Text>}
      {!replying ? (
        <View style={[styles.acts, styles.links]}>
          {onReply === undefined ? null : <TextLink label="Reply" onPress={() => onReplying(true)} style={styles.act} testID={`phone-reply-${thread.id}`} />}
          {onResolve === undefined ? null : <TextLink label="Resolve" onPress={resolve} style={styles.act} testID={`phone-resolve-${thread.id}`} />}
        </View>
      ) : (
        <View style={styles.reply}>
          <TextField label="Reply" labelHidden value={reply} onChangeText={setReply} placeholder="Reply" multiline autoFocus onKeyPress={(event) => event.nativeEvent.key === "Escape" && stop()} testID={`phone-reply-box-${thread.id}`} />
          <View style={styles.acts}>
            <Button kind="primary" size="lg" label="Send" disabled={reply.trim() === ""} onPress={send} testID={`phone-reply-send-${thread.id}`} />
            <Button kind="quiet" size="lg" label="Cancel" onPress={stop} />
          </View>
        </View>
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1 },
    content: { padding: space.x4, gap: space.x3 },
    none: { color: colors.muted, paddingTop: space.x4, textAlign: "center" },
    card: { gap: space.x3, padding: space.x3, borderRadius: radii.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, backgroundColor: colors.surface },
    quote: { borderLeftWidth: 2, borderLeftColor: colors.warn, paddingLeft: space.x3 },
    quoted: { fontFamily: fonts.reading, fontSize: touchType.ui, lineHeight: 24, color: colors.text2 },
    message: { gap: space.x1 },
    who: { flexDirection: "row", alignItems: "center", gap: space.x2 },
    name: { flexShrink: 1, fontFamily: fonts.body, fontSize: touchType.meta, fontWeight: "600", color: colors.text },
    when: { fontFamily: fonts.body, fontSize: touchType.meta, color: colors.muted },
    words: { fontFamily: fonts.body, fontSize: touchType.ui, lineHeight: 23, color: colors.text },
    waits: { fontFamily: fonts.body, fontSize: touchType.meta, color: colors.muted },
    acts: { flexDirection: "row", gap: space.x5 },
    // The words are a finger tall; the air round them is the card's own, not that and the card's as well.
    links: { marginVertical: -space.x2 },
    act: { minWidth: layout.minTouchTarget, color: colors.text, fontSize: touchType.ui, lineHeight: layout.minTouchTarget, fontWeight: "600" },
    reply: { gap: space.x2 },
    problem: { color: colors.crit },
  });
