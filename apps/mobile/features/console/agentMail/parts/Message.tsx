/** One message: the other side's as plain words under who and when, the reader's own in a bubble. */

import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { splitAttached } from "@context/shared/src/noteFiles.cjs";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { pointerType, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import type { MailParty, MessageRow, PeopleMap } from "../data/types";
import { shownName } from "../data/names";
import { appOf, closedWords, closeReason, cutLong, handedTo, LONG, messageTime, nameOf, refusedWords, unsentWords } from "../data/words";
import { Waiting } from "./Bits";
import { AttachedFiles } from "./AttachedFiles";
import { AppFace, MailFace } from "./Faces";
import { useMailLook } from "./look";
import { MailWords, type PageLink } from "./MailWords";
import { QUOTABLE } from "./QuoteLayer";

export function Message({
  message,
  me,
  people,
  now,
  sentNow,
  read,
  wait,
  answered,
  offline,
  onOpenPage,
  onUnsent,
}: {
  message: MessageRow;
  me: string;
  people: PeopleMap;
  now: number;
  /** It was just sent from here, and to whom. */
  sentNow: string | null;
  /** Whether the bot it went to has read it, and when (`data/signs.ts`); null where nothing is known. */
  read: string | null;
  /** "Waiting on you since …" under the question it is about. */
  wait: string | null;
  /** When the reader answered this question, in words. */
  answered: string | null;
  offline: boolean;
  onOpenPage: (page: PageLink) => void;
  /** Send again, or take back, one the server refused. */
  onUnsent: (id: string, what: "retry" | "drop" | "group") => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [whole, setWhole] = useState(false);
  const { text, files } = splitAttached(message.text);
  const long = text.length > LONG;
  const at = messageTime(message.at, now);
  const small = { fontSize: look.meta, lineHeight: look.compact ? 18 : 16 };
  const words = (
    <>
      {text === "" ? null : (
        <View {...QUOTABLE}>
          <MailWords text={long && !whole ? cutLong(text) : text} onOpenPage={onOpenPage} />
        </View>
      )}
      {long ? <TextLink label={whole ? "Show less" : "Show all"} onPress={() => setWhole(!whole)} style={{ fontSize: look.sub }} testID="agent-mail-whole" /> : null}
      {files.length === 0 ? null : (
        <View style={text === "" ? null : styles.files}>
          <AttachedFiles files={files} />
        </View>
      )}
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
        {message.unsent !== undefined && message.unsent.problem !== null ? (
          <View style={styles.refused}>
            <Text role="alert" style={[styles.warn, small]}>{refusedWords(message.unsent.problem, message.unsent.tabOnly)}</Text>
            <View style={styles.again}>
              <TextLink label="Try again" onPress={() => onUnsent(message.unsent!.id, "retry")} style={{ fontSize: look.sub }} testID="agent-mail-unsent-retry" />
              {message.unsent.group === true ? <TextLink label="Change the group" onPress={() => onUnsent(message.unsent!.id, "group")} style={{ fontSize: look.sub }} testID="agent-mail-unsent-group" /> : null}
              <TextLink label="Remove" onPress={() => onUnsent(message.unsent!.id, "drop")} style={{ fontSize: look.sub }} testID="agent-mail-unsent-drop" />
            </View>
          </View>
        ) : message.unsent !== undefined ? (
          <Text style={[styles.muted, styles.sent, small]} testID="agent-mail-unsent">{unsentWords(offline, message.unsent.tabOnly)}</Text>
        ) : app !== null ? null : <Text style={[styles.muted, styles.sent, small]} testID="agent-mail-sent">{read ?? (sentNow === null ? at : `Sent just now to ${sentNow}`)}</Text>}
      </View>
    );
  }
  const from: MailParty = people[message.from] ?? { id: message.from, name: nameOf(message.from, people), seat: "", kind: "bot" };
  return (
    <View role="article" style={styles.theirs} testID="agent-mail-theirs">
      <View style={styles.meta}>
        {/* Always named (Dev, 2026-12-24): a chat with one bot still holds what others wrote in it. */}
        <MailFace party={from} size={20} />
        <Text style={[styles.name, { lineHeight: 18 }]}>{shownName(from)}</Text>
        <Text style={[styles.muted, small]}>{[at, message.to_seat ? `to you as ${message.to_seat}` : null, message.comment_on ? `comment on ${message.comment_on}` : null].filter(Boolean).join(" · ")}</Text>
      </View>
      {words}
      {wait !== null ? (
        <View style={styles.wait}>
          <Waiting words={wait} size={look.compact ? look.body - 1 : look.sub} />
        </View>
      ) : answered !== null ? (
        <Text style={[styles.muted, styles.wait, small]}>{answered}</Text>
      ) : null}
    </View>
  );
}

/** Where the thread was closed, by whom, and the whole of why: a list shows only its first lines. */
export function ClosedHere({ message, me, people, now, onOpenPage }: { message: MessageRow; me: string; people: PeopleMap; now: number; onOpenPage: (page: PageLink) => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const reason = closeReason(message.text);
  const handed = handedTo(message.text);
  if (handed !== null) {
    const at = messageTime(message.at, now);
    const who = message.from === me ? "You" : nameOf(message.from, people);
    return (
      <View role="article" style={[styles.theirs, styles.handed]} testID="agent-mail-handed">
        <MailWords quiet text={`${who} handed this to ${handed.href === null ? handed.name : `[${handed.name.replace(/[[\]]/g, "")}](${handed.href})`}${/^\d/.test(at) ? " at" : " ·"} ${at}`} onOpenPage={onOpenPage} />
      </View>
    );
  }
  return (
    <View role="article" style={styles.theirs} testID="agent-mail-closed-here">
      <Text style={[styles.muted, { fontSize: look.meta, lineHeight: 18 }, reason !== null && styles.meta]}>{`${closedWords({ closed_by: message.from, reason: null }, me, people)} · ${messageTime(message.at, now)}`}</Text>
      {reason === null ? null : <MailWords text={reason} onOpenPage={onOpenPage} />}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    theirs: { marginBottom: space.x4 },
    mine: { alignSelf: "flex-end", maxWidth: "85%", marginBottom: space.x4 },
    meta: { flexDirection: "row", alignItems: "center", gap: space.x2, marginBottom: space.x1 },
    end: { justifyContent: "flex-end" },
    bubble: { backgroundColor: colors.surface3, borderRadius: radii.tile, paddingVertical: space.x2, paddingHorizontal: space.x3 },
    forMe: { backgroundColor: "transparent", borderWidth: 1, borderColor: colors.lineStrong },
    sent: { textAlign: "right", marginTop: space.x1 },
    refused: { alignItems: "flex-end", marginTop: 6 },
    again: { flexDirection: "row", gap: space.x4 },
    warn: { color: colors.warnText, textAlign: "right" },
    name: { color: colors.text, fontWeight: "600", fontSize: pointerType.ui },
    muted: { color: colors.muted },
    files: { marginTop: space.x2 },
    handed: { alignItems: "center" },
    wait: { marginTop: space.x2 },
  });
