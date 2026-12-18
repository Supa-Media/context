/** One conversation in Agent Mail's list: who it is with, its newest line or what it waits on, and its threads. */

import { Pressable, View } from "react-native";
import { Text } from "../../design/components/Text";
import { Icon } from "../../design/components/Icon";
import { StatusWords } from "../../design/components/StatusWords";
import { useColors, useThemedStyles } from "../../design/theme";
import { agoLabel } from "../files/mail/model";
import { isMe, sideName, waitedFor, type Conversation } from "./model";
import { OwnerFace } from "../files/folderPage/Glyphs";
import { cardSlug } from "../files/folderPage/areas/seat";
import type { FaceOf } from "./useBotFaces";
import { ROW_FACE, makeStyles } from "./mailPageStyles";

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
  const threads = conversation.threads ?? 0;
  // The one face a row leads with: the bot, else the first other person in the mail.
  const [first] = rowFaces(conversation, me);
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
      </View>
      <View style={[styles.rowText, styles.grow]}>
        <View style={styles.rowTop}>
          {conversation.pinned === true ? (
            <View aria-hidden style={styles.pin} testID={`mail-pinned-${conversation.path}`}>
              <Icon name="pin" size={13} color={colors.muted} />
            </View>
          ) : null}
          <Text variant="tree" numberOfLines={1} style={[styles.name, conversation.fresh && styles.bold, styles.grow]} testID={conversation.fresh ? `mail-new-${conversation.path}` : undefined}>
            {conversation.title}
          </Text>
          <Text variant="treeMeta" numberOfLines={1} style={[styles.muted, styles.keep]}>
            {last === null ? "" : agoLabel(last.at)}
          </Text>
        </View>
        {conversation.waitingOn !== null && conversation.waiting ? (
          // An ask owed an answer says who owes it and for how long, in place of the newest line (the artboards, 2026-11-28).
          <StatusWords tone="waiting" testID={`mail-waiting-${conversation.path}`} numberOfLines={1}>
            {`Waiting on ${conversation.waitingOn} · ${waitedFor(agoLabel(conversation.waiting.at))}`}
          </StatusWords>
        ) : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted}>
            {last === null ? conversation.where : `${sideName(last.from, me)}: ${last.text.replace(/^\[topic: [^\]\n]*\] ?/, "")}`}
          </Text>
        )}
        {threads > 0 ? (
          <Text variant="treeMeta" style={styles.count} numberOfLines={1} testID={`mail-threads-${conversation.path}`}>
            {`${threads} ${threads === 1 ? "thread" : "threads"}`}
          </Text>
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
