/** The rows the middle column holds: a chat's threads, and Asks. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { ChatThreads, HeldAsks } from "../data/store";
import type { AskRow, MailParty, PeopleMap, ThreadRow } from "../data/types";
import { namesOf, shownSides } from "../data/names";
import { dueWords, nameOf, orderAsks, orderThreads, pageName, rowTime, threadLine } from "../data/words";
import { DidNotLoad, Head, Waiting, Working } from "./Bits";
import { ChatFace } from "./Faces";
import { useMailLook } from "./look";

/** Beside an open thread the rows are drawn tighter. */
interface Shape {
  narrow: boolean;
}

export function Row({ title, line, waiting, time, on, quiet = false, face, label, onPress, narrow, testID }: Shape & { title: string; line: string; waiting: boolean; time: string; on: boolean; quiet?: boolean; face?: React.ReactNode; label: string; onPress: () => void; testID: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const size = narrow ? look.row : look.body;
  const sub = narrow ? look.sub : look.compact ? look.sub + 1 : look.row;
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} selected={on} radius={radii.tile} style={[styles.row, narrow && styles.rowNarrow]} hoverStyle={styles.on} selectedStyle={styles.on} testID={testID}>
      {face === undefined ? null : <View style={styles.face}>{face}</View>}
      <View style={styles.words}>
        <Text numberOfLines={1} style={[quiet ? styles.quiet : styles.title, { fontSize: size, lineHeight: 23 }]}>{title}</Text>
        {waiting ? <Waiting words={line} size={sub} /> : <Text numberOfLines={1} style={[styles.muted, { fontSize: sub, lineHeight: 21 }]}>{line}</Text>}
      </View>
      <Text style={[styles.muted, styles.time, { fontSize: look.meta }]}>{time}</Text>
    </PressRow>
  );
}

export function TopicRows({
  chat,
  parties,
  me,
  people,
  now,
  open,
  closedShown,
  narrow,
  onThread,
  onClosed,
  onRetry,
}: Shape & {
  chat: ChatThreads | undefined;
  parties: readonly MailParty[];
  me: string;
  people: PeopleMap;
  now: number;
  open: string | null;
  closedShown: boolean;
  onThread: (row: ThreadRow) => void;
  onClosed: () => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const threads = chat?.open.rows ?? null;
  const two = shownSides(parties).length > 1;
  const line = (row: ThreadRow) => {
    const { words, waiting } = threadLine(row, me, people, two);
    const time = rowTime(row.last_at, now);
    return <Row key={row.thread} title={row.topic} line={words} waiting={waiting} time={time} on={open === row.thread} quiet={row.state === "closed"} narrow={narrow} label={[row.topic, words, time, row.unread ? "New mail" : null].filter(Boolean).join(". ")} onPress={() => onThread(row)} testID={`agent-mail-topic-${row.thread}`} />;
  };
  if (threads === null) {
    return (
      <>
        {chat?.unsent?.map(line)}
        {chat?.open.failed ? <DidNotLoad what="This chat" retry={onRetry} /> : <Working words="Loading" />}
      </>
    );
  }
  const count = chat?.closedCount ?? 0;
  if (threads.length === 0 && count === 0) return <Text style={[styles.muted, styles.none, { fontSize: look.meta }]}>{`Nothing between you and ${namesOf(parties)} yet`}</Text>;
  return (
    <>
      {threads.length === 0 ? <Text style={[styles.muted, narrow && styles.inset, { fontSize: look.sub }]} testID="agent-mail-none-open">Nothing open</Text> : orderThreads(threads).map(line)}
      {chat?.open.loading && chat.open.next !== null ? <Working words="Loading more" /> : null}
      {count === 0 ? null : (
        <PressRow accessibilityLabel={`${count} closed`} ariaExpanded={closedShown} onPress={onClosed} radius={radii.control} style={[styles.fold, look.compact && styles.foldTouch, narrow && styles.foldNarrow]} testID="agent-mail-closed">
          <Text style={[styles.muted, { fontSize: look.sub }]}>{`${count} closed`}</Text>
          <Icon name={closedShown ? "chevronDown" : "chevronRight"} size={12} color={colors.muted} />
        </PressRow>
      )}
      {closedShown ? (
        <>
          {[...(chat?.closed.rows ?? [])].map(line)}
          {chat?.closed.failed ? <DidNotLoad what="Closed threads" retry={onRetry} /> : chat?.closed.loading ? <Working words={chat.closed.rows === null ? "Loading" : "Loading more"} /> : null}
        </>
      ) : null}
    </>
  );
}

export function AskRows({
  asks,
  people,
  now,
  open,
  narrow,
  sides,
  onAsk,
  onRetry,
  first = null,
}: Shape & {
  asks: HeldAsks;
  people: PeopleMap;
  now: number;
  /** The open thread's id, or the open ask's own for one made on a page. */
  open: string | null;
  sides: (chat: string, people: PeopleMap) => MailParty[];
  onAsk: (ask: AskRow, parties: MailParty[]) => void;
  onRetry: () => void;
  /** The permission prompts, which are read apart: they show whether or not the asks have. Null where there are none. */
  first?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const mineHead = <Head words="Waiting on you" first inset={narrow ? space.x3 : 0} />;
  if (asks.sections === null) {
    return (
      <>
        {first === null ? null : mineHead}
        {first}
        {asks.failed ? <DidNotLoad what="Asks" retry={onRetry} /> : <Working words="Loading" />}
      </>
    );
  }
  const { you, directs, team } = asks.sections;
  const line = (ask: AskRow, mine: boolean) => {
    // An ask made on a page may not say who made it. Then the page is what it is known by, and nobody is made up.
    const parties = ask.chat === null ? (people[ask.from] === undefined ? [] : [people[ask.from]!]) : (ask.with ?? sides(ask.chat, people));
    const names = namesOf(parties, ask.title ?? null);
    const title = ask.topic !== "" || ask.note === null ? ask.topic : pageName(ask.note);
    const where = ask.by === "assignee" ? "assigned to you" : ask.by === "line" ? "on this page" : ask.source === "comment" ? "in a comment" : ask.source === "review" ? "in a review" : "";
    const words = !mine ? `Waiting on ${nameOf(ask.waiting_on, people)}` : ask.overdue && ask.due_at !== null ? dueWords(ask.due_at, now) : names === "" ? where.charAt(0).toUpperCase() + where.slice(1) : where === "" ? names : `${names}, ${where}`;
    const time = rowTime(ask.since, now);
    const on = open !== null && (open === ask.thread || open === ask.ask);
    return <Row key={ask.ask} title={title} line={words} waiting={mine && ask.overdue && ask.due_at !== null} time={time} on={on} narrow={narrow} face={parties.length === 0 ? <View style={styles.page}><Icon name="file" size={20} color={colors.muted} /></View> : <ChatFace parties={parties} size={36} ground={on ? colors.surface3 : colors.noteSheet} />} label={[title, names, words === names ? null : words, time].filter(Boolean).join(". ")} onPress={() => onAsk(ask, parties)} testID={`agent-mail-ask-${ask.ask}`} />;
  };
  return (
    <>
      {mineHead}
      {first}
      {you.length === 0 && first === null ? <Text style={[styles.muted, narrow && styles.inset, { fontSize: look.sub }]}>Nothing left to answer.</Text> : orderAsks(you).map((each) => line(each, true))}
      {directs.length === 0 ? null : <Head words="Waiting on your directs" inset={narrow ? space.x3 : 0} />}
      {orderAsks(directs).map((each) => line(each, false))}
      {team.length === 0 ? null : <Head words="Waiting on your team" inset={narrow ? space.x3 : 0} />}
      {orderAsks(team).map((each) => line(each, false))}
      {asks.failed ? <DidNotLoad what="The rest" retry={onRetry} /> : asks.loading && asks.next !== null ? <Working words="Loading more" /> : null}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: space.x3, marginHorizontal: -space.x4, marginBottom: space.x1, paddingTop: space.x3, paddingBottom: 14, paddingHorizontal: space.x4, borderRadius: radii.tile },
    rowNarrow: { marginHorizontal: 0, paddingTop: 10, paddingBottom: 13, paddingHorizontal: space.x3 },
    on: { backgroundColor: colors.surface3 },
    face: { marginTop: 3 },
    page: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
    words: { flex: 1, minWidth: 0 },
    title: { color: colors.text, fontWeight: "600" },
    quiet: { color: colors.text2 },
    muted: { color: colors.muted },
    time: { lineHeight: 23 },
    none: { textAlign: "center" },
    inset: { paddingHorizontal: space.x3 },
    fold: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.x1, height: 36, marginTop: space.x2 },
    foldTouch: { height: 48 },
    foldNarrow: { marginTop: space.x1, paddingHorizontal: space.x3 },
  });
