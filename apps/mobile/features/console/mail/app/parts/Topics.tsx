/** The rows the middle column holds: a chat's threads, and Asks. */

import { Fragment, useDeferredValue, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { TextLink } from "../../../../design/components/TextLink";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { Aside } from "../data/aside";
import { backWords } from "../data/later";
import type { ChatThreads, HeldAsks } from "../data/store";
import type { AskRow, MailParty, PeopleMap, ThreadRow } from "../data/types";
import { namesOf, peopleKnown, shownSides } from "../data/names";
import { waitingId } from "../data/outgoing";
import { doneGroup, mineGroups, orderAsks, orderLater, orderThreads, questionOf, rowTime, threadLine } from "../data/words";
import { endsOfAsk, endsOfThread, type Ends } from "../data/ends";
import { FIRST_ROWS, useRows } from "../data/useRows";
import { DOUBLE_MS } from "../data/useDoublePress";
import { useSteady } from "../data/useSteady";
import { AskLine } from "./AskRow";
import { Loading } from "../../../../design/components/Loading";
import { DidNotLoad, Head, listInset } from "./Bits";
import { REMIND, WhenBox } from "./LaterMenu";
import { PICKED_KEYS } from "./AskFoot";
import { focusFromKeyboard } from "../../../../design/focusModality";
import { keepFocus } from "./keepFocus";
import { useMailLook } from "./look";
import { MailRow } from "./MailRow";
import { TopicHead } from "./TopicHead";
import { TopicRow } from "./TopicRow";
import type { DoneFind } from "../data/useDoneFind";
import type { TopicPicks } from "./useTopicPicks";
import type { Section, AskActs } from "./useAskActs";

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
  picks,
  find,
  onThread,
  onExpect,
  onClosed,
  onDone,
  wanted,
  onArrived,
  onUnread,
  turns,
  clock,
  onAside,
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
  /** The Done tab is the one showing. */
  closedShown: boolean;
  picks: TopicPicks;
  /** Finding one that is done by its words. */
  find: DoneFind;
  onThread: (row: ThreadRow) => void;
  /** A pointer rests on this thread, or a finger is on it. */
  onExpect?: (thread: string) => void;
  onClosed: () => void;
  /** Marks these done. */
  onDone: (threads: readonly string[], how: Ends) => void;
  /** The topic the keyboard goes to, or `TABS` for the tab showing; null when it goes nowhere. */
  wanted: string | null;
  onArrived: () => void;
  /** Marks these unread; answers why some were not, or null. */
  onUnread: (threads: readonly string[]) => Promise<string | null>;
  /** What the reader has to answer here, by thread: `back_at` says when one put off is back. */
  turns: ReadonlyMap<string, AskRow>;
  clock: () => number;
  /** Puts these off until then, archives them, or with null brings them back, for the reader alone. The line at the foot says so, with Undo. `was` is how they were, where the row knows. */
  onAside: (threads: readonly string[], to: Aside, was?: Aside) => void;
  onRetry: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const [problem, setProblem] = useState<string | null>(null);
  const threads = chat?.open.rows ?? null;
  const two = shownSides(parties).length > 1;
  // One line a row needs a pointer's width; a phone, or a list beside a thread, keeps the two-line row.
  const lines = !look.compact && !narrow;
  const endsOf = (thread: string) => {
    const row = threads?.find((each) => each.thread === thread);
    return row === undefined ? null : endsOfThread(row);
  };
  /** Each ended as the reader may. What they owe an answer in, or somebody else is waiting in, stays, and is said. */
  const done = (which: readonly string[]) => {
    const open = which.filter((each) => [null, "cant"].includes(endsOf(each)));
    setProblem(open.length === 0 ? null : `${open.length === 1 ? "One stays" : `${open.length} stay`} open. An ask needs its answer first.`);
    for (const how of ["accept", "take_back", "done"] as const) {
      const these = which.filter((each) => endsOf(each) === how);
      if (these.length > 0) onDone(these, how);
    }
  };
  useEffect(() => {
    if (wanted === null) return;
    onArrived();
    if (Platform.OS !== "web") return;
    const at = (name: string) => [...document.querySelectorAll<HTMLElement>("[data-testid]")].find((each) => each.dataset.testid === name);
    // One that is not drawn, as while a search is, leaves the keyboard on the tab.
    (at(`agent-mail-topic-${wanted}`) ?? at(`agent-mail-topics-tab-${closedShown ? "done" : "open"}`))?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time the keyboard is sent here.
  }, [wanted]);
  /** The topics a time is being picked for, and whether they are the picked ones. */
  const [when, setWhen] = useState<{ threads: readonly string[]; bar: boolean } | null>(null);
  const put = (which: readonly string[], until: number | null) => {
    // Its row stays, while the box or the bar this was pressed in goes.
    if (focusFromKeyboard()) keepFocus(`agent-mail-later-${which[0]}`, `agent-mail-topic-${which[0]}`);
    setWhen(null);
    onAside(which, until);
  };
  /** When one put off is back: its ask says so first, then the topic itself. */
  const backOf = (row: ThreadRow | undefined): string | null => (row === undefined || row.archived === true ? null : turns.has(row.thread) ? (turns.get(row.thread)!.back_at ?? null) : (row.back_at ?? null));
  const backAt = (thread: string) => backOf(threads?.find((each) => each.thread === thread));
  const moved = useRef<{ to: Aside; at: number }>({ to: null, at: 0 });
  /** The next row comes under the pointer as this one goes, so a double press moves one. */
  const move = (which: readonly string[], to: "reply" | null) => {
    if (moved.current.to === to && Date.now() - moved.current.at < DOUBLE_MS) return;
    moved.current = { to, at: Date.now() };
    onAside(which, to, to === null ? "reply" : undefined);
  };
  const laterOf = (which: readonly string[], bar: boolean) => ({
    off: which.every((each) => backAt(each) !== null),
    now: clock,
    onPut: (until: number | null) => put(which, until),
    onWhen: () => setWhen({ threads: which, bar }),
  });
  const notNow = ({ threads: [first], bar }: NonNullable<typeof when>) => {
    keepFocus(...(bar ? ["agent-mail-topics-later"] : [`agent-mail-later-${first}`]), `agent-mail-topic-${first}`);
    setWhen(null);
  };
  const whenBox = (which: readonly string[]) => (
    <View style={styles.when}>
      <WhenBox lead={false} go={REMIND} back={which.length === 1 ? backAt(which[0]!) : null} clock={clock} onPick={(until) => put(which, until)} onNotNow={() => notNow(when!)} />
    </View>
  );
  const unread = async (which: readonly string[]) => {
    // The key goes as the topic turns unread, and its row stays.
    keepFocus(...which.map((each) => `agent-mail-topic-${each}`));
    setProblem(await onUnread(which));
  };
  const line = (row: ThreadRow) => {
    const back = row.state === "closed" ? null : backOf(row);
    // One the reader archived is with the done ones, and as quiet.
    const quiet = row.state === "closed" || row.archived === true;
    const said = threadLine(row, me, { ...people, ...find.people }, two);
    const { words, waiting } = back === null ? said : { words: backWords(back, now), waiting: false };
    const time = rowTime(row.last_at, now);
    // A closed one needs nothing from the reader, so it is never drawn as new.
    const fresh = row.unread && !quiet;
    const label = [row.topic, words, time, fresh ? "New mail" : null, row.muted === true ? "Muted" : null].filter(Boolean).join(". ");
    if (!lines) return <MailRow key={row.thread} title={row.topic} line={words} waiting={waiting} muted={row.muted === true} time={time} on={open === row.thread} quiet={quiet} read={!fresh} narrow={narrow} label={label} onPress={() => onThread(row)} onIntent={() => onExpect?.(row.thread)} testID={`agent-mail-topic-${row.thread}`} />;
    const mine = back === null && row.waiting_on === me && !quiet && row.refused !== true;
    const drawn = (
      <TopicRow
        key={row.thread}
        thread={row.thread}
        subject={row.topic}
        // The arrow says it waits on the reader, so the line is free to say what was asked.
        words={mine && row.answer === undefined && row.excerpt !== "" ? questionOf(row.excerpt) : words}
        time={time}
        on={open === row.thread}
        fresh={fresh}
        mine={mine}
        muted={row.muted === true}
        done={quiet || waitingId(row.thread) !== null}
        picked={picks.picked.has(row.thread)}
        picking={picks.picked.size > 0}
        label={label}
        onPress={() => (picks.picked.size > 0 && !quiet ? picks.pick(row.thread) : onThread(row))}
        onIntent={() => onExpect?.(row.thread)}
        onPick={() => picks.pick(row.thread)}
        onDone={() => done([row.thread])}
        ends={endsOfThread(row) === "cant" ? null : (endsOfThread(row) as Exclude<Ends, "cant"> | null)}
        onUnread={() => void unread([row.thread])}
        later={laterOf([row.thread], false)}
        onArchive={() => move([row.thread], "reply")}
        onBack={row.archived === true ? () => move([row.thread], null) : null}
      />
    );
    return when !== null && !when.bar && when.threads[0] === row.thread ? <Fragment key={row.thread}>{drawn}{whenBox(when.threads)}</Fragment> : drawn;
  };
  if (threads === null) {
    return (
      <>
        {chat?.unsent?.map(line)}
        {chat?.open.failed ? <DidNotLoad place="pane" what="This chat" retry={onRetry} /> : <Loading words="Loading this chat" place="pane" />}
      </>
    );
  }
  const count = chat?.closedCount ?? 0;
  if (threads.length === 0 && count === 0) return <Text style={[styles.muted, styles.none, { fontSize: look.meta }]} testID="agent-mail-none-yet">{title === null ? `Nothing between you and ${namesOf(parties)} yet` : "No messages yet"}</Text>;
  const ordered = orderThreads(threads, (each) => backOf(each) !== null);
  // One just brought back leaves what was found too.
  const found = find.rows?.filter((row) => row.archived !== true || !threads.some((each) => each.thread === row.thread)) ?? null;
  const foundNone = found?.length === 0 && !find.loading && !find.failed;
  const pickable = ordered.filter((each) => waitingId(each.thread) === null).map((each) => each.thread);
  return (
    <>
      <TopicHead
        tab={closedShown ? "done" : "open"}
        onTab={(tab) => (tab === "done") !== closedShown && onClosed()}
        open={chat?.open.next == null ? threads.length : null}
        done={count}
        picked={closedShown ? 0 : picks.picked.size}
        picks={lines && !closedShown && pickable.length > 0}
        room={lines}
        onAll={() => picks.all(pickable)}
        onClear={picks.clear}
        onDone={[...picks.picked].every((each) => [null, "cant"].includes(endsOf(each))) ? undefined : () => done([...picks.picked])}
        onUnread={threads.some((each) => picks.picked.has(each.thread) && !each.unread) ? () => void unread([...picks.picked]) : undefined}
        later={laterOf([...picks.picked], true)}
        onArchive={() => move([...picks.picked], "reply")}
        problem={problem}
        find={closedShown && count > 0 ? find : null}
      />
      {when?.bar === true && when.threads.some((each) => picks.picked.has(each)) ? whenBox([...picks.picked]) : null}
      {closedShown ? (
        <>
          {count === 0 ? <Text style={[styles.muted, styles.nothing, narrow && styles.nothingNarrow, { fontSize: look.sub }]} testID="agent-mail-none-done">Nothing done yet</Text> : (found ?? chat?.closed.rows ?? []).map((row, at, rows) => {
            const group = doneGroup(row.last_at, now);
            const led = at === 0 || doneGroup(rows[at - 1]!.last_at, now) !== group;
            return (
              <Fragment key={row.thread}>
                {led ? <Text role="heading" aria-level={2} style={[styles.muted, styles.group, narrow && styles.nothingNarrow, { fontSize: look.meta }]}>{group}</Text> : null}
                {line(row)}
              </Fragment>
            );
          })}
          {/* Always there while searching, so a screen reader hears it change: what was found is seen, and nothing found is said to everyone. */}
          {find.on ? <Text role="status" style={foundNone ? [styles.muted, styles.nothing, narrow ? styles.nothingNarrow : styles.inset, { fontSize: look.sub }] : styles.heard} testID="agent-mail-done-status">{foundNone ? `Nothing holds “${find.q.trim()}”` : found === null || find.loading || find.failed ? "" : `${found.length} found${find.whole ? "" : " so far"}`}</Text> : null}
          {find.failed || find.stuck ? <DidNotLoad what={find.failed ? "That search" : "The rest"} retry={find.retry} /> : find.rows !== null || find.loading ? (find.loading ? <Loading style={listInset} words="Searching" /> : null) : chat?.closed.failed ? <DidNotLoad what="Done topics" retry={onRetry} /> : chat?.closed.loading ? <Loading style={listInset} words={chat.closed.rows === null ? "Loading" : "Loading more"} /> : null}
        </>
      ) : (
        <>
          {threads.length === 0 ? <Text style={[styles.muted, styles.nothing, narrow && styles.nothingNarrow, { fontSize: look.sub }]} testID="agent-mail-none-open">Nothing open</Text> : ordered.map(line)}
          {chat?.open.loading && chat.open.next !== null ? <Loading style={listInset} words="Loading more" /> : null}
        </>
      )}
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
  const mineHead = (count?: number, end?: ReactNode) => <Head words="Your turn" count={count} end={end} first inset={narrow ? space.x3 : 0} />;
  if (asks.sections === null) {
    return (
      <>
        {first === null ? null : mineHead()}
        {first}
        {asks.failed ? <DidNotLoad place="pane" what="What needs you" retry={onRetry} /> : <Loading words="Loading" place="pane" />}
      </>
    );
  }
  const { you, directs, team, later: off } = asks.sections;
  const others = orderAsks([...directs, ...team]);
  const { answers, accepts, stale } = mineGroups(you);
  const answerCount = answers.length;
  const paged = asks.next !== null;
  const line = (ask: AskRow, mine: boolean, at: number) => {
    if (at >= drawn) return null;
    // An ask made on a page may not say who made it. Then the page is what it is known by, and nobody is made up.
    const parties = ask.chat === null ? (people[ask.from] === undefined ? [] : [people[ask.from]!]) : (ask.with ?? sides(ask.chat, people));
    const on = open !== null && (open === ask.thread || open === ask.ask);
    return <AskLine key={ask.ask} ask={ask} mine={mine} parties={parties} people={people} me={me} now={now} on={on} narrow={at < FIRST_ROWS ? narrow : later} known={known} acts={acts} onAsk={press} onExpect={expect} />;
  };
  const all = (...parts: Section[]) => {
    const left = asks.next !== null || parts.some((of) => ({ answers, accepts, stale, directs, team })[of].some((each) => endsOfAsk(each, me) !== null && !acts.picked.has(each.ask)));
    return acts.picked.size === 0 || !left ? null : <TextLink label="Select all" onPress={() => (parts.forEach(acts.pickAll), keepFocus(...PICKED_KEYS))} style={{ fontSize: look.meta }} testID="agent-mail-select-all" />;
  };
  return (
    <>
      {mineHead(paged || first !== null || !you.length ? undefined : you.length, all("answers", "accepts", "stale"))}
      {first}
      {you.length === 0 && first === null ? <Text style={[styles.muted, narrow && styles.inset, { fontSize: look.sub }]}>Nothing left to answer.</Text> : null}
      {answers.map((each, at) => line(each, true, at))}
      {accepts.map((each, at) => line(each, true, answerCount + at))}
      {stale.map((each, at) => line(each, true, answerCount + accepts.length + at))}
      {orderLater(off).map((each, at) => line(each, true, you.length + at))}
      {others.length === 0 ? null : <Head words="Escalations" count={asks.counts === null ? undefined : asks.counts.directs + asks.counts.team} end={all("directs", "team")} inset={narrow ? space.x3 : 0} />}
      {others.map((each, at) => line(each, false, you.length + off.length + at))}
      {asks.failed ? <DidNotLoad what="The rest" retry={onRetry} /> : asks.loading && asks.next !== null ? <Loading style={listInset} words="Loading more" /> : null}
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    // In line with a topic's subject, past its box and its arrow.
    when: { paddingLeft: 74, paddingTop: space.x2, paddingBottom: space.x3, gap: space.x3 },
    muted: { color: colors.muted },
    none: { textAlign: "center" },
    nothing: { paddingVertical: space.x2 },
    group: { fontWeight: "600", paddingTop: space.x4, paddingBottom: space.x1, paddingHorizontal: space.x3 },
    nothingNarrow: { paddingHorizontal: space.x2 },
    heard: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
    inset: { paddingHorizontal: space.x3 },
  });
