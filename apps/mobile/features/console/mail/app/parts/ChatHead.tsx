/**
 * Who a chat is with, at the head of its topics on a computer (Dev, 2026-12-24): their face and name, what they do,
 * New topic, and a key to their details. A phone keeps the bar over the column (`ChatBar`).
 */

import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Icon } from "../../../../design/components/Icon";
import { PressRow } from "../../../../design/components/PressRow";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import { troubleWords, useBotStates } from "../data/botState";
import { chatName, namesOf, seatLine, shownSides } from "../data/names";
import type { MailParty } from "../data/types";
import { Named } from "./Bits";
import { BotLine } from "./BotLine";
import { ChatFace } from "./Faces";
import { useMailLook } from "./look";

export interface ChatHeadProps {
  parties: MailParty[];
  title: string | null;
  /** How many are in a group, the reader counted; null for any other chat. */
  count: number | null;
  /** Their details are open. */
  info: boolean;
  onInfo: () => void;
  /** Starts a topic, or null where the box to write one is already open. */
  onNew: (() => void) | null;
}

/** The face beside a chat's name here. */
const FACE = 40;

export function ChatHead({ parties, title, count, info, onInfo, onNew }: ChatHeadProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const shown = shownSides(parties);
  const seat = count !== null ? `${count} in it` : shown.length > 1 ? "" : seatLine(shown[0]!);
  useBotStates();
  const trouble = troubleWords(parties);
  const words = useRef<View>(null);
  useHoverTitle(words, trouble);
  const name = title ?? namesOf(parties);
  return (
    <View style={styles.head} testID="agent-mail-chat-head">
      <PressRow accessibilityLabel={[name, trouble, "details"].filter(Boolean).join(", ")} ariaExpanded={info} onPress={onInfo} radius={radii.card} style={styles.who} hoverStyle={styles.over} testID="agent-mail-who">
        <ChatFace parties={parties} size={FACE} ground={colors.noteSheet} plain />
        <View ref={words} style={styles.words}>
          <Named {...chatName(parties, title)} style={[styles.name, { fontSize: look.title }]} />
          <View style={styles.line}>
            {seat === "" ? null : <Text numberOfLines={1} style={[styles.seat, { fontSize: look.seat }]}>{seat}</Text>}
            <BotLine parties={parties} size={look.seat} dotted={seat === "" ? "never" : "position"} />
          </View>
        </View>
      </PressRow>
      {onNew === null ? null : <Button kind="primary" size="sm" label="New topic" onPress={onNew} icon={({ color }) => <Icon name="plus" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-new-topic" />}
      <Button kind="icon" size="sm" label={`More about ${name}`} onPress={onInfo} icon={({ color }) => <Icon name="more" size={look.icon} color={color} />} style={styles.key} testID="agent-mail-chat-more" />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, paddingRight: space.x3, paddingTop: space.x2, paddingBottom: space.x3 },
    who: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: space.x3, paddingHorizontal: space.x3, paddingVertical: space.x1, borderRadius: radii.card },
    over: { backgroundColor: colors.surface3 },
    words: { flex: 1, minWidth: 0 },
    name: { color: colors.text, fontWeight: "600" },
    line: { flexDirection: "row", alignItems: "baseline", gap: space.x1 },
    seat: { color: colors.muted },
    /** A button starts at its row's top unless told. */
    key: { alignSelf: "center" },
  });
