/** Mail as one of the phone's tabs: what waits on the reader, then their chats (the mocks approved on 2026-12-24 and 2026-12-27). Tex leads the chats, and leads what waits when it needs a yes. */

import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { barGapFor, barRoomFor, HeadFade, PhoneRow, PhoneSection } from "@context/mail/host/shell";
import { PhoneKey, PhoneTitle } from "@context/mail/host/start";
import { type Colors, Icon, layout, Loading, space, Text, useColors, useThemedStyles } from "@context/sdk/screens";
import { WholePage } from "@context/sdk/page";
import { useBotStates } from "../data/botState";
import { namesOf, seatLine, shownSides, useBotCards } from "../data/names";
import { sectionsOf, unpinned } from "../data/pins";
import type { QuietActs } from "../data/quiet";
import { rowSays } from "../data/rowSays";
import type { Listed } from "../data/store";
import type { AskRow, ChatRow, MailParty, PeopleMap } from "../data/types";
import { nameOf, rowTime } from "../data/words";
import { DidNotLoad } from "./Bits";
import { ChatActs, NOT_HELD, type Holds } from "./ChatActs";
import { ChatFace, TexFace } from "./Faces";
import type { TexTile } from "./MailList";
import { rowFor } from "./usePhoneChat";
import { useListActs } from "./useListActs";

/** How many asks the list leads with; the rest are behind one row. */
const ASKS_SHOWN = 4;
const FACE = 40;

type Line = { key: string; draw: "head"; words: string } | { key: string; draw: "ask"; ask: AskRow } | { key: string; draw: "all" } | { key: string; draw: "tex" } | { key: string; draw: "chat"; row: ChatRow } | { key: string; draw: "none" };

/** Whether the chats and the asks are all in, so a list that draws nothing has nothing in it. Read again behind, it still counts: what is held stands until the answer. */
export const mailRead = (list: Pick<Listed<ChatRow>, "rows" | "next" | "failed">, asks: readonly AskRow[] | null): boolean =>
  asks !== null && list.rows !== null && list.next === null && !list.failed;

/** The list, top to bottom. A chat already named by an ask over it is not said twice; with nothing to draw once it is all `read`, it says so, under Tex, who is always there to write to. */
export function phoneMailLines({ asks, waiting, tex, pins, rows, read = false }: { asks: readonly AskRow[]; waiting: number; tex: TexTile | null; pins: readonly ChatRow[]; rows: readonly ChatRow[]; read?: boolean }): Line[] {
  const led = asks.slice(0, ASKS_SHOWN);
  const said = new Set(led.map((ask) => ask.chat));
  const latest = (a: ChatRow, b: ChatRow) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0);
  const unsaid = (row: ChatRow) => !said.has(row.chat);
  // Somebody there is no mail with yet is found with the New key, not listed, unless the reader put them here.
  const chats = unpinned(rows, pins).sort(latest).filter((row) => row.last_at !== "" && unsaid(row));
  const { pinned, sections } = sectionsOf(pins.filter(unsaid));
  const asksYou = tex?.waiting === true;
  if (read && waiting === 0 && led.length === 0 && !asksYou && chats.length === 0 && pinned.length === 0 && sections.length === 0) return [...(tex === null ? [] : [{ key: "tex", draw: "tex" as const }]), { key: "none", draw: "none" }];
  const line = (row: ChatRow) => ({ key: `c:${row.chat}`, draw: "chat" as const, row });
  return [
    ...(waiting === 0 && !asksYou ? [] : [{ key: "h:wait", draw: "head" as const, words: "Waiting on you" }]),
    ...(asksYou ? [{ key: "tex", draw: "tex" as const }] : []),
    ...led.map((ask) => ({ key: `a:${ask.ask}`, draw: "ask" as const, ask })),
    ...(waiting > led.length ? [{ key: "all", draw: "all" as const }] : []),
    ...(pinned.length === 0 ? [] : [{ key: "h:pinned", draw: "head" as const, words: "Pinned" }, ...pinned.map(line)]),
    ...sections.flatMap((each) => [{ key: `h:in:${each.name}`, draw: "head" as const, words: each.name }, ...each.rows.map(line)]),
    { key: "h:chats", draw: "head", words: "Chats" },
    ...(tex !== null && !asksYou ? [{ key: "tex", draw: "tex" as const }] : []),
    ...chats.map(line),
  ];
}

/** The list, drawn once what waits on the reader and the chats are both in: asks landing later pushed every chat down. */
export function PhoneMailList(props: PhoneMailListProps) {
  const { list, asks, ways, status, onFind } = props;
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.root} testID="agent-mail-list">
      <WholePage name="mail-list" of="" whole={ways !== null || list.failed || (list.rows !== null && asks !== null)} enough={list.rows !== null} words="Loading your mail" fills head={<View style={styles.title}><PhoneTitle>Mail</PhoneTitle></View>}>
        <WholeMailList {...props} />
      </WholePage>
      <HeadFade padded />
      <View style={styles.top} pointerEvents="box-none">
        <View style={styles.grow} pointerEvents="none" />
        {status}
        <PhoneKey icon="search" label="Search mail" onPress={onFind} testID="agent-mail-find" />
      </View>
    </View>
  );
}

type PhoneMailListProps = {
  list: Listed<ChatRow>;
  pins: readonly ChatRow[];
  people: PeopleMap;
  now: number;
  /** What waits on the reader; null until read. */
  asks: readonly AskRow[] | null;
  /** How many wait in all, permission prompts included. */
  waiting: number;
  tex: TexTile | null;
  /** "Updating" or "Offline". */
  status: ReactNode;
  /** With nobody here yet, who to talk to in place of the list. */
  ways: ReactNode;
  onAsk: (ask: AskRow) => void;
  /** Everything that waits, as its own list. */
  onAsks: () => void;
  onTex: () => void;
  onChat: (row: ChatRow) => void;
  onExpect: (row: ChatRow) => void;
  onMore: () => void;
  onRetry: () => void;
  onFind: () => void;
  /** What holding a chat does to it. */
  onPin: (row: ChatRow, on: boolean, section?: string) => Promise<string | null>;
  quiet: QuietActs;
  /** Where the list was scrolled to across a switch to Notes (SUPA-527); null until the reader is known. */
  scroll?: { start: number; keep(y: number): void } | null;
};

function WholeMailList({
  list,
  pins,
  people,
  now,
  asks,
  waiting,
  tex,
  ways,
  onAsk,
  onAsks,
  onTex,
  onChat,
  onExpect,
  onMore,
  onRetry,
  onPin,
  quiet,
  scroll = null,
}: PhoneMailListProps) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  useBotCards();
  useBotStates();
  const read = mailRead(list, asks);
  const lines = useMemo(() => phoneMailLines({ asks: asks ?? [], waiting, tex, pins, rows: list.rows ?? [], read }), [asks, waiting, tex, pins, list.rows, read]);
  // Back to where the list was scrolled to before the switch to Notes (SUPA-527); once it is put back, the next line
  // of the list is no longer a first page.
  const listRef = useRef<FlatList<Line>>(null);
  // The handle can arrive after the first render and the rows after it: put the offset back when both are here,
  // rather than lock it at zero on mount (SUPA-527).
  const applied = useRef<{ start: number; keep(y: number): void } | null>(null);
  const seek = useRef(0);
  const restoring = useRef(false);
  if (scroll !== applied.current) {
    applied.current = scroll;
    if (scroll !== null && scroll.start > 0) {
      seek.current = scroll.start;
      restoring.current = true;
    } else {
      restoring.current = false;
    }
  }
  const loaded = lines.length > 0;
  useEffect(() => {
    const y = seek.current;
    if (!loaded || y <= 0) return;
    seek.current = 0;
    restoring.current = false;
    listRef.current?.scrollToOffset({ offset: y, animated: false });
  }, [loaded, scroll]);
  const face = (parties: readonly MailParty[]) => <ChatFace parties={parties} size={FACE} ground={colors.ground} />;

  const { menuOf, foot } = useListActs({ pins, people, onPin, quiet, touch: true });
  /** Held, it offers what the three dots do on a computer. */
  const held = (row: ChatRow, says: string, children: (holds: Holds) => ReactNode) => <ChatActs chat={row.chat} name={says} {...menuOf(row)} dots={null}>{children}</ChatActs>;

  const draw = (line: Line) => {
    if (line.draw === "head") return <PhoneSection>{line.words}</PhoneSection>;
    if (line.draw === "none") return <Text style={styles.none} testID="phone-mail-empty">No mail yet</Text>;
    if (line.draw === "all") return <PhoneRow mark={<View style={styles.mark}><Icon name="clock" size={20} color={colors.muted} /></View>} title={`See all ${waiting}`} end={<Icon name="chevronRight" size={16} color={colors.muted} />} onPress={onAsks} testID="phone-mail-asks" />;
    if (line.draw === "tex") return <PhoneRow mark={<TexFace size={FACE} />} title="Tex" sub={tex?.waiting ? "Tex needs your yes" : tex?.working ? "Working on it" : "Ask anything"} waits={tex?.waiting === true} strong={tex?.waiting === true} onPress={onTex} testID="phone-mail-tex" />;
    if (line.draw === "ask") {
      const from: MailParty = people[line.ask.from] ?? { id: line.ask.from, name: nameOf(line.ask.from, people), seat: "", kind: "person" };
      const { chat } = line.ask;
      const row = chat === null ? null : rowFor(chat, line.ask.with ?? [from], [...pins, ...(list.rows ?? [])], line.ask.since);
      const asks = (holds: Holds) => <PhoneRow mark={face([from])} title={namesOf([from])} aside={seatLine(from)} sub={line.ask.topic || "Has a question"} waits strong end={rowTime(line.ask.since, now)} said={row?.muted === true ? "Muted" : undefined} endMark={row?.muted === true ? <Icon name="bellOff" size={16} color={colors.muted} /> : undefined} onPress={() => onAsk(line.ask)} busy={holds.over} onLongPress={holds.onLongPress} delayLongPress={holds.delayLongPress} testID={`phone-mail-ask-${line.ask.ask}`} />;
      // One asked on a page has no chat to do anything to.
      return row === null ? asks(NOT_HELD) : held(row, namesOf([from]), asks);
    }
    const says = rowSays(line.row, people, shownSides(line.row.with).length === 1);
    return held(line.row, says.name, (holds) => (
      <PhoneRow
        mark={face(line.row.with)}
        title={says.name}
        sub={says.waits ?? says.trouble ?? says.seat}
        waits={says.waits !== null}
        strong={line.row.unread || says.unread !== null}
        end={rowTime(line.row.last_at, now)}
        endMark={line.row.muted === true ? <Icon name="bellOff" size={16} color={colors.muted} /> : undefined}
        busy={holds.over}
        onLongPress={holds.onLongPress}
        delayLongPress={holds.delayLongPress}
        label={says.label}
        onPress={() => onChat(line.row)}
        onIntent={() => onExpect(line.row)}
        testID={`agent-mail-chat-${line.row.chat}`}
      />
    ));
  };

  return (
    <View style={styles.list}>
      <FlatList
        ref={listRef}
        data={ways === null ? lines : []}
        keyExtractor={(line) => line.key}
        renderItem={({ item }) => draw(item)}
        initialNumToRender={14}
        onEndReached={onMore}
        scrollEventThrottle={64}
        onScroll={(event) => {
          // A scroll reported after the list unmounted (react-native-web's scroll-end timer) is not the reader's.
          if (listRef.current === null) return;
          if (!restoring.current) scroll?.keep(Math.max(0, event.nativeEvent.contentOffset.y));
        }}
        contentContainerStyle={{ paddingTop: layout.phoneTopBar, paddingBottom: barRoomFor(insets.bottom) }}
        ListHeaderComponent={
          <PhoneTitle>Mail</PhoneTitle>
        }
        ListFooterComponent={
          ways !== null ? <View style={styles.ways}>{ways}</View> : list.failed ? <View style={styles.failed}><DidNotLoad what={list.rows === null ? "Your mail" : "The rest"} retry={onRetry} place="line" /></View> : list.loading && list.rows === null ? <Loading words="Loading your mail" place="pane" /> : null
        }
        testID="agent-mail-rows"
      />
      <View style={[styles.foot, { bottom: barGapFor(insets.bottom) + layout.phoneTabBar + space.x1 }]} pointerEvents="box-none">{foot({ style: styles.said })}</View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0, backgroundColor: colors.ground },
    list: { flex: 1, minHeight: 0 },
    title: { paddingTop: layout.phoneTopBar },
    // As Notes says it has none.
    none: { paddingHorizontal: space.x4, paddingTop: space.x4, color: colors.muted },
    failed: { paddingHorizontal: space.x4 },
    ways: { paddingTop: space.x4 },
    foot: { position: "absolute", left: 0, right: 0 },
    said: { paddingHorizontal: space.x4, paddingVertical: space.x2, backgroundColor: colors.ground },
    mark: { width: FACE, alignItems: "center" },
    // The right end where the search key over Notes is.
    top: { position: "absolute", top: 0, left: 0, right: 0, height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", paddingLeft: space.x3, paddingRight: space.x4 },
    grow: { flex: 1 },
  });
