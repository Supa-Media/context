import { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, TextInput, View, useWindowDimensions } from "react-native";
import { Icon, type IconName } from "../../design/components/Icon";
import { Text } from "../../design/components/Text";
import { TouchSlop } from "../../design/components/TouchSlop";
import { useFieldFont } from "../../design/fieldFont";
import { fonts, layout, pointerType, radii, space, texChatType } from "../../design/tokens";
import { useColors, useScheme, useThemedStyles, type Colors } from "../../design/theme";
import { useHoverTitle } from "../../design/useHoverTitle";
import { MAX_ATTACHMENTS, MAX_FILE_BYTES, MAX_TEXT } from "./appChatGateway";
import type { PickedFile } from "./appChatFiles";
import { TexChatFileChip } from "./TexChatFileChip";
import type { TexBox } from "./texHome";
import { TexPageKeys } from "./TexPageKeys";
import { useChatOnPage } from "./chatPage";
import { chatPlainText } from "./appChatMarkdown";
import { pageOnComputer } from "../../app/density";
import { densityFor } from "../../app/frame";
import { useComposerDictation } from "./useComposerDictation";
import type { DictationEngine } from "../../voice/engine";
import { isComposing } from "../../engine/composing";
import { chooseFiles } from "../../engine/chooseFiles";

/** What the reply bar names: who the row is from, and its first line of words. */
export interface ReplyTarget {
  id: string;
  who: "me" | "tex";
  text: string;
}

/** The row being edited: its id, and the words that go into the box. */
export interface EditTarget {
  id: string;
  text: string;
}

interface Picture {
  key: string;
  file: Blob;
  url: string | null;
}

let pictureSeq = 0;

/** One line of the box: 20.3 px of words and 5 px above and below. */
const INPUT_MIN = 31;
/** The tallest the box grows before it scrolls. */
const INPUT_MAX = 120;

/** An object URL for a picture the person picked, or `null` where this surface cannot make one. */
function previewOf(file: Blob): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  return URL.createObjectURL(file);
}

function pictureOf(file: Blob): Picture {
  pictureSeq += 1;
  return { key: `pic-${pictureSeq}`, file, url: previewOf(file) };
}

function forget(picture: Picture): void {
  if (picture.url !== null && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(picture.url);
  }
}

/** The first line of a row's words, cut short, for the reply bar. */
export function firstLine(text: string): string {
  const line = text.split("\n").find((part) => part.trim().length > 0) ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** What the picker offers: pictures, PDFs and the plain text formats. */
const PICK_ACCEPT = "image/*,application/pdf,.pdf,.txt,.md,.csv,.tsv,.json,.docx";
/**
 * The file names the route keeps (Tex's `worker/appFiles.ts`). A picker's accept list is only a hint, and one
 * file it would refuse fails the whole send, so anything else is left out here.
 */
const KEPT_FILE = /\.(?:pdf|txt|md|csv|tsv|json|docx)$/i;

/**
 * The box at the foot of the chat: words, up to `MAX_ATTACHMENTS` pictures and
 * files, the reply or edit it is about, and the send.
 *
 * Enter sends; Shift+Enter is a newline. It owns the draft and the pictures
 * and hands them to `onSend` whole. The hook decides whether it went.
 *
 * The round key is a microphone, not a send arrow (Dev2, 2026-11-21: "people
 * know that they could just click enter to send"): it dictates into the box.
 * A touch screen with words in the box shows the send arrow instead, since a
 * soft keyboard's return key is a newline here; so does a browser with no
 * speech engine, where a microphone could only fail.
 *
 * In `mode="stop"` with the box empty, the send key becomes a stop key that
 * calls `onStop` (Tex is working on a turn).
 */
export function TexChatComposer({
  sending,
  disabled,
  reply,
  edit,
  mode = "send",
  onCancelReply,
  onCancelEdit,
  onSend,
  onStop,
  onTyping,
  dictationEngine,
  placeholder = "Ask Tex, or tell it what to do",
  attach = true,
  picturesOnly = false,
  box,
}: {
  sending: boolean;
  disabled: boolean;
  reply: ReplyTarget | null;
  edit: EditTarget | null;
  /** `stop` shows the send key as a stop key while the box is empty. */
  mode?: "send" | "stop";
  onCancelReply: () => void;
  onCancelEdit: () => void;
  onSend: (text: string, pictures: Blob[], files: PickedFile[]) => void;
  /** Pressed in stop mode with an empty box. */
  onStop?: () => void;
  /** The person typed in the box: the chat warms the model's cache for their text (`useAppChat` `typing`). */
  onTyping?: () => void;
  /** Injected by tests. Defaults to this surface's speech engine. */
  dictationEngine?: DictationEngine;
  /** The box's empty words: Tex's own by default, "Message {Bot}" in a bot's chat. */
  placeholder?: string;
  /** False hides the paperclip: a bot's chat carries words only in v1 (SUPA-267 chat-ui-spec 3). */
  attach?: boolean;
  /** The attach key offers pictures only, and leaves any other file out (a bot's chat: SUPA-267, Dev 2026-12-20). */
  picturesOnly?: boolean;
  /** Where what is in the box is kept while it is off the screen (`texHome.tsx`); absent, it goes with the box. */
  box?: TexBox;
}) {
  const styles = useThemedStyles(makeStyles);
  const fieldFont = useFieldFont(pointerType.lede);
  const colors = useColors();
  const page = useChatOnPage();
  // An app has no document to choose a file with, so the phone's box there leaves the clip out rather than draw a dead one.
  const clips = attach && !(page && typeof document === "undefined");
  // The send and live-mic keys take the primary pair: Tex blue on paper, cream on the dark board. Never #8A9BF2.
  const primaryDark = useScheme() === "dark" ? styles.primaryDark : undefined;
  const [text, setText] = useState(box?.text ?? "");
  const [pictures, setPictures] = useState<Picture[]>(() => (box?.pictures ?? []).map(pictureOf));
  const [files, setFiles] = useState<PickedFile[]>(() => [...(box?.files ?? [])]);
  const [attachHover, setAttachHover] = useState(false);
  /*
    On a phone the box's own edge is the focus mark, as it is on every field (`Input.tsx`: the browser's ring would be a
    second frame inside it), and the two keys take a thumb past their edges (`TouchSlop`).
  */
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const [focused, setFocused] = useState(false);
  // The box grows with its words, one line to start (a web textarea is two rows tall by default), up to 120 px.
  const [inputHeight, setInputHeight] = useState(INPUT_MIN);
  const attachRef = useRef<View>(null);
  useHoverTitle(attachRef, picturesOnly ? "Attach a picture" : "Attach a picture or file");
  const picturesNow = useRef<Picture[]>([]);
  picturesNow.current = pictures;
  const textNow = useRef(text);
  textNow.current = text;
  const dictation = useComposerDictation({
    getText: () => textNow.current,
    setText: (update) => {
      textNow.current = update(textNow.current);
      setText(textNow.current);
    },
    draftKey: edit?.id ?? reply?.id,
    engine: dictationEngine,
  });

  // An edit puts its row's words in the box; leaving the edit empties it.
  const editId = edit?.id ?? null;
  const editText = edit?.text ?? "";
  // An edit left open comes back with its words as they were left.
  const editWas = useRef(box?.edit?.id ?? null);
  useEffect(() => {
    if (editWas.current === editId) return;
    editWas.current = editId;
    setText(editText);
    setPictures((old) => {
      old.forEach(forget);
      return [];
    });
    setFiles([]);
    // Keyed on the row, not its words: typing does not reset the box.
  }, [editId]);

  useEffect(() => {
    if (box !== undefined) Object.assign(box, { text, files, pictures: pictures.map((picture) => picture.file) });
  }, [box, text, pictures, files]);

  // Object URLs are released when the composer goes.
  useEffect(
    () => () => {
      picturesNow.current.forEach(forget);
    },
    [],
  );

  const editing = edit !== null;
  const room = Math.max(0, MAX_ATTACHMENTS - pictures.length - files.length);
  const hasWords = text.trim().length > 0;
  const hasPictures = pictures.length > 0;
  const hasFiles = files.length > 0;
  const hasAttachments = hasPictures || hasFiles;
  const canSend = !disabled && !sending && (editing ? hasWords : hasWords || hasAttachments) && text.trim().length <= MAX_TEXT;
  const stopping = mode === "stop" && !editing && !hasWords && !hasAttachments;
  // The microphone stands in for send unless it cannot listen, or a touch screen needs a way to send its words or a picture.
  const micKey = !stopping && !editing && dictation.available && (dictation.live || !(hasWords || hasAttachments) || pageOnComputer());
  const buttonEnabled = stopping || (micKey ? !disabled : canSend);

  const submit = () => {
    if (dictation.settleBeforeSend(() => submitReady())) return;
    submitReady();
  };
  const submitReady = () => {
    const words = textNow.current.trim();
    if (disabled || sending || words.length > MAX_TEXT || (!words && (editing || !hasAttachments))) return;
    dictation.close();
    onSend(words, editing ? [] : pictures.map((picture) => picture.file), editing ? [] : files);
    if (!editing) {
      pictures.forEach(forget);
      setPictures([]);
      setFiles([]);
    }
    setText("");
  };

  const press = () => {
    if (stopping) {
      onStop?.();
      return;
    }
    if (micKey) {
      dictation.toggle();
      return;
    }
    submit();
  };

  /**
   * Takes what the picker gave, in order, while the room lasts: a picture into the pictures, any other file into the
   * files. A file over `MAX_FILE_BYTES` is left out; the hook would refuse it too.
   */
  const addPicked = (picked: PickedFile[]) => {
    let left = room;
    const nextPictures: Picture[] = [];
    const nextFiles: PickedFile[] = [];
    for (const file of picked) {
      if (left <= 0) break;
      if (file.type.startsWith("image/")) {
        nextPictures.push(pictureOf(file));
        left -= 1;
      } else if (!picturesOnly && file.size <= MAX_FILE_BYTES && KEPT_FILE.test(file.name)) {
        nextFiles.push(file);
        left -= 1;
      }
    }
    if (nextPictures.length > 0) setPictures((old) => [...old, ...nextPictures]);
    if (nextFiles.length > 0) setFiles((old) => [...old, ...nextFiles]);
  };

  const removeFile = (index: number) => {
    setFiles((old) => old.filter((_, at) => at !== index));
  };

  const removePicture = (key: string) => {
    setPictures((old) => {
      const gone = old.find((picture) => picture.key === key);
      if (gone !== undefined) forget(gone);
      return old.filter((picture) => picture.key !== key);
    });
  };

  const replying = reply !== null;
  const attached = replying || editing;

  return (
    <View style={[styles.composer, page && styles.composerPage]} testID="tex-composer">
      {dictation.phone?.sheet}
      {hasAttachments ? (
        <View style={styles.thumbs} testID="tex-thumbs">
          {pictures.map((picture, index) => (
            <View key={picture.key} style={styles.thumb}>
              {picture.url !== null ? (
                <Image source={{ uri: picture.url }} style={styles.thumbImage} resizeMode="cover" accessibilityLabel={`Picture ${index + 1}`} />
              ) : (
                <View style={[styles.thumbImage, styles.thumbPlaceholder]} />
              )}
              <Pressable
                onPress={() => removePicture(picture.key)}
                accessibilityRole="button"
                accessibilityLabel={`Remove picture ${index + 1}`}
                style={styles.thumbRemove}
                testID={`tex-remove-${index}`}
              >
                {/* On a chip of its own, so it shows on any picture, light or dark (bot chat review, 2026-12-20). */}
                <View style={styles.thumbRemoveChip}>
                  <Icon name="close" size={12} />
                </View>
              </Pressable>
            </View>
          ))}
          {files.map((file, index) => (
            <TexChatFileChip
              key={`file-${index}`}
              testID={`tex-picked-file-${index}`}
              name={file.name}
              onRemove={() => removeFile(index)}
              removeLabel={`Remove ${file.name}`}
              removeTestID={`tex-remove-file-${index}`}
            />
          ))}
        </View>
      ) : null}

      {reply !== null ? (
        <Chip
          testID="tex-reply-bar"
          icon="reply"
          label={`${reply.who === "me" ? "Replying to yourself" : "Replying to Tex"}: ${firstLine(chatPlainText(reply.text)) || "a message"}`}
          cancelLabel="Cancel reply"
          cancelTestID="tex-reply-cancel"
          onCancel={onCancelReply}
          styles={styles}
        />
      ) : null}

      {editing ? (
        <Chip
          testID="tex-edit-bar"
          icon="pencil"
          label="Editing your text"
          cancelLabel="Cancel edit"
          cancelTestID="tex-edit-cancel"
          onCancel={onCancelEdit}
          styles={styles}
        />
      ) : null}

      {dictation.live || dictation.error !== null ? (
        <Text variant="meta" style={styles.listening} numberOfLines={2} testID="tex-dictation-line">
          {dictation.error ?? (dictation.interim !== "" ? dictation.interim : "Listening…")}
        </Text>
      ) : null}

      <View style={[styles.box, page && styles.boxPage, page && (editing || !clips) && styles.boxPageBare, attached && styles.boxAttached, phone && focused && (page ? styles.boxPageFocused : styles.boxFocused)]}>
        {editing || !clips ? null : (
          <Pressable
            ref={attachRef}
            onPress={() => chooseFiles({ accept: picturesOnly ? "image/*" : PICK_ACCEPT, multiple: true }, addPicked)}
            onHoverIn={() => setAttachHover(true)}
            onHoverOut={() => setAttachHover(false)}
            disabled={room === 0 || disabled}
            accessibilityRole="button"
            accessibilityLabel={picturesOnly ? "Attach a picture" : "Attach"}
            style={[styles.iconButton, page && styles.keyPage, attachHover && room > 0 && styles.iconButtonHover, (room === 0 || disabled) && styles.disabled]}
            testID="tex-picture"
          >
            <TouchSlop y={KEY_SLOP} x={KEY_SLOP} />
            {page ? <Icon name="attach" size={20} color={colors.muted} /> : <Icon name="attach" size={17} />}
          </Pressable>
        )}
        <TextInput
          value={text}
          onChangeText={(next) => {
            textNow.current = next;
            setText(next);
            if (dictation.error !== null) dictation.dismiss();
            if (next.trim() !== "") onTyping?.();
          }}
          placeholder={placeholder}
          placeholderTextColor={colors.muted}
          multiline
          numberOfLines={1}
          onContentSizeChange={(event) => {
            const grown = Math.ceil(event.nativeEvent.contentSize.height);
            setInputHeight(Math.min(INPUT_MAX, Math.max(INPUT_MIN, grown)));
          }}
          editable={!disabled}
          onKeyPress={(event) => {
            const native = event.nativeEvent as { key?: string; shiftKey?: boolean; preventDefault?: () => void };
            if (native.key === "Enter" && native.shiftKey !== true && !isComposing(native)) {
              native.preventDefault?.();
              submit();
            }
          }}
          accessibilityLabel="Message to Tex"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, phone && styles.inputPhone, page && styles.inputPage, fieldFont, { height: text === "" ? INPUT_MIN : inputHeight }]}
          testID="tex-input"
        />
        {page ? (
          <TexPageKeys
            mic={dictation.available && !editing ? { live: dictation.live, disabled, onPress: dictation.toggle } : null}
            send={{ stops: stopping, label: stopping ? "Stop Tex" : editing ? "Save edit" : "Send", enabled: stopping || canSend, onPress: stopping ? () => onStop?.() : submit }}
          />
        ) : (
          <Pressable
            onPress={press}
            disabled={!buttonEnabled}
            accessibilityRole="button"
            accessibilityLabel={stopping ? "Stop Tex" : micKey ? (dictation.live ? "Stop dictating" : "Dictate") : editing ? "Save edit" : "Send"}
            accessibilityState={{ disabled: !buttonEnabled }}
            style={({ pressed }) => [
              stopping ? styles.stop : micKey ? (dictation.live ? [styles.micLive, primaryDark] : styles.mic) : [styles.send, primaryDark],
              !buttonEnabled && styles.sendDisabled,
              pressed && buttonEnabled && styles.pressed,
            ]}
            testID="tex-send"
          >
            <TouchSlop y={KEY_SLOP} x={KEY_SLOP} />
            {stopping ? (
              <Icon name="stop" size={20} color={colors.ground} />
            ) : micKey ? (
              <Icon name="mic" size={17} color={dictation.live ? colors.ink : colors.accent} />
            ) : (
              <Icon name="arrowUp" size={16} color={colors.ink} />
            )}
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** What a key of 32 needs each side to be a thumb's 44 (pt). */
const KEY_SLOP = 6;

/** The chip on the top of the box: what the box is about, and a close key. */
function Chip({
  testID,
  icon,
  label,
  cancelLabel,
  cancelTestID,
  onCancel,
  styles,
}: {
  testID: string;
  icon: IconName;
  label: string;
  cancelLabel: string;
  cancelTestID: string;
  onCancel: () => void;
  styles: Styles;
}) {
  return (
    <View style={styles.chip} testID={testID}>
      <Icon name={icon} size={13} />
      <Text variant="meta" style={styles.chipText} numberOfLines={1}>
        {label}
      </Text>
      <Pressable onPress={onCancel} accessibilityRole="button" accessibilityLabel={cancelLabel} style={styles.close} testID={cancelTestID}>
        <Icon name="close" size={13} />
      </Pressable>
    </View>
  );
}

type Styles = ReturnType<typeof makeStyles>;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    composer: { paddingTop: 8, paddingHorizontal: 12, paddingBottom: 12 },
    thumbs: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2, marginBottom: 8 },
    thumb: { width: 56, height: 56 },
    thumbImage: { width: 56, height: 56, borderRadius: radii.xs, backgroundColor: colors.chrome },
    thumbPlaceholder: { backgroundColor: colors.chromePressed },
    thumbRemove: {
      position: "absolute",
      top: -12,
      right: -12,
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    thumbRemoveChip: {
      width: 22,
      height: 22,
      borderRadius: radii.pill,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.ground,
      alignItems: "center",
      justifyContent: "center",
    },
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 6,
      paddingLeft: 10,
      paddingRight: 4,
      borderWidth: 1,
      borderBottomWidth: 0,
      borderColor: colors.line,
      borderTopLeftRadius: radii.card,
      borderTopRightRadius: radii.card,
      backgroundColor: colors.surface3,
    },
    chipText: { flex: 1, minWidth: 0, fontSize: texChatType.small, color: colors.muted },
    close: {
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.control,
    },
    box: {
      flexDirection: "row",
      alignItems: "flex-end",
      gap: 6,
      paddingTop: 6,
      paddingBottom: 6,
      paddingLeft: 10,
      paddingRight: 6,
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.tile,
      backgroundColor: colors.ground,
    },
    /** On a phone's page: a round box on the page's own paper, one hairline, and nothing under it. */
    composerPage: { paddingTop: 6, paddingHorizontal: space.x4, paddingBottom: 0 },
    boxPage: { alignItems: "flex-end", gap: 0, minHeight: layout.phoneAskBox, paddingTop: 3, paddingBottom: 3, paddingLeft: 3, paddingRight: 3, borderColor: colors.lineStrong, borderRadius: layout.phoneAskBox / 2, backgroundColor: colors.surface },
    boxPageBare: { paddingLeft: space.x4 },
    keyPage: { width: 40, height: 44 },
    inputPage: { alignSelf: "center", fontFamily: fonts.body },
    boxPageFocused: { borderColor: colors.muted },
    boxAttached: { borderTopLeftRadius: 0, borderTopRightRadius: 0 },
    boxFocused: { borderColor: colors.accent },
    inputPhone: { outlineStyle: "none" } as never,
    iconButton: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.tile,
    },
    iconButtonHover: { backgroundColor: colors.surface3 },
    input: {
      flex: 1,
      minWidth: 0,
      maxHeight: 120,
      paddingVertical: 5,
      borderWidth: 0,
      backgroundColor: "transparent",
      color: colors.text,
      fontSize: texChatType.composer,
      lineHeight: 20.3,
      textAlignVertical: "top",
    },
    send: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.tile,
      backgroundColor: colors.accent,
    },
    stop: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.tile,
      backgroundColor: colors.text,
    },
    mic: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.tile,
    },
    micLive: {
      width: 32,
      height: 32,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: radii.tile,
      backgroundColor: colors.accent,
    },
    primaryDark: { backgroundColor: colors.white },
    listening: { color: colors.muted, fontSize: texChatType.small, paddingHorizontal: 4, paddingBottom: 6 },
    sendDisabled: { opacity: 0.35 },
    pressed: { transform: [{ scale: 0.9 }] },
    disabled: { opacity: 0.45 },
  });
