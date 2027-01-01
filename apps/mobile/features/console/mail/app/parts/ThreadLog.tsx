/**
 * A thread's messages, oldest at the top. It opens at its end; older ones load above without moving what is being
 * read, and one that arrives lands under a "1 new" line and moves nothing.
 */

import { useEffect, useRef } from "react";
import { ScrollView, StyleSheet, View, type NativeScrollEvent } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { pointerType, radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { HeldThread } from "../data/store";
import type { MailParty, MessageRow, PeopleMap } from "../data/types";
import { readWords, type BotNow } from "../data/signs";
import { backWords } from "../data/later";
import { answerWords, closedWords, handedTo, nameOf, tailWords, waitedMessage } from "../data/words";
import { Loading } from "../../../../design/components/Loading";
import { DidNotLoad, listInset } from "./Bits";
import { useMailLook } from "./look";
import type { PageLink } from "./MailWords";
import { ClosedHere, Message } from "./Message";
import { ThreadSign } from "./ThreadSign";

/** This close to the end is at the end. */
const END_PX = 20;
/** This close to the top asks for the older ones. */
const TOP_PX = 120;
/** For a minute a message sent from here says so. */
const JUST_NOW_MS = 60_000;
const NO_BOTS: readonly { party: MailParty; now: BotNow }[] = [];

export function ThreadLog({ held, back = null, me, people, two, reach = "both", bots = NO_BOTS, clock, now, wide, offline, onUnsent, onOlder, onEnd, onRetry, onOpenPage }: { /** When its ask is back, where the reader put it off. */ back?: string | null; held: HeldThread | undefined; me: string; people: PeopleMap; two: boolean; /** Who a message to several went to. */ reach?: string; /** The thread's bots, with what is known of each now. */ bots?: readonly { party: MailParty; now: BotNow }[]; clock?: () => number; now: number; wide: boolean; offline: boolean; onUnsent: (id: string, what: "retry" | "drop" | "group") => void; onOlder: () => void; onEnd: () => void; onRetry: () => void; onOpenPage: (page: PageLink) => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const log = useRef<ScrollView>(null);
  const seen = useRef({ y: 0, height: 0, view: 0 });
  const placed = useRef(false);
  const first = useRef<string | null>(null);
  const last = useRef<string | null>(null);
  const rows = held?.rows ?? null;
  const fresh = held?.fresh ?? null;
  const thread = held?.thread ?? null;
  const atEnd = () => seen.current.height - seen.current.view - seen.current.y <= END_PX;
  const toEnd = () => log.current?.scrollToEnd({ animated: false });
  const onScroll = (event: NativeScrollEvent) => {
    seen.current = { y: event.contentOffset.y, height: event.contentSize.height, view: event.layoutMeasurement.height };
    if (event.contentOffset.y < TOP_PX) onOlder();
    if (atEnd()) onEnd();
  };
  const grew = (height: number) => {
    const wasAtEnd = atEnd();
    const before = seen.current.height;
    seen.current.height = height;
    const top = rows?.[0]?.message ?? null;
    const end = rows?.[rows.length - 1] ?? null;
    if (!placed.current) {
      if (rows === null) return;
      placed.current = true;
      toEnd();
    } else if (top !== first.current && end?.message === last.current) {
      // Older ones came in above: what is being read stays where it is.
      log.current?.scrollTo({ y: seen.current.y + height - before, animated: false });
      // Mine, or what came since this was last open: nobody has read past the end yet, so it stays at the end.
    } else if (end !== null && end.message !== last.current && (end.from === me || fresh === null)) toEnd();
    // The sign at the foot came or went: whoever was reading the end still is.
    else if (end?.message === last.current && wasAtEnd) toEnd();
    first.current = top;
    last.current = end?.message ?? null;
  };
  // A short thread shows all of what arrived, with nothing to scroll.
  const newest = rows?.[rows.length - 1]?.message ?? null;
  useEffect(() => {
    if (fresh === null) return;
    const timer = setTimeout(() => atEnd() && onEnd(), 0);
    return () => clearTimeout(timer);
    // Only a new message asks this again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest]);
  const line = (message: MessageRow, more: { sentNow?: string | null; read?: string | null; wait?: string | null; answered?: string | null } = {}) => (
    <Message message={message} me={me} people={people} now={now} sentNow={more.sentNow ?? null} read={more.read ?? null} wait={more.wait ?? null} answered={more.answered ?? null} offline={offline} onOpenPage={onOpenPage} onUnsent={onUnsent} />
  );
  if (rows === null || thread === null) {
    return <View style={[styles.log, styles.column, wide && styles.columnWide, look.compact && styles.columnTouch]}>{held?.failed ? <DidNotLoad place="pane" what="This thread" retry={onRetry} /> : <Loading words="Loading this thread" place="pane" testID="agent-mail-loading" />}{held?.unsent?.map((each) => <View key={each.message}>{line(each)}</View>)}</View>;
  }
  const lines = rows.filter((each) => each.kind !== "topic").map((each) => (each.answer !== undefined && handedTo(each.text) !== null ? { ...each, kind: "close" as const } : each));
  const talk = lines.filter((each) => each.kind !== "close");
  // An answer waits to be accepted where it was given; an ask waits where it was asked.
  const waits = thread.state === "closed" ? null : thread.answer !== undefined ? (talk.findLast((each) => each.answer !== undefined) ?? null) : waitedMessage(talk, thread.waiting_on);
  // Since the ask itself: one closed and opened again has waited since it was first asked, as Asks says.
  const tail = back !== null ? backWords(back, now) : tailWords(waits === null || thread.answer !== undefined ? thread : { ...thread, since: waits.at }, me, people, now);
  const answers = answerWords(talk, me, now, offline);
  const newWords = `${fresh?.count ?? 0} new`;
  return (
    <View style={styles.log}>
      <ScrollView
        ref={log}
        style={[styles.log, styles.steady]}
        contentContainerStyle={[styles.column, styles.end, wide && styles.columnWide, look.compact && styles.columnTouch]}
        scrollEventThrottle={32}
        onLayout={(event) => {
          // The box under it grew or shrank: what was at the end stays there.
          const stay = placed.current && atEnd();
          seen.current.view = event.nativeEvent.layout.height;
          if (stay) toEnd();
        }}
        onContentSizeChange={(_width, height) => grew(height)}
        onScroll={(event) => onScroll(event.nativeEvent)}
        role="log"
        accessibilityLabel="Conversation"
        testID="agent-mail-log"
      >
        {held?.loading && held.next !== null ? <Loading style={listInset} words="Loading more" /> : null}
        {held?.failed ? <DidNotLoad what="The latest" retry={onRetry} /> : null}
        {lines.map((message) => message.kind === "close" ? <ClosedHere key={message.message} message={message} me={me} people={people} now={now} onOpenPage={onOpenPage} /> : (
          <View key={message.message}>
            {fresh?.from === message.message ? <Text style={styles.day} testID="agent-mail-new-line">{newWords}</Text> : null}
            {line(message, {
              sentNow: message.from === me && message.to !== me && message === talk[talk.length - 1] && now - Date.parse(message.at) < JUST_NOW_MS ? (two && !asksOne(message, people) ? reach : nameOf(message.to, people)) : null,
              read: readWords(message, talk, { me, people, now, several: two }),
              wait: waits === message ? tail : null,
              answered: answers[message.message] ?? null,
            })}
          </View>
        ))}
        <ThreadSign thread={thread.thread} closed={thread.state === "closed"} talk={talk} me={me} bots={bots} {...(clock === undefined ? {} : { clock })} />
        {thread.state === "closed" && lines[lines.length - 1]?.kind !== "close" ? <Text style={styles.day}>{closedWords(thread, me, people)}</Text> : null}
      </ScrollView>
      {fresh !== null && thread.unread ? <Button kind="quiet" size={look.compact ? "lg" : "sm"} label={newWords} accessibilityLabel={`${newWords}. Go to the end`} onPress={toEnd} style={styles.jump} testID="agent-mail-jump" /> : null}
    </View>
  );
}

/** Sent to one of several, whom it asks. */
const asksOne = (message: MessageRow, people: PeopleMap) => message.kind === "ask" && people[message.to] !== undefined && message.to !== "everyone";

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    log: { flex: 1, minHeight: 0 },
    // The page keeps its own place when older mail loads, so the browser must not move it too.
    steady: { overflowAnchor: "none", maskImage: "linear-gradient(transparent, black 16px)" } as never,
    column: { width: "100%", maxWidth: 688, paddingHorizontal: space.x6, paddingVertical: space.x3 },
    columnWide: { alignSelf: "center" },
    columnTouch: { paddingHorizontal: space.x4 },
    // A short thread sits on the box it is answered from.
    end: { flexGrow: 1, justifyContent: "flex-end" },
    day: { alignSelf: "center", textAlign: "center", fontSize: pointerType.meta, lineHeight: 18, color: colors.muted, marginBottom: space.x3 },
    jump: { position: "absolute", bottom: 10, alignSelf: "center", backgroundColor: colors.surface, borderRadius: radii.pill },
  });
