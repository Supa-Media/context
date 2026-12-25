/**
 * The box under a chat or a thread. A new thread takes a subject if one is given, and is named by how its message
 * starts if not; Send says when the message is missing and puts the cursor there. Enter sends with a keyboard; on a phone it is a new line.
 *
 * It also takes speech, and, where it is given a place to keep them (`attach`), pictures and files: picked, pasted or
 * dropped. Those and the quotes added from the messages sit over the words until it is sent, and `onSend` is handed
 * the whole message as one piece of Markdown (`data/compose.ts`).
 */

import { useContext, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { Busy } from "../../../design/components/Busy";
import { Button } from "../../../design/components/Button";
import { Icon } from "../../../design/components/Icon";
import { Menu } from "../../../design/components/Menu";
import { anchorFromEvent } from "../../../design/components/menuAnchor";
import type { Anchor } from "../../../design/components/popoverPlacement";
import { Text } from "../../../design/components/Text";
import { useFieldFont } from "../../../design/fieldFont";
import { layout, pointerType, radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useComposerDictation } from "../../../tex/chat/useComposerDictation";
import { FILE_SAY, MOST_FILES, takeFiles, type Picked } from "../data/attachments";
import { composed, NO_DRAFT, tooLong, topicOf, type Draft } from "../data/compose";
import { missing } from "../data/words";
import { FilesContext } from "./filesPort";
import { useMailLook } from "./look";
import { usePhoneSpeech } from "../../../voice/phone/usePhoneSpeech";
import { heardLine, MicKey, phoneBusyLine, phoneOverLine } from "./MicKey";
import { Shelf } from "./Shelf";
import { PictureShrinker } from "./PictureShrinker";
import { CAN_PICK, PICK_FROM, pickFiles, type PickSource } from "./pickFiles";
import { useTakesFiles } from "./useTakesFiles";
import { isComposing } from "../../../engine/composing";

export { NO_DRAFT, type Draft };

/** The words' box grows with them, to six lines. */
const TALLEST = 132;

export function Composer({
  draft,
  onDraft,
  subject,
  placeholder,
  label,
  note,
  focus = false,
  attach = false,
  taken = 0,
  onEscape,
  problem = null,
  onSend,
}: {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  /** This starts a thread, so it asks for a subject. */
  subject: boolean;
  placeholder: string;
  /** Whom it goes to, for a screen reader. */
  label: string;
  /** One quiet line under the box, such as who else gets it. */
  note?: string | null;
  /** It was just asked for, so the cursor starts in it. */
  focus?: boolean;
  /** It carries pictures, files and quotes as well as words. */
  attach?: boolean;
  /** How many times something was added to it from outside: each puts the cursor in it. */
  taken?: number;
  /** Escape puts it away, where something else opened it. */
  onEscape?: () => void;
  /** Why the words in it did not go the last time, where it was put away meanwhile. */
  problem?: string | null;
  /** Sends, its `words` the whole message; answers the problem in words, or null when it went. */
  onSend: (draft: Draft) => Promise<string | null>;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const fieldFont = useFieldFont(pointerType.lede);
  const subjectField = useRef<TextInput>(null);
  const wordsField = useRef<TextInput>(null);
  const [focused, setFocused] = useState(false);
  const [sending, setSending] = useState(false);
  const [say, setSay] = useState<string | null>(problem);
  const [grown, setGrown] = useState(0);
  const least = look.compact ? 44 : 32;
  const port = useContext(FilesContext);
  const { quotes = [], files = [] } = draft;
  const carries = quotes.length + files.length > 0;
  const empty = draft.words.trim() === "" && !carries && (!subject || draft.subject.trim() === "");
  /** The draft as it stands now, for what lands between two draws: speech, and files. */
  const latest = useRef(draft);
  latest.current = draft;
  const change = (next: Partial<Draft>) => {
    setSay(null);
    latest.current = { ...latest.current, ...next };
    onDraft(latest.current);
  };
  const phone = usePhoneSpeech();
  const dictation = useComposerDictation({ getText: () => latest.current.words, setText: (update) => change({ words: update(latest.current.words) }), engine: phone?.engine });
  const over = phone === null ? null : phoneOverLine(dictation, phone);
  const heard = phone === null ? heardLine(dictation) : (phoneBusyLine(phone) ?? over);
  // A screen reader may not read a line for appearing. Only what comes after the microphone closed: it would hear the rest.
  useEffect(() => {
    if (over !== null) phone?.announce(over);
    // Once per line, however often the box is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [over]);
  const now = phone?.now ?? null;
  /** While the phone listens Send types what was said; while it opens or types there is nothing to press for. */
  const idle = now === null ? empty : now !== "listening";
  const add = (picked: Picked[]) => {
    if (port === null) return;
    const had = latest.current.files ?? [];
    const taken = takeFiles(picked, had.length, port);
    if (taken.files.length > 0) change({ files: [...had, ...taken.files] });
    setSay(taken.say);
  };
  /** The phone app's attach key asks where from, in a menu that opens from it. */
  const [asking, setAsking] = useState<{ anchor: Anchor | undefined } | null>(null);
  const pick = (from: PickSource) => pickFiles(from, MOST_FILES - (latest.current.files ?? []).length, add, () => setSay(FILE_SAY.open));
  const takes = attach && port !== null && CAN_PICK && !sending;
  const box = useRef<View>(null);
  const held = useTakesFiles(box, takes ? add : null);
  /** Sends once every file is stored: one that is not would leave the message naming nothing. */
  const go = async (): Promise<string | null> => {
    await Promise.all(files.map((file) => file.settled));
    if (files.some((file) => file.state.is === "failed")) return "A file didn’t upload. Try it again, or remove it to send.";
    const whole = { ...draft, subject: subject ? topicOf(draft) : draft.subject, words: composed(draft) };
    const problem = tooLong(whole.words) ?? (await onSend(whole));
    if (problem === null) files.forEach((file) => file.release());
    return problem;
  };
  const send = async () => {
    if (sending) return;
    // In the phone app nothing said is on the page yet: it is typed first, to be read before it goes.
    if (now !== null) return now === "listening" ? dictation.toggle() : undefined;
    const lacks = missing({ subject: subject ? draft.subject : null, words: carries ? "carried" : draft.words });
    if (lacks !== null) {
      setSay(lacks.say === "" ? null : lacks.say);
      (lacks.field === "subject" ? subjectField : wordsField).current?.focus();
      return;
    }
    dictation.close();
    phone?.hush();
    setSending(true);
    setSay(null);
    const problem = await go();
    setSending(false);
    setSay(problem);
    if (!look.compact) wordsField.current?.focus();
  };
  useEffect(() => {
    if (taken > 0 && !look.compact) wordsField.current?.focus();
    // Only something being added moves the cursor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taken]);
  const marks = { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };
  return (
    <View style={styles.outer}>
      <View ref={box} style={[styles.box, focused && styles.boxOn, held && styles.boxOver]}>
        {subject ? (
          <TextInput
            ref={subjectField}
            value={draft.subject}
            onChangeText={(next) => change({ subject: next })}
            onSubmitEditing={() => wordsField.current?.focus()}
            submitBehavior="submit"
            returnKeyType="next"
            editable={!sending}
            accessibilityLabel="Subject"
            placeholder="Subject (optional)"
            placeholderTextColor={colors.muted}
            style={[styles.subject, look.compact && styles.subjectTouch, fieldFont]}
            {...marks}
            testID="agent-mail-subject"
          />
        ) : null}
        {carries ? (
          <Shelf
            quotes={quotes}
            files={files}
            locked={sending}
            onDropQuote={(id) => change({ quotes: quotes.filter((each) => each.id !== id) })}
            onDropFile={(id) => {
              files.find((each) => each.id === id)?.release();
              change({ files: files.filter((each) => each.id !== id) });
            }}
          />
        ) : null}
        <View style={[styles.line, look.compact && styles.lineTouch, takes && styles.lineKeyed]}>
          {attach && port !== null && CAN_PICK ? (
            <Button kind="icon" size={look.compact ? "lg" : "sm"} label="Attach pictures or files" disabled={sending} {...(PICK_FROM.length === 0 ? {} : { hasPopup: "menu" as const, expanded: asking !== null })} onPress={(event) => (PICK_FROM.length === 0 ? pick("files") : setAsking({ anchor: anchorFromEvent(event) }))} style={{ width: least, height: least, flexShrink: 0, alignSelf: "flex-end" }} icon={({ color }) => <Icon name="attach" size={look.icon} color={color} />} testID="agent-mail-attach" />
          ) : null}
          <TextInput
            ref={wordsField}
            value={draft.words}
            onChangeText={(next) => {
              if (dictation.error !== null) dictation.dismiss();
              phone?.hush();
              change({ words: next });
            }}
            multiline
            autoFocus={focus}
            editable={!sending}
            accessibilityLabel={label}
            placeholder={placeholder}
            placeholderTextColor={colors.muted}
            onContentSizeChange={(event) => setGrown(Math.ceil(event.nativeEvent.contentSize.height))}
            onKeyPress={(event) => {
              const key = event.nativeEvent as typeof event.nativeEvent & { shiftKey?: boolean };
              if (key.key === "Escape" && onEscape !== undefined && !isComposing(key)) {
                event.preventDefault();
                return onEscape();
              }
              // Enter that picks a word in an input method is not a send.
              if (look.compact || key.key !== "Enter" || key.shiftKey === true || isComposing(key)) return;
              event.preventDefault();
              void send();
            }}
            style={[styles.words, { paddingVertical: look.compact ? 11 : 5, height: draft.words === "" ? least : Math.min(TALLEST, Math.max(least, grown)) }, fieldFont]}
            {...marks}
            testID="agent-mail-words"
          />
          <MicKey dictation={dictation} now={now} side={least} onPress={() => (phone === null || dictation.live ? dictation.toggle() : phone.ask(dictation.toggle))} testID="agent-mail-mic" />
          <Pressable
            onPress={() => void send()}
            disabled={idle || sending}
            role="button"
            accessibilityLabel={sending ? "Sending" : "Send"}
            aria-disabled={idle || sending}
            aria-busy={sending}
            hitSlop={(layout.minTouchTarget - least) / 2}
            style={[styles.send, { width: least, height: least }, idle && styles.sendOff]}
            testID="agent-mail-send"
          >
            {sending ? <Busy color={colors.primaryLabel} /> : <Icon name="arrowUp" size={20} color={idle ? colors.muted : colors.primaryLabel} />}
          </Pressable>
        </View>
      </View>
      <PictureShrinker />
      {phone?.sheet}
      {asking === null ? null : <Menu<PickSource> items={[...PICK_FROM]} anchor={asking.anchor} onSelect={pick} onDismiss={() => setAsking(null)} />}
      {heard === null ? null : (
        <Text role="status" numberOfLines={2} style={styles.note} testID="agent-mail-heard">
          {heard}
        </Text>
      )}
      {say === null ? null : (
        <Text role="alert" style={[styles.note, styles.say]} testID="agent-mail-say">
          {say}
        </Text>
      )}
      {note == null ? null : <Text style={styles.note}>{note}</Text>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    outer: { flexShrink: 0 },
    box: { borderWidth: 1, borderColor: colors.lineStrong, borderRadius: radii.tile, backgroundColor: colors.surface },
    boxOn: { borderColor: colors.muted },
    // A file held over the thread: let go, and it lands here.
    boxOver: { borderColor: colors.accent, backgroundColor: colors.accentDim },
    subject: { height: 36, paddingHorizontal: space.x4, borderBottomWidth: 1, borderBottomColor: colors.line, fontSize: pointerType.lede, fontWeight: "600", color: colors.text, outlineStyle: "none" } as never,
    subjectTouch: { height: 48 },
    line: { flexDirection: "row", alignItems: "flex-end", gap: space.x1, padding: 5, paddingLeft: space.x4 },
    lineTouch: { padding: 3, paddingLeft: space.x4 },
    // The key at its start has its own room around the mark.
    lineKeyed: { gap: space.x1, paddingLeft: space.x1 },
    words: { flex: 1, minWidth: 0, fontSize: pointerType.lede, lineHeight: 22, color: colors.text, outlineStyle: "none" } as never,
    send: { alignItems: "center", justifyContent: "center", flexShrink: 0, borderRadius: radii.control, backgroundColor: colors.primaryFill },
    // At rest an outline with a quiet mark, filled once there is something to send: never a faded key.
    sendOff: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.lineStrong },
    note: { fontSize: pointerType.meta, lineHeight: 18, color: colors.muted, paddingTop: space.x2, paddingHorizontal: space.x4 },
    say: { color: colors.warnText },
  });
