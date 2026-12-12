/**
 * A thread beside its conversation, as Slack opens one (the boards Dev2 approved, 2026-11-28): the message it answers
 * at the top, then every reply, oldest first, opening at the newest, and a box that replies in the thread. On a wide
 * page it is a column to the right; on a phone it takes the screen, with a way back to the conversation.
 */

import { useCallback, useEffect, useRef } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space, touchType } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { MailComposer } from "./MailComposer";
import { MailMessage } from "./MailMessage";
import { messageLines } from "./model";
import { messageKey, repliesWord, type PlacedMessage } from "./threads";
import type { FaceOf } from "./useBotFaces";

/** The thread column's width on a wide page. */
export const THREAD_PANEL = 380;

export function ThreadPanel({
  root,
  replies,
  title,
  me,
  faceOf,
  canWrite,
  closed,
  readers,
  focus,
  bar,
  onReply,
  onClose,
  onSender,
  phone,
}: {
  root: PlacedMessage;
  replies: readonly PlacedMessage[];
  /** Who the conversation is between: "Grok Bot ↔ Pipeline". */
  title: string;
  me: string | undefined;
  faceOf: FaceOf;
  canWrite: boolean;
  /** Said in the reply box when the reader may not write here (a read-only memo). */
  closed?: string;
  /** Who can read the note, said under the box (`readers.ts`). */
  readers?: string;
  /** The reply a search found, washed. */
  focus: string | null;
  /** The head's height, the page's one header row on a wide page. */
  bar: number;
  onReply: (words: string, also: boolean) => Promise<string | null>;
  onClose: () => void;
  onSender?: (from: string) => void;
  phone: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const scroller = useRef<ScrollView>(null);
  const toEnd = useCallback(() => scroller.current?.scrollToEnd({ animated: false }), []);
  useEffect(toEnd, [replies.length, toEnd]);
  const lines = messageLines(replies);
  return (
    <View style={[styles.panel, phone ? styles.panelPhone : styles.panelWide]} testID="mail-thread-panel">
      <View style={[styles.head, !phone && { height: bar }]}>
        {phone ? (
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back to the conversation" style={styles.back} testID="mail-thread-back">
            <Text variant="tree" style={styles.link}>
              ‹
            </Text>
          </Pressable>
        ) : null}
        <View style={styles.grow}>
          <Text variant="tree" style={styles.title}>
            Thread
          </Text>
          <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
            {title}
          </Text>
        </View>
        {!phone ? (
          <Pressable
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Close the thread"
            style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.close, hovered && styles.hover]}
            testID="mail-thread-close"
          >
            <Text variant="tree" style={styles.muted}>
              ×
            </Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView ref={scroller} style={styles.scroll} contentContainerStyle={styles.inner} onContentSizeChange={toEnd}>
        <MailMessage message={root} header day={null} me={me} faceOf={faceOf} {...(onSender ? { onSender } : {})} testID="mail-thread-root" />
        <View style={styles.count}>
          <Text variant="treeMeta" style={styles.muted}>
            {repliesWord(replies.length)}
          </Text>
          <View style={styles.rule} />
        </View>
        {lines.map(({ event, header, day }) => (
          <MailMessage
            key={messageKey(event)}
            message={event}
            header={header}
            day={day}
            me={me}
            faceOf={faceOf}
            focused={focus === messageKey(event)}
            {...(onSender ? { onSender } : {})}
            testID="mail-reply"
          />
        ))}
      </ScrollView>
      <MailComposer
        canWrite={canWrite}
        label="Reply in the thread"
        placeholder="Reply…"
        onSend={onReply}
        alsoToConversation
        {...(closed === undefined ? {} : { closed })}
        {...(readers === undefined ? {} : { readers })}
        testID="mail-thread"
      />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    panel: { minHeight: 0, backgroundColor: colors.pageSurface },
    panelWide: {
      width: THREAD_PANEL,
      flexShrink: 0,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: colors.line,
    },
    panelPhone: { flex: 1 },
    head: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingHorizontal: space.x4,
      paddingVertical: space.x2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.line,
    },
    back: { paddingRight: space.x1 },
    link: { color: colors.accent, fontSize: pointerType.body + 6 },
    grow: { flexGrow: 1, flexShrink: 1, gap: 2 },
    // The thread's title: sans 17 semibold, as the mail thread head (rules.md).
    title: { fontWeight: "600", fontSize: touchType.lede },
    muted: { color: colors.muted },
    close: {
      paddingVertical: space.x1,
      paddingHorizontal: space.x2,
      borderRadius: radii.control,
    },
    hover: { backgroundColor: colors.chrome },
    scroll: { flex: 1 },
    inner: { paddingBottom: space.x3 },
    count: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x2,
      paddingHorizontal: space.x4,
      paddingVertical: space.x2,
    },
    rule: {
      flexGrow: 1,
      height: StyleSheet.hairlineWidth,
      backgroundColor: colors.line,
    },
  });
