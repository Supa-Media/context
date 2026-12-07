/**
 * One message as Agent Mail draws it, Slack style (Dev2, 2026-11-26): left-aligned under a header with the sender's
 * face, name and time, a run from one sender under one header, a line between days. Under it, whatever its place adds:
 * its thread's replies, the ask it is waiting on, who has read it.
 */

import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { radii, space } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { agoLabel } from "../files/mail/model";
import type { FaceOf } from "./useBotFaces";
import { clockLabel, isMe, nameOf } from "./model";
import { repliesWord, type PlacedMessage } from "./threads";
import { splitApp } from "@context/shared/src/mail.cjs";
import { isAppName } from "../faces/botIdentity";

/**
 * `Claude Code · @seyi` as a line's header says it: "@seyi", whose connection wrote it. Never the app (Seyi,
 * 2026-12-05: the app a line came through never names who wrote it); an app signed alone says nothing.
 */
export function appWords(signed: string | null | undefined): string | null {
  const { app, owner } = splitApp(signed ?? null);
  if (app === null) return null;
  return owner;
}

/**
 * The name a line's sender is shown by: its own (`nameOf`), except a sender named for the app it wrote from ("cursor",
 * "claude-code"), which is its person's own connection: "@seyi", else "An agent" (Seyi, 2026-12-05).
 */
export function senderWords(from: string, signed: string | null | undefined): string {
  const name = nameOf(from);
  if (!isAppName(name)) return name;
  return splitApp(signed ?? null).owner ?? "An agent";
}

/**
 * Whether a line is signed with its own sender's name: a bound bot signs as itself (`workhorse (Workhorse · @seyi)`,
 * `tools/notes/mail.js` `botAppFor`), so saying "@seyi's Workhorse" beside "Workhorse" would only repeat it.
 */
export function signsAsItself(from: string, signed: string | null | undefined): boolean {
  const { app } = splitApp(signed ?? null);
  if (app === null) return false;
  const slug = app.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug !== "" && (from === slug || from.startsWith(`${slug}-`));
}

export function MailMessage({
  message,
  header,
  day,
  me,
  faceOf,
  focused,
  onReply,
  onSender,
  children,
  testID = "mail-message",
}: {
  message: PlacedMessage;
  header: boolean;
  day: string | null;
  me: string | undefined;
  faceOf: FaceOf;
  /** The line a search found or a thread is open on: washed, so the eye lands on it. */
  focused?: boolean;
  /** Starts a thread on this message: offered on hover, and by a long press where there is no pointer. */
  onReply?: () => void;
  /** Shows everything this sender wrote: their name is a link to Agent Mail's search for `from:<name>`. */
  onSender?: (from: string) => void;
  children?: ReactNode;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View>
      {day !== null ? (
        <View style={styles.day} testID="mail-day">
          <View style={styles.dayRule} />
          <Text variant="treeMeta" style={styles.dayWord}>
            {day}
          </Text>
          <View style={styles.dayRule} />
        </View>
      ) : null}
      <Pressable
        onLongPress={onReply}
        style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [
          styles.message,
          header && styles.messageFirst,
          (focused === true || (hovered && onReply !== undefined)) && styles.focused,
        ]}
        testID={testID}
      >
        {({ hovered }: { hovered?: boolean; pressed: boolean }) => (
          <>
            <View style={styles.gutter}>{header ? <OwnerFace face={faceOf(message.from, message.app)} size={32} /> : null}</View>
            <View style={styles.body}>
              {header ? (
                <View style={styles.sender}>
                  {onSender !== undefined ? (
                    <Pressable
                      onPress={() => onSender(message.from)}
                      accessibilityRole="link"
                      accessibilityLabel={`All mail from ${nameOf(message.from)}`}
                      testID="mail-sender"
                    >
                      {({ hovered: over }: { hovered?: boolean; pressed: boolean }) => (
                        <Text variant="tree" style={[styles.name, over && styles.nameOver]}>
                          {isMe(message.from, me) ? "You" : senderWords(message.from, message.app)}
                        </Text>
                      )}
                    </Pressable>
                  ) : (
                    <Text variant="tree" style={styles.name}>
                      {isMe(message.from, me) ? "You" : senderWords(message.from, message.app)}
                    </Text>
                  )}
                  {message.app && appWords(message.app) !== null && !isAppName(nameOf(message.from)) && faceOf.isBot?.(message.from) !== true && !signsAsItself(message.from, message.app) ? (
                    <Text variant="treeMeta" style={styles.muted}>
                      {appWords(message.app)}
                    </Text>
                  ) : null}
                  <Text variant="treeMeta" style={styles.muted}>
                    {clockLabel(message.at)}
                    {message.to && message.to !== "everyone" ? ` · to ${nameOf(message.to)}` : ""}
                  </Text>
                </View>
              ) : null}
              {message.topic ? (
                <Text variant="tree" style={styles.topic} selectable testID="mail-topic">
                  {message.topic}
                </Text>
              ) : null}
              <Text variant="tree" style={[styles.words, isThreadLine(message) && styles.muted]} selectable>
                {wordsOf(message)}
              </Text>
              {children}
            </View>
            {hovered && onReply !== undefined ? (
              <Pressable
                onPress={onReply}
                accessibilityRole="button"
                accessibilityLabel="Reply in a thread"
                style={styles.replyKey}
                testID="mail-reply-in-thread"
              >
                <Text variant="treeMeta" style={styles.replyWord}>
                  Reply in thread
                </Text>
              </Pressable>
            ) : null}
          </>
        )}
      </Pressable>
    </View>
  );
}

/** An ack, a close or a new topic: a line about the thread rather than in it (`mail.cjs` `SILENT_KINDS`). */
const isThreadLine = (message: PlacedMessage) => message.mailKind === "ack" || message.mailKind === "close" || message.mailKind === "topic";

/**
 * A message's words as a person reads them: its topic is shown above it, so the `[topic: …]` it starts with is not
 * repeated; a close or a rename says what it did (`projects/mail-threading`).
 */
function wordsOf(message: PlacedMessage): string {
  if (message.mailKind === "close") return `Closed this thread: ${message.text}`;
  if (message.mailKind === "topic") return `Renamed this thread: ${message.text}`;
  return message.topic ? message.text.replace(/^\[topic: [^\]\n]*\] ?/, "") : message.text;
}

/** Under a message with replies: the repliers' faces, how many, and when the last came; opens the thread. */
export function RepliesLink({ replies, open, faceOf, onPress }: { replies: readonly PlacedMessage[]; open: boolean; faceOf: FaceOf; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const last = replies[replies.length - 1]!;
  const faces = [...new Map(replies.map((reply) => [reply.from, reply])).values()].slice(-3);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${repliesWord(replies.length)}, last ${agoLabel(last.at)}. Open the thread`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.replies, (hovered || open) && styles.repliesOn]}
      testID="mail-replies"
    >
      <View style={styles.replyFaces} aria-hidden>
        {faces.map((reply, at) => (
          <View key={reply.from} style={at === 0 ? undefined : styles.replyFaceBehind}>
            <OwnerFace face={faceOf(reply.from, reply.app)} size={20} />
          </View>
        ))}
      </View>
      <Text variant="treeMeta" style={styles.repliesWord}>
        {repliesWord(replies.length)}
      </Text>
      <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
        {`Last reply ${agoLabel(last.at)}`}
      </Text>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    day: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x4,
      paddingVertical: space.x2,
    },
    dayRule: {
      flexGrow: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.line,
    },
    dayWord: { color: colors.muted, fontWeight: "600" },
    message: {
      flexDirection: "row",
      gap: space.x3,
      paddingHorizontal: space.x4,
      paddingVertical: 2,
    },
    messageFirst: { paddingTop: space.x3 },
    focused: { backgroundColor: colors.rowSelected },
    gutter: { width: 32 },
    body: { flex: 1, minWidth: 0, maxWidth: 720, gap: 2 },
    sender: {
      flexDirection: "row",
      alignItems: "baseline",
      flexWrap: "wrap",
      gap: space.x2,
    },
    name: { fontWeight: "700" },
    nameOver: { textDecorationLine: "underline" },
    muted: { color: colors.muted },
    topic: { color: colors.text, fontWeight: "600" },
    words: { lineHeight: 21 },
    replies: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: space.x2,
      marginTop: space.x1,
      paddingVertical: 3,
      paddingLeft: 3,
      paddingRight: space.x2,
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: "transparent",
      maxWidth: "100%",
    },
    repliesOn: {
      borderColor: colors.line,
      backgroundColor: colors.cardSurface,
    },
    replyFaces: { flexDirection: "row" },
    replyFaceBehind: {
      marginLeft: -5,
      borderRadius: radii.sm,
      borderWidth: 1.5,
      borderColor: colors.pageSurface,
    },
    replyKey: {
      position: "absolute",
      top: 4,
      right: space.x4,
      paddingVertical: 2,
      paddingHorizontal: space.x2,
      borderRadius: radii.sm,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.cardSurface,
    },
    replyWord: { color: colors.text, fontWeight: "600" },
    repliesWord: { color: colors.accent, fontWeight: "700", flexShrink: 0 },
  });
