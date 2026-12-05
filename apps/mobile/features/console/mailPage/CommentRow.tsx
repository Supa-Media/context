/**
 * A comment for you in Agent Mail's list, the same shape as a mail row (projects/doc-collaboration, part 1): the
 * commenter's face, the doc's title, the time and the new dot, who said what, and the commented words after an amber
 * rule. The quote line is what marks it as a comment, never a badge on the face. Overdue replaces line 2 with who has
 * it and for how long; resolved folds to two lines.
 */

import { Pressable, Text as Span, StyleSheet, View } from "react-native";
import { Text } from "../../design/components/Text";
import { Icon } from "../../design/components/Icon";
import { space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import { agoLabel } from "../files/mail/model";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { commentRowLabel, docTitle, mentionParts, overdueLine, personName, resolvedLine, viaSubscription, type CommentInboxItem } from "./commentInbox";
import type { FaceOf } from "./useBotFaces";
import { ROW_FACE, makeStyles as makePageStyles } from "./mailPageStyles";

/** A comment's words with each `@mention` in `accentText`, weight 600. */
export function MentionWords({ text, style }: { text: string; style: object }) {
  return (
    <>
      {mentionParts(text).map((part, at) =>
        part.mention ? (
          // A bare span, so the words around it set its size and only colour and weight change.
          <Span key={at} style={style}>
            {part.text}
          </Span>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

export function CommentRow({ item, selected, faceOf, heading = null, onPress }: { item: CommentInboxItem; selected: boolean; faceOf: FaceOf; heading?: string | null; onPress: () => void }) {
  const styles = useThemedStyles(makePageStyles);
  const own = useThemedStyles(makeStyles);
  const colors = useColors();
  const overdue = overdueLine(item);
  const fresh = item.unread && !item.resolved;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={commentRowLabel(item, heading)}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || selected) && styles.rowOn]}
      testID={`comment-row-${item.noteId}-${item.thread}`}
    >
      <View style={[styles.rowFaces, own.faceTop, item.resolved && own.faded]} aria-hidden>
        <OwnerFace face={faceOf(item.from)} size={ROW_FACE} />
      </View>
      <View style={[styles.rowText, styles.grow]}>
        <View style={styles.rowTop}>
          <Text variant="tree" numberOfLines={1} style={[styles.name, styles.grow, item.resolved && own.titleDone]}>
            {docTitle(item.path, heading)}
          </Text>
          <Text variant="treeMeta" style={styles.muted}>
            {agoLabel(item.at)}
          </Text>
          {fresh ? <View style={[styles.newDot, { backgroundColor: colors.ok }]} testID={`comment-new-${item.thread}`} /> : null}
        </View>
        {item.resolved ? (
          <View style={own.done}>
            <Icon name="check" size={13} color={colors.okText} />
            <Text variant="treeMeta" numberOfLines={1} style={own.doneWord}>
              {resolvedLine(item)}
            </Text>
          </View>
        ) : overdue !== null ? (
          <View style={styles.waitLine} testID={`comment-overdue-${item.thread}`}>
            <View style={[styles.waitDot, { backgroundColor: colors.warn }]} />
            <Text variant="treeMeta" numberOfLines={1} style={[styles.waitWord, styles.shrink]}>
              {overdue}
            </Text>
          </View>
        ) : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
            {viaSubscription(item) ? "New thread · " : ""}
            {`${personName(item.from)}: `}
            <MentionWords text={item.text} style={own.mention} />
          </Text>
        )}
        {!item.resolved && item.quote !== "" ? (
          <View style={own.quote} testID={`comment-quote-${item.thread}`}>
            <View style={[own.rule, { backgroundColor: colors.warn }]} />
            <Text variant="treeMeta" numberOfLines={1} style={[styles.muted, styles.shrink]}>
              {item.quote.replace(/\s+/g, " ")}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    faceTop: { alignSelf: "flex-start" },
    faded: { opacity: 0.6 },
    titleDone: { color: colors.muted, fontWeight: "500" },
    done: { flexDirection: "row", alignItems: "center", gap: space.x1 },
    doneWord: { color: colors.okText },
    mention: { color: colors.accentText, fontWeight: "600" },
    quote: { flexDirection: "row", alignItems: "stretch", gap: 6, minWidth: 0 },
    rule: { width: 2, borderRadius: 1, opacity: 0.55 },
  });
