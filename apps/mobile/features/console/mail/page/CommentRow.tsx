/**
 * A comment for you in Agent Mail's list, the same shape as a mail row (projects/doc-collaboration, part 1): the
 * commenter's face, the doc's title, the time, who said what, and the commented words under a hairline rule. Unread
 * is the title in bold, never a dot. Overdue replaces line 2 with who has it and for how long; resolved folds to two
 * lines.
 */

import { Pressable, Text as Span, StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { StatusWords } from "../../../design/components/StatusWords";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { agoLabel } from "../../files/mail/model";
import { OwnerFace } from "../../files/folderPage/Glyphs";
import { commentRowLabel, docTitle, mentionParts, overdueLine, personName, resolvedLine, viaSubscription, type CommentInboxItem } from "./commentInbox";
import type { FaceOf } from "./useBotFaces";
import { ROW_FACE, makeStyles as makePageStyles } from "./mailPageStyles";

/** A comment's words with each `@mention` in weight 600. */
export function MentionWords({ text, style }: { text: string; style: object }) {
  return (
    <>
      {mentionParts(text).map((part, at) =>
        part.mention ? (
          // A bare span, so the words around it set its size and only weight changes.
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
      <View style={[styles.rowFaces, item.resolved && own.faded]} aria-hidden>
        <OwnerFace face={faceOf(item.from)} size={ROW_FACE} />
      </View>
      <View style={[styles.rowText, styles.grow]}>
        <View style={styles.rowTop}>
          <Text
            variant="tree"
            numberOfLines={1}
            style={[styles.name, fresh && styles.bold, styles.grow, item.resolved && own.titleDone]}
            testID={fresh ? `comment-new-${item.thread}` : undefined}
          >
            {docTitle(item.path, heading)}
          </Text>
          <Text variant="treeMeta" style={styles.muted}>
            {agoLabel(item.at)}
          </Text>
        </View>
        {item.resolved ? (
          <StatusWords tone="done" numberOfLines={1}>
            {resolvedLine(item)}
          </StatusWords>
        ) : overdue !== null ? (
          <StatusWords tone="waiting" numberOfLines={1} testID={`comment-overdue-${item.thread}`}>
            {overdue}
          </StatusWords>
        ) : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
            {viaSubscription(item) ? "New thread · " : ""}
            {`${personName(item.from)}: `}
            <MentionWords text={item.text} style={own.mention} />
          </Text>
        )}
        {!item.resolved && item.quote !== "" ? (
          <View style={own.quote} testID={`comment-quote-${item.thread}`}>
            <View style={own.rule} />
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
    faded: { opacity: 0.6 },
    titleDone: { color: colors.muted, fontWeight: "500" },
    mention: { color: colors.text, fontWeight: "600" },
    quote: { flexDirection: "row", alignItems: "stretch", gap: space.x2, minWidth: 0 },
    // A hairline in the line colour: the quoted words are quiet, not a status.
    rule: { width: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  });
