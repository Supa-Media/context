/** The first column: Tex and Asks pinned, then the chats of Inbox or Team. */

import { memo, useRef, type ReactNode } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, View, type NativeScrollEvent } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { radii, space, touchType } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import type { Listed } from "../data/store";
import type { ChatRow, MailView, PeopleMap } from "../data/types";
import { chatName, isDirect, namesOf, peopleKnown, seatLine, sharedNames, useBotCards } from "../data/names";
import { useRows } from "../data/useRows";
import { useSteady } from "../data/useSteady";
import { nameOf, NOT_GONE, unreadWords } from "../data/words";
import { Bar, DidNotLoad, Head, Key, Named, Waiting, Working } from "./Bits";
import { ChatFace, TexFace } from "./Faces";
import { asksWords, FaceKeys, FacePins, FaceTile, StripKey, texWords } from "./FaceStrip";
import { useMailLook } from "./look";

/** Whether a list has been scrolled to within a screen of its end. */
export const nearEnd = ({ contentOffset, contentSize, layoutMeasurement }: NativeScrollEvent): boolean =>
  contentSize.height - layoutMeasurement.height - contentOffset.y < layoutMeasurement.height;

export interface TexTile {
  /** It is working on something now. */
  working: boolean;
  /** It is waiting for a yes. */
  waiting: boolean;
}

export function MailList({
  faces = false,
  view,
  onView,
  list,
  people,
  open,
  asksOpen,
  texOpen,
  asks,
  tex,
  status,
  onBack,
  onAsks,
  onTex,
  onChat,
  onExpect,
  onMore,
  onRetry,
  onHold,
  onFind,
  onNew,
}: {
  /** Faces alone, for a column dragged narrow. */
  faces?: boolean;
  view: MailView;
  onView: (view: MailView) => void;
  list: Listed<ChatRow>;
  people: PeopleMap;
  /** The chat on screen, or null. */
  open: string | null;
  asksOpen: boolean;
  texOpen: boolean;
  /** How many wait on the reader; null until known. */
  asks: number | null;
  tex: TexTile | null;
  /** "Updating" or "Offline", in the phone's bar. */
  status: ReactNode;
  onBack: () => void;
  onAsks: () => void;
  onTex: () => void;
  onChat: (row: ChatRow) => void;
  /** A pointer rests on this row, or a finger is on it: it is probably next. */
  onExpect?: (row: ChatRow) => void;
  onMore: () => void;
  onRetry: () => void;
  onHold: (held: boolean) => void;
  onFind: () => void;
  onNew: () => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const resting = useRef(0);
  const rows = list.rows ?? [];
  const shared = sharedNames(rows);
  const press = useSteady(onChat);
  const expect = useSteady((each: ChatRow) => onExpect?.(each));
  const known = peopleKnown();
  const drawn = useRows();
  const row = (each: ChatRow, at: number, seat = shared.has(each.chat)) =>
    at >= drawn ? null : <ChatLine key={each.chat} faces={faces} row={each} people={people} known={known} seat={seat} on={open === each.chat} onChat={press} onExpect={expect} />;
  const directs = rows.filter(isDirect);
  const others = rows.filter((each) => !isDirect(each));
  const tile = look.compact ? 72 : 60;
  return (
    <View
      style={styles.column}
      // Under a pointer the rows keep their places; leaving puts them in order.
      onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && onHold(true)}
      onPointerLeave={() => onHold(resting.current > 0)}
      testID="agent-mail-list"
    >
      {faces ? (
        <>
          <View style={styles.stripTop}>
            <StripKey icon="chevronLeft" label="Back to notes" onPress={onBack} testID="agent-mail-back" />
          </View>
          <FacePins tex={tex} texOpen={texOpen} onTex={onTex} asks={asks} asksOpen={asksOpen} onAsks={onAsks} />
        </>
      ) : (
        <>
          <Bar style={look.compact ? undefined : styles.bar}>
            <Key icon="chevronLeft" label="Back to notes" onPress={onBack} testID="agent-mail-back" />
            <ViewSwitch
              options={[{ value: "inbox", label: "Inbox" }, { value: "team", label: "Team" }] as const}
              value={view}
              onChange={onView}
              label="Whose mail"
              minOptionHeight={look.compact ? 44 : undefined}
              labelSize={look.compact ? touchType.lede : look.row}
              style={styles.views}
              testID="agent-mail-view"
            />
            <View style={styles.grow} />
            {look.compact ? status : null}
            {look.compact ? null : (
              <>
                <Key icon="search" label="Search" onPress={onFind} testID="agent-mail-find" />
                <Key icon="compose" label="New message" onPress={onNew} testID="agent-mail-new" />
              </>
            )}
          </Bar>
          <View style={styles.pins}>
            {tex === null ? null : (
              <PressRow accessibilityLabel={texWords(tex)} onPress={onTex} selected={texOpen} radius={radii.tile} style={styles.tile} hoverStyle={styles.hover} selectedStyle={styles.on} testID="agent-mail-tex">
                <TexFace size={tile} />
                {tex.waiting ? <Waiting words="Tex" size={look.row} style={styles.middle} /> : <Text style={[styles.ink, { fontSize: look.row }]}>{tex.working ? "Tex is working" : "Tex"}</Text>}
              </PressRow>
            )}
            <PressRow accessibilityLabel={asksWords(asks)} onPress={onAsks} selected={asksOpen} radius={radii.tile} style={styles.tile} hoverStyle={styles.hover} selectedStyle={styles.on} testID="agent-mail-asks">
              <View style={[styles.count, { width: tile, height: tile }]}>
                <Text style={[styles.number, look.compact && styles.numberTouch]}>{asks === null ? "" : asks}</Text>
              </View>
              <Text style={[styles.ink, { fontSize: look.row }]}>Asks</Text>
            </PressRow>
          </View>
        </>
      )}
      <ScrollView
        style={styles.grow}
        contentContainerStyle={faces ? styles.stripRows : styles.rows}
        showsVerticalScrollIndicator={!faces}
        scrollEventThrottle={64}
        onScroll={(event) => {
          resting.current = Math.max(0, event.nativeEvent.contentOffset.y);
          if (resting.current > 0) onHold(true);
          else if (look.compact) onHold(false);
          if (nearEnd(event.nativeEvent)) onMore();
        }}
        testID="agent-mail-rows"
      >
        {view === "team" ? (
          rows.map((each, at) => row(each, at))
        ) : (
          <>
            {directs.length > 0 && !faces ? <Head words="Your directs" first inset={10} /> : null}
            {directs.map((each, at) => row(each, at, true))}
            {others.length > 0 && !faces ? <Head words="Other chats" first={directs.length === 0} inset={10} /> : null}
            {others.length > 0 && directs.length > 0 && faces ? <View style={styles.stripLine} /> : null}
            {others.map((each, at) => row(each, directs.length + at))}
          </>
        )}
        {faces ? (
          <StripState list={list} onRetry={onRetry} />
        ) : (
          <>
            {list.failed ? <DidNotLoad what={list.rows === null ? "Your mail" : "The rest"} retry={onRetry} /> : null}
            {list.loading && list.rows === null ? <Working words="Loading your mail" /> : null}
            {list.loading && list.rows !== null && list.next !== null ? <Working words="Loading more" testID="agent-mail-more" /> : null}
            {list.rows?.length === 0 && !list.loading ? <Text style={[styles.muted, { fontSize: look.sub }]}>No mail yet</Text> : null}
          </>
        )}
      </ScrollView>
      {faces ? <FaceKeys onFind={onFind} onNew={onNew} /> : null}
      {look.compact ? (
        <View style={styles.keys}>
          <BottomKey icon="search" label="Search" onPress={onFind} color={colors.text} />
          <BottomKey icon="compose" label="New" onPress={onNew} color={colors.text} />
        </View>
      ) : null}
    </View>
  );
}

/** What the list says about itself, in a column too narrow for its words. */
function StripState({ list, onRetry }: { list: Listed<ChatRow>; onRetry: () => void }) {
  const colors = useColors();
  if (list.failed) return <View style={bottom.state} role="alert"><StripKey icon="undo" label={`${list.rows === null ? "Your mail" : "The rest"} didn’t load. Try again`} onPress={onRetry} testID="agent-mail-strip-retry" /></View>;
  return list.loading && (list.rows === null || list.next !== null) ? <View style={bottom.state} role="status" aria-label="Loading your mail"><ActivityIndicator size="small" color={colors.accent} /></View> : null;
}

function BottomKey({ icon, label, onPress, color }: { icon: "search" | "compose"; label: string; onPress: () => void; color: string }) {
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} radius={radii.control} style={bottom.key} testID={`agent-mail-key-${label.toLowerCase()}`}>
      <Icon name={icon} size={20} color={color} />
      <Text style={{ fontSize: touchType.ui, color }}>{label}</Text>
    </PressRow>
  );
}

interface ChatLineProps {
  faces?: boolean;
  row: ChatRow;
  people: PeopleMap;
  /** `peopleKnown()`: the row's names can change when this does. */
  known: unknown;
  seat: boolean;
  on: boolean;
  onChat: (row: ChatRow) => void;
  onExpect?: (row: ChatRow) => void;
}

/**
 * One chat: a face and a name, marked when it waits and heavier when it holds something unread. Drawn again only when
 * what it is given changes: pressing one chat draws that row and the one left, not the list.
 */
export const ChatLine = memo(function ChatLine({ row, people, seat, on, onChat, onExpect, faces = false }: ChatLineProps) {
  useBotCards();
  const onPress = () => onChat(row);
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const shown = chatName(row.with, row.title);
  const name = row.title ?? namesOf(row.with);
  const waits = row.refused === true ? NOT_GONE : row.waiting_on_you ? "Waiting on you" : row.overdue === true ? `Waiting on ${nameOf(row.waiting_on, people)}` : null;
  const title = row.with[0] === undefined ? "" : seatLine(row.with[0]);
  const unread = unreadWords(row);
  const label = [name, seat && title !== "" ? title : null, waits, unread !== null ? `${unread} unread` : row.unread ? "New mail" : null].filter(Boolean).join(". ");
  if (faces) {
    return (
      <FaceTile label={label} on={on} waits={waits !== null} onPress={onPress} testID={`agent-mail-chat-${row.chat}`}>
        <ChatFace parties={row.with} size={40} ground={on ? colors.surface3 : colors.surface} />
      </FaceTile>
    );
  }
  return (
    <PressRow
      accessibilityLabel={label}
      onPress={onPress}
      onIntent={() => onExpect?.(row)}
      selected={on}
      radius={radii.card}
      style={[styles.row, { height: look.compact ? 68 : 56 }]}
      hoverStyle={styles.hover}
      selectedStyle={styles.on}
      testID={`agent-mail-chat-${row.chat}`}
    >
      <ChatFace parties={row.with} size={look.compact ? 48 : 40} ground={on ? colors.surface3 : colors.surface} />
      <View style={styles.words}>
        {waits !== null ? (
          <Waiting {...shown} size={look.row} bold />
        ) : (
          <Named {...shown} style={[styles.ink, { fontSize: look.row, lineHeight: 20 }, row.unread && styles.bold]} />
        )}
        {seat && title !== "" ? (
          <Text numberOfLines={1} style={[styles.muted, { fontSize: look.sub, lineHeight: 20 }]}>
            {title}
          </Text>
        ) : null}
      </View>
      {unread === null ? null : <Text style={[styles.ink, styles.bold, styles.unread, { fontSize: look.row, lineHeight: 20 }]} testID="agent-mail-unread">{unread}</Text>}
    </PressRow>
  );
});

const bottom = StyleSheet.create({ key: { flexDirection: "row", alignItems: "center", gap: space.x2, height: 48, paddingHorizontal: space.x6 }, state: { alignItems: "center", paddingVertical: space.x3 } });
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { flex: 1, minHeight: 0, backgroundColor: colors.surface },
    grow: { flex: 1 },
    bar: { paddingHorizontal: space.x2 },
    views: { marginLeft: space.x1 },
    pins: { flexDirection: "row", justifyContent: "center", gap: space.x2, paddingTop: 14, paddingBottom: 18 },
    tile: { alignItems: "center", gap: 10, minWidth: 112, paddingTop: space.x3, paddingBottom: 14, paddingHorizontal: space.x5, borderRadius: radii.tile },
    count: { alignItems: "center", justifyContent: "center", borderRadius: radii.pill, borderWidth: 1.5, borderColor: colors.text },
    middle: { alignSelf: "center" },
    numberTouch: { fontSize: touchType.title, lineHeight: 34 },
    number: { fontSize: touchType.h2, lineHeight: 28, fontWeight: "600", color: colors.text, fontVariant: ["tabular-nums"] },
    rows: { paddingHorizontal: 10, paddingBottom: space.x4 },
    stripTop: { height: 48, flexShrink: 0, alignItems: "center", justifyContent: "center" },
    stripRows: { gap: space.x1, paddingBottom: space.x3 },
    stripLine: { height: 1, marginVertical: space.x1, marginHorizontal: space.x4, backgroundColor: colors.line },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, paddingHorizontal: 10, borderRadius: radii.card },
    hover: { backgroundColor: colors.surface2 },
    on: { backgroundColor: colors.surface3 },
    words: { flex: 1, minWidth: 0 },
    ink: { color: colors.text },
    bold: { fontWeight: "600" },
    unread: { flexShrink: 0, fontVariant: ["tabular-nums"] },
    muted: { color: colors.muted },
    keys: { flexDirection: "row", justifyContent: "space-around", alignItems: "center", height: 64, flexShrink: 0, borderTopWidth: 1, borderTopColor: colors.line },
  });
