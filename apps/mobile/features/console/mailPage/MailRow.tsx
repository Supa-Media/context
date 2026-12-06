/** One conversation in Agent Mail's list: who it is with, its newest line or what it waits on, and its threads. */

import { Pressable, View } from "react-native";
import { Text } from "../../design/components/Text";
import { Icon } from "../../design/components/Icon";
import { useColors, useThemedStyles } from "../../design/theme";
import { agoLabel } from "../files/mail/model";
import { isMe, sideName, waitedFor, type Conversation } from "./model";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { cardSlug } from "../files/folderPage/areas/seat";
import type { FaceOf } from "./useBotFaces";
import { ROW_FACE, ROW_FACE_SECOND, makeStyles } from "./mailPageStyles";

export function MailRow({
  conversation,
  selected,
  me,
  faceOf,
  onPress,
}: {
  conversation: Conversation;
  selected: boolean;
  me: string | undefined;
  faceOf: FaceOf;
  onPress: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { last } = conversation;
  // Who the mail is with, on the left as a messages list draws it (Dev2, 2026-11-26): the bot, else the others in it.
  const [first, second] = rowFaces(conversation, me);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${conversation.title}${conversation.pinned === true ? ", pinned" : ""}${conversation.fresh ? ", new" : ""}${conversation.waitingOn !== null && conversation.waiting ? `, waiting on ${conversation.waitingOn} for ${waitedFor(agoLabel(conversation.waiting.at))}` : ""}`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || selected) && styles.rowOn]}
      testID={`mail-row-${conversation.path}`}
    >
      <View style={styles.rowFaces} aria-hidden testID={`mail-row-face-${conversation.path}`}>
        {first !== undefined ? <OwnerFace face={faceOf(first, conversation.apps?.[first])} size={ROW_FACE} /> : null}
        {second !== undefined ? (
          <View style={styles.rowFaceSecond}>
            <OwnerFace face={faceOf(second, conversation.apps?.[second])} size={ROW_FACE_SECOND} />
          </View>
        ) : null}
      </View>
      <View style={[styles.rowText, styles.grow]}>
        <View style={styles.rowTop}>
          {conversation.pinned === true ? (
            <View aria-hidden style={styles.pin} testID={`mail-pinned-${conversation.path}`}>
              <Icon name="pin" size={13} color={colors.muted} />
            </View>
          ) : null}
          <Text variant="tree" numberOfLines={1} style={[styles.name, styles.grow]}>
            {conversation.title}
          </Text>
          <Text variant="treeMeta" style={styles.muted}>
            {last === null ? "" : agoLabel(last.at)}
          </Text>
          {conversation.fresh ? <View style={[styles.newDot, { backgroundColor: colors.ok }]} testID={`mail-new-${conversation.path}`} /> : null}
        </View>
        {conversation.waitingOn !== null && conversation.waiting ? (
          // An ask owed an answer says who owes it and for how long, in place of the newest line (the artboards, 2026-11-28).
          <View style={styles.waitLine} testID={`mail-waiting-${conversation.path}`}>
            <View style={[styles.waitDot, { backgroundColor: colors.warn }]} />
            {/* The name gives way before the age does: how long it has waited is what to chase. */}
            <Text variant="treeMeta" numberOfLines={1} style={[styles.waitWord, styles.shrink]}>
              {`Waiting on ${conversation.waitingOn}`}
            </Text>
            <Text variant="treeMeta" numberOfLines={1} style={[styles.waitWord, styles.keep]}>
              {`· ${waitedFor(agoLabel(conversation.waiting.at))}`}
            </Text>
          </View>
        ) : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
            {last === null ? conversation.where : `${sideName(last.from, me)}: ${last.text.replace(/^\[topic: [^\]\n]*\] ?/, "")}`}
          </Text>
        )}
        {(conversation.threads ?? 0) > 0 ? (
          <View style={styles.chip} testID={`mail-threads-${conversation.path}`}>
            <Text variant="treeMeta" style={styles.chipWord}>
              {`${conversation.threads} ${conversation.threads === 1 ? "thread" : "threads"}`}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/** The faces a row leads with: the bot first, then whoever else is in the mail, never the reader unless alone. */
export function rowFaces(conversation: Pick<Conversation, "place" | "joined" | "last">, me: string | undefined): string[] {
  const names = [...conversation.joined];
  if (conversation.last !== null && !names.includes(conversation.last.from)) names.push(conversation.last.from);
  const others = names.filter((name) => !isMe(name, me));
  if (conversation.place.kind === "bot") {
    const bot = conversation.place.bot;
    return [bot, ...others.filter((name) => cardSlug(name) !== bot)].slice(0, 2);
  }
  return (others.length > 0 ? others : names).slice(0, 2);
}
