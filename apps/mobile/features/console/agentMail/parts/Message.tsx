/** One message: the other side's as plain words under who and when, the reader's own in a bubble. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { pointerType, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import type { MailParty, MessageRow, PeopleMap } from "../data/types";
import { appOf, cutLong, LONG, messageTime, nameOf } from "../data/words";
import { Waiting } from "./Bits";
import { AppFace, MailFace } from "./Faces";
import { useMailLook } from "./look";
import { MailWords, type PageLink } from "./MailWords";

export function Message({
  message,
  me,
  people,
  two,
  now,
  sentNow,
  wait,
  answered,
  onOpenPage,
}: {
  message: MessageRow;
  me: string;
  people: PeopleMap;
  /** A chat between two others: each message says whose it is. */
  two: boolean;
  now: number;
  /** It was just sent from here, and to whom. */
  sentNow: string | null;
  /** "Waiting on you since …" under the question it is about. */
  wait: string | null;
  /** When the reader answered this question. */
  answered: string | null;
  onOpenPage: (page: PageLink) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [whole, setWhole] = useState(false);
  const long = message.text.length > LONG;
  const at = messageTime(message.at, now);
  const small = { fontSize: pointerType.meta, lineHeight: 18 };
  const words = (
    <>
      <MailWords text={long && !whole ? cutLong(message.text) : message.text} onOpenPage={onOpenPage} />
      {long ? <TextLink label={whole ? "Show less" : "Show all"} onPress={() => setWhole(!whole)} style={{ fontSize: look.sub }} testID="agent-mail-whole" /> : null}
    </>
  );
  if (message.from === me) {
    const app = appOf(message.app);
    return (
      <View role="article" style={styles.mine} testID="agent-mail-mine">
        {app === null ? null : (
          <View style={[styles.meta, styles.end]}>
            {app === "Claude" ? <AppFace size={18} /> : null}
            <Text style={[styles.muted, small]}>{`${app}, for you · ${at}`}</Text>
          </View>
        )}
        <View style={[styles.bubble, app !== null && styles.forMe]}>{words}</View>
        {app !== null ? null : <Text style={[styles.muted, styles.sent, small]}>{sentNow === null ? at : `Sent just now to ${sentNow}`}</Text>}
      </View>
    );
  }
  const from: MailParty = people[message.from] ?? { id: message.from, name: nameOf(message.from, people), seat: "", kind: "bot" };
  return (
    <View role="article" style={styles.theirs} testID="agent-mail-theirs">
      <View style={styles.meta}>
        {two ? (
          <>
            <MailFace party={from} size={20} />
            <Text style={[styles.name, { lineHeight: 18 }]}>{from.name}</Text>
          </>
        ) : null}
        <Text style={[styles.muted, small]}>{[at, message.to_seat ? `to you as ${message.to_seat}` : null, message.comment_on ? `comment on ${message.comment_on}` : null].filter(Boolean).join(" · ")}</Text>
      </View>
      {words}
      {wait !== null ? (
        <View style={styles.wait}>
          <Waiting words={wait} size={look.compact ? look.body - 1 : look.sub} />
        </View>
      ) : answered !== null ? (
        <Text style={[styles.muted, styles.wait, small]}>{`You answered at ${messageTime(answered, now)}`}</Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    theirs: { marginBottom: space.x6 },
    mine: { alignSelf: "flex-end", maxWidth: "85%", marginBottom: space.x5 },
    meta: { flexDirection: "row", alignItems: "center", gap: space.x2, marginBottom: 6 },
    end: { justifyContent: "flex-end" },
    bubble: { backgroundColor: colors.surface3, borderRadius: radii.tile, paddingVertical: 10, paddingHorizontal: space.x4 },
    forMe: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.lineStrong },
    sent: { textAlign: "right", marginTop: 6 },
    name: { color: colors.text, fontWeight: "600", fontSize: pointerType.ui },
    muted: { color: colors.muted },
    wait: { marginTop: space.x3 },
  });
