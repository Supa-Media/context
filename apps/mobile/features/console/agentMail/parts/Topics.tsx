/** The rows the middle column holds: a chat's threads, and Asks. */

import { useDeferredValue, type ReactNode } from "react";
import { StyleSheet } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { Section } from "../data/askList";
import type { ChatThreads, HeldAsks } from "../data/store";
import type { AskRow, MailParty, PeopleMap, ThreadRow } from "../data/types";
import { namesOf, peopleKnown, shownSides } from "../data/names";
import { orderAsks, orderMine, orderThreads, rowTime, threadLine } from "../data/words";
import { FIRST_ROWS, useRows } from "../data/useRows";
import { useSteady } from "../data/useSteady";
import { AskLine } from "./AskRow";
import { Loading } from "../../../design/components/Loading";
import { DidNotLoad, Head, listInset } from "./Bits";
import { useMailLook } from "./look";
import { MailRow } from "./MailRow";
import type { AskActs } from "./useAskActs";

/** Beside an open thread the rows are drawn tighter. */
interface Shape {
  narrow: boolean;
}

export function TopicRows({
  chat,
  parties,
  title = null,
  me,
  people,
  now,
  open,
  closedShown,
  narrow,
  onThread,
  onExpect,
  onClosed,
  onRetry,
}: Shape & {
  chat: ChatThreads | undefined;
  parties: readonly MailParty[];
  /** What a group is called; null for a chat named by who it is with. */
  title?: string | null;
  me: string;
  people: PeopleMap;
  now: number;
  open: string | null;
  closedShown: boolean;
  onThread: (row: ThreadRow) => void;
  /** A pointer rests on this thread, or a finger is on it. */
  onExpect?: (thread: string) => void;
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
    // A closed one needs nothing from the reader, so it is never drawn as new.
    const fresh = row.unread && row.state !== "closed";
    return <MailRow key={row.thread} title={row.topic} line={words} waiting={waiting} time={time} on={open === row.thread} quiet={row.state === "closed"} read={!fresh} narrow={narrow} label={[row.topic, words, time, fresh ? "New mail" : null].filter(Boolean).join(". ")} onPress={() => onThread(row)} onIntent={() => onExpect?.(row.thread)} testID={`agent-mail-topic-${row.thread}`} />;
  };
  if (threads === null) {
    return (
      <>
        {chat?.unsent?.map(line)}
        {chat?.open.failed ? <DidNotLoad what="This chat" retry={onRetry} /> : <Loading words="Loading this chat" place="pane" />}
      </>
    );
  }
  const count = chat?.closedCount ?? 0;
  if (threads.length === 0 && count === 0) return <Text style={[styles.muted, styles.none, { fontSize: look.meta }]} testID="agent-mail-none-yet">{title === null ? `Nothing between you and ${namesOf(parties)} yet` : "No messages yet"}</Text>;
  return (
    <>
      {threads.length === 0 ? <Text style={[styles.muted, styles.nothing, narrow && styles.nothingNarrow, { fontSize: look.sub }]} testID="agent-mail-none-open">Nothing open</Text> : orderThreads(threads).map(line)}
      {chat?.open.loading && chat.open.next !== null ? <Loading style={listInset} words="Loading more" /> : null}
      {count === 0 ? null : (
        <PressRow accessibilityLabel={`${count} closed`} ariaExpanded={closedShown} onPress={onClosed} radius={radii.control} style={[styles.fold, look.compact && styles.foldTouch, narrow && styles.foldNarrow]} testID="agent-mail-closed">
          <Text style={[styles.muted, { fontSize: look.sub }]}>{`${count} closed`}</Text>
          <Icon name={closedShown ? "chevronDown" : "chevronRight"} size={12} color={colors.muted} />
        </PressRow>
      )}
      {closedShown ? (
        <>
          {[...(chat?.closed.rows ?? [])].map(line)}
          {chat?.closed.failed ? <DidNotLoad what="Closed threads" retry={onRetry} /> : chat?.closed.loading ? <Loading style={listInset} words={chat.closed.rows === null ? "Loading" : "Loading more"} /> : null}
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
  me,
  acts,
  onAsk,
  onExpect,
  onRetry,
  first = null,
}: Shape & {
  asks: HeldAsks;
  people: PeopleMap;
  now: number;
  /** The open thread's id, or the open ask's own for one made on a page. */
  open: string | null;
  sides: (chat: string, people: PeopleMap) => MailParty[];
  me: string;
  acts: AskActs;
  onAsk: (ask: AskRow, parties: MailParty[]) => void;
  onExpect?: (thread: string) => void;
  onRetry: () => void;
  /** The permission prompts, which are read apart: they show whether or not the asks have. Null where there are none. */
  first?: ReactNode;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const press = useSteady(onAsk);
  const expect = useSteady((thread: string) => onExpect?.(thread));
  const known = peopleKnown();
  const drawn = useRows();
  // A thread opening beside the list makes every row narrower: those past the first screen just after it is drawn.
  const later = useDeferredValue(narrow);
  const mineHead = (end?: ReactNode) => <Head words="Waiting on you" end={end} first inset={narrow ? space.x3 : 0} />;
  if (asks.sections === null) {
    return (
      <>
        {first === null ? null : mineHead()}
        {first}
        {asks.failed ? <DidNotLoad what="Asks" retry={onRetry} /> : <Loading words="Loading asks" place="pane" />}
      </>
    );
  }
  const { you, directs, team } = asks.sections;
  const line = (ask: AskRow, mine: boolean, at: number) => {
    if (at >= drawn) return null;
    // An ask made on a page may not say who made it. Then the page is what it is known by, and nobody is made up.
    const parties = ask.chat === null ? (people[ask.from] === undefined ? [] : [people[ask.from]!]) : (ask.with ?? sides(ask.chat, people));
    const on = open !== null && (open === ask.thread || open === ask.ask);
    return <AskLine key={ask.ask} ask={ask} mine={mine} parties={parties} people={people} me={me} now={now} on={on} narrow={at < FIRST_ROWS ? narrow : later} known={known} acts={acts} onAsk={press} onExpect={expect} />;
  };
  const all = (of: Section) => {
    const left = asks.next !== null || asks.sections![of].some((each) => each.settles !== false && !acts.picked.has(each.ask));
    return acts.picked.size === 0 || !left ? null : <TextLink label="Select all" onPress={() => acts.pickAll(of)} style={{ fontSize: look.meta }} testID="agent-mail-select-all" />;
  };
  return (
    <>
      {mineHead(all("you"))}
      {first}
      {you.length === 0 && first === null ? <Text style={[styles.muted, narrow && styles.inset, { fontSize: look.sub }]}>Nothing left to answer.</Text> : orderMine(you).map((each, at) => line(each, true, at))}
      {directs.length === 0 ? null : <Head words="Waiting on your directs" end={all("directs")} inset={narrow ? space.x3 : 0} />}
      {orderAsks(directs).map((each, at) => line(each, false, you.length + at))}
      {team.length === 0 ? null : <Head words="Waiting on your team" end={all("team")} inset={narrow ? space.x3 : 0} />}
      {orderAsks(team).map((each, at) => line(each, false, you.length + directs.length + at))}
      {asks.failed ? <DidNotLoad what="The rest" retry={onRetry} /> : asks.loading && asks.next !== null ? <Loading style={listInset} words="Loading more" /> : null}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    muted: { color: colors.muted },
    none: { textAlign: "center" },
    nothing: { paddingVertical: space.x2 },
    nothingNarrow: { paddingHorizontal: space.x2 },
    inset: { paddingHorizontal: space.x3 },
    fold: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.x1, height: 32 },
    foldTouch: { height: 44 },
    foldNarrow: { paddingHorizontal: space.x2 },
  });
