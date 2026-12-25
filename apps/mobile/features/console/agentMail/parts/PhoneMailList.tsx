/** Mail as one of the phone's tabs: what waits on the reader, then their chats (the mocks approved on 2026-12-24). Tex is a tab of its own; only where it is not does it lead the chats. */

import { useMemo, type ReactNode } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../../../design/components/Icon";
import { Loading } from "../../../design/components/Loading";
import { layout, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { barGapFor, barRoomFor } from "../../phoneShell/barRoom";
import { HeadFade } from "../../phoneShell/PageFades";
import { PhoneKey } from "../../phoneShell/PhoneKeys";
import { PhoneRow, PhoneSection, PhoneTitle } from "../../phoneShell/PhoneRow";
import { useBotStates } from "../data/botState";
import { namesOf, seatLine, shownSides, useBotCards } from "../data/names";
import { sectionsOf, unpinned } from "../data/pins";
import { mayQuiet, type QuietActs } from "../data/quiet";
import { rowSays } from "../data/rowSays";
import type { Listed } from "../data/store";
import type { AskRow, ChatRow, MailParty, PeopleMap } from "../data/types";
import { nameOf, rowTime } from "../data/words";
import { DidNotLoad } from "./Bits";
import { ChatActs, type Holds } from "./ChatActs";
import { ChatFace, TexFace } from "./Faces";
import type { TexTile } from "./MailList";
import { useListActs } from "./useListActs";

/** How many asks the list leads with; the rest are behind one row. */
const ASKS_SHOWN = 4;
const FACE = 40;

type Line = { key: string; draw: "head"; words: string } | { key: string; draw: "ask"; ask: AskRow } | { key: string; draw: "all" } | { key: string; draw: "tex" } | { key: string; draw: "chat"; row: ChatRow };

/** The list, top to bottom. A chat already named by an ask over it is not said twice. */
export function phoneMailLines({ asks, waiting, tex, pins, rows }: { asks: readonly AskRow[]; waiting: number; tex: boolean; pins: readonly ChatRow[]; rows: readonly ChatRow[] }): Line[] {
  const led = asks.slice(0, ASKS_SHOWN);
  const said = new Set(led.map((ask) => ask.chat));
  const latest = (a: ChatRow, b: ChatRow) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0);
  const unsaid = (row: ChatRow) => !said.has(row.chat);
  // Somebody there is no mail with yet is found with the New key, not listed, unless the reader put them here.
  const chats = unpinned(rows, pins).sort(latest).filter((row) => row.last_at !== "" && unsaid(row));
  const { pinned, sections } = sectionsOf(pins.filter(unsaid));
  const line = (row: ChatRow) => ({ key: `c:${row.chat}`, draw: "chat" as const, row });
  return [
    ...(waiting === 0 ? [] : [{ key: "h:wait", draw: "head" as const, words: "Waiting on you" }]),
    ...led.map((ask) => ({ key: `a:${ask.ask}`, draw: "ask" as const, ask })),
    ...(waiting > led.length ? [{ key: "all", draw: "all" as const }] : []),
    ...(pinned.length === 0 ? [] : [{ key: "h:pinned", draw: "head" as const, words: "Pinned" }, ...pinned.map(line)]),
    ...sections.flatMap((each) => [{ key: `h:in:${each.name}`, draw: "head" as const, words: each.name }, ...each.rows.map(line)]),
    { key: "h:chats", draw: "head", words: "Chats" },
    ...(tex ? [{ key: "tex", draw: "tex" as const }] : []),
    ...chats.map(line),
  ];
}

export function PhoneMailList({
  list,
  pins,
  people,
  now,
  asks,
  waiting,
  tex,
  status,
  ways,
  onAsk,
  onAsks,
  onTex,
  onChat,
  onExpect,
  onMore,
  onRetry,
  onFind,
  onPin,
  quiet,
}: {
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
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const insets = useSafeAreaInsets();
  useBotCards();
  useBotStates();
  const lines = useMemo(() => phoneMailLines({ asks: asks ?? [], waiting, tex: tex !== null, pins, rows: list.rows ?? [] }), [asks, waiting, tex, pins, list.rows]);
  const face = (parties: readonly MailParty[]) => <ChatFace parties={parties} size={FACE} ground={colors.ground} />;

  const { names, pin, move, mute, unread, name, foot } = useListActs({ pins, people, onPin, quiet });
  const placed = new Map(pins.map((row) => [row.chat, row]));
  /** Held, it offers what the three dots do on a computer. */
  const held = (row: ChatRow, says: string, children: (holds: Holds) => ReactNode) => {
    const filed = placed.get(row.chat)?.filed;
    return (
      <ChatActs
        chat={row.chat}
        name={says}
        pinned={placed.has(row.chat) && filed === undefined}
        onPin={(byKey) => pin(row, byKey)}
        sections={{ names, mine: filed, onMove: (to, byKey) => move(row, to, byKey), onNew: (byKey) => name(row, byKey) }}
        quiet={mayQuiet(row) ? { muted: row.muted === true, onMute: (byKey) => mute(row, byKey), onUnread: row.unread ? null : () => unread(row) } : undefined}
        dots={null}
      >
        {children}
      </ChatActs>
    );
  };

  const draw = (line: Line) => {
    if (line.draw === "head") return <PhoneSection>{line.words}</PhoneSection>;
    if (line.draw === "all") return <PhoneRow mark={<View style={styles.mark}><Icon name="clock" size={20} color={colors.muted} /></View>} title={`See all ${waiting}`} end={<Icon name="chevronRight" size={16} color={colors.muted} />} onPress={onAsks} testID="phone-mail-asks" />;
    if (line.draw === "tex") return <PhoneRow mark={<TexFace size={FACE} />} title="Tex" sub={tex?.waiting ? "Tex needs your yes" : tex?.working ? "Working on it" : "Ask anything"} waits={tex?.waiting === true} onPress={onTex} testID="phone-mail-tex" />;
    if (line.draw === "ask") {
      const from: MailParty = people[line.ask.from] ?? { id: line.ask.from, name: nameOf(line.ask.from, people), seat: "", kind: "person" };
      return <PhoneRow mark={face([from])} title={namesOf([from])} aside={seatLine(from)} sub={line.ask.topic || "Has a question"} waits strong end={rowTime(line.ask.since, now)} onPress={() => onAsk(line.ask)} testID={`phone-mail-ask-${line.ask.ask}`} />;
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
    <View style={styles.root} testID="agent-mail-list">
      <FlatList
        data={ways === null ? lines : []}
        keyExtractor={(line) => line.key}
        renderItem={({ item }) => draw(item)}
        initialNumToRender={14}
        onEndReached={onMore}
        contentContainerStyle={{ paddingTop: layout.phoneTopBar, paddingBottom: barRoomFor(insets.bottom) }}
        ListHeaderComponent={
          <PhoneTitle>Mail</PhoneTitle>
        }
        ListFooterComponent={
          ways !== null ? <View style={styles.ways}>{ways}</View> : list.failed ? <DidNotLoad what={list.rows === null ? "Your mail" : "The rest"} retry={onRetry} place="line" /> : list.loading && list.rows === null ? <Loading words="Loading your mail" place="pane" /> : null
        }
        testID="agent-mail-rows"
      />
      <View style={[styles.foot, { bottom: barGapFor(insets.bottom) + layout.phoneTabBar + space.x1 }]} pointerEvents="box-none">{foot({ touch: true, style: styles.said })}</View>
      <HeadFade padded />
      <View style={styles.top} pointerEvents="box-none">
        <View style={styles.grow} pointerEvents="none" />
        {status}
        <PhoneKey icon="search" label="Search mail" onPress={onFind} testID="agent-mail-find" />
      </View>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, minHeight: 0, backgroundColor: colors.ground },
    ways: { paddingTop: space.x4 },
    foot: { position: "absolute", left: 0, right: 0 },
    said: { paddingHorizontal: space.x4, paddingVertical: space.x2, backgroundColor: colors.ground },
    mark: { width: FACE, alignItems: "center" },
    // The right end where the search key over Notes is.
    top: { position: "absolute", top: 0, left: 0, right: 0, height: layout.phoneTopBar, flexDirection: "row", alignItems: "center", paddingLeft: space.x3, paddingRight: space.x4 },
    grow: { flex: 1 },
  });
