/** The first column: Tex and Needs you, the pinned chats, the reader's sections, then the rest of the chats of Inbox or Team. */

import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View, type NativeScrollEvent } from "react-native";
import { Icon } from "../../../design/components/Icon";
import { PickedName } from "../../../design/components/PickedName";
import { PressRow } from "../../../design/components/PressRow";
import { Text } from "../../../design/components/Text";
import { UndoLine } from "../../../design/components/UndoLine";
import { ViewSwitch } from "../../../design/components/ViewSwitch";
import { radii, space, touchType } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useHoverTitle } from "../../../design/useHoverTitle";
import { useBotStates } from "../data/botState";
import type { Listed } from "../data/store";
import type { ChatRow, MailView, PeopleMap } from "../data/types";
import { isYours, peopleKnown, sharedNames, useBotCards, yourPeople } from "../data/names";
import { rowTime } from "../data/words";
import { NOT_MOVED, NOT_PINNED, NOT_UNPINNED, sectionsOf, unpinned } from "../data/pins";
import { rowSays } from "../data/rowSays";
import { useRows } from "../data/useRows";
import { useSteady } from "../data/useSteady";
import { Loading } from "../../../design/components/Loading";
import { BackKey, Bar, DidNotLoad, Head, Key, listInset, Named, Waiting } from "./Bits";
import { mayQuiet, type QuietActs } from "../data/quiet";
import { ChatActs, NOT_HELD, type Holds } from "./ChatActs";
import { ChatFace, TexFace } from "./Faces";
import { AsksRing, asksWords, FACE, FaceKeys, FacePins, FaceTile, StripKey, Tile, TileRow, texWords } from "./FaceStrip";
import { useMailLook } from "./look";
import { NameSection } from "./NameSection";
import { usePhoneShell } from "../../phoneShell/PhoneShellContext";
import type { FirstWays } from "./FirstTime";
import { FacePinned, placeWords } from "./Pins";

/** How long the line that says where a chat went stays (UI guide, 6 motion). */
const SAID_MS = 8_000;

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
  pins,
  people,
  open,
  asksOpen,
  texOpen,
  asks,
  tex,
  status,
  onBack,
  onAsks,
  now,
  onTex,
  onChat,
  onExpect,
  onPin,
  ways,
  quiet,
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
  /** The chats the reader pinned or put in a section, over either view. */
  pins: readonly ChatRow[];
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
  /** The time, to the hour: a row says when its last mail came. */
  now: number;
  onTex: () => void;
  onChat: (row: ChatRow) => void;
  /** A pointer rests on this row, or a finger is on it: it is probably next. */
  onExpect?: (row: ChatRow) => void;
  /** Pinned, put in a section, or taken out of either; answers why not, where the server would not. */
  onPin: (row: ChatRow, on: boolean, section?: string) => Promise<string | null>;
  /** Nobody is here yet. */
  ways: FirstWays | null;
  /** Muted, or marked unread. */
  quiet: QuietActs;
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
  const rows = unpinned(list.rows ?? [], pins);
  const shared = sharedNames(rows);
  const press = useSteady(onChat);
  const expect = useSteady((each: ChatRow) => onExpect?.(each));
  const known = peopleKnown();
  const drawn = useRows();
  const [said, setSaid] = useState<{ words: string; undo?: () => void } | null>(null);
  useEffect(() => {
    if (said?.undo === undefined) return;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);
  const { pinned, sections } = useMemo(() => sectionsOf(pins), [pins]);
  // The same list until a section comes or goes, so a chat that moves draws no other row again.
  const held = sections.map(({ name }) => name).join("\n");
  const names = useMemo(() => (held === "" ? [] : held.split("\n")), [held]);
  const [naming, setNaming] = useState<{ row: ChatRow; byKey: boolean } | null>(null);
  const place = (each: ChatRow, on: boolean, byKey: boolean, section?: string) => {
    const was = pins.find((row) => row.chat === each.chat);
    // P puts a plain pin back. Out of a section it can't, so the line says what happened and takes it back.
    const words = section !== undefined ? `Moved to ${section}.` : was?.filed !== undefined ? (on ? `Pinned, and out of ${was.filed}.` : `Out of ${was.filed}.`) : null;
    setSaid(words === null ? null : { words, undo: () => {
      setSaid(null);
      void onPin(each, was !== undefined, was?.filed).then((problem) => problem !== null && setSaid({ words: problem }));
    } });
    void onPin(each, on, section).then((problem) => problem !== null && setSaid({ words: words !== null && (problem === NOT_PINNED || problem === NOT_UNPINNED) ? NOT_MOVED : problem }));
    if (byKey) focusChat(each.chat);
  };
  const pin = useSteady((each: ChatRow, byKey: boolean) => place(each, !pinned.some((row) => row.chat === each.chat), byKey));
  const move = useSteady((each: ChatRow, to: string | null, byKey: boolean) => place(each, to !== null, byKey, to ?? undefined));
  const mute = useSteady((each: ChatRow, byKey: boolean) => {
    const on = each.muted !== true;
    const tell = (words: string) => setSaid({ words, undo: () => {
      setSaid(null);
      void quiet.mute({ chat: each.chat }, !on).then((problem) => problem !== null && setSaid({ words: problem }));
    } });
    void quiet.mute({ chat: each.chat }, on).then((problem) => (problem !== null ? setSaid({ words: problem }) : tell(`${rowSays(each, people, false).name} is ${on ? "muted" : "no longer muted"}.`)));
    if (byKey) focusChat(each.chat);
  });
  const unread = useSteady((each: ChatRow) => void quiet.unread(each).then((problem) => setSaid(problem === null ? null : { words: problem })));
  const name = useSteady((each: ChatRow, byKey: boolean) => setNaming({ row: each, byKey }));
  const row = (each: ChatRow, at: number, seat = shared.has(each.chat)) =>
    at >= drawn ? null : <ChatLine key={each.chat} faces={faces} row={each} people={people} known={known} seat={seat} now={now} on={open === each.chat} onChat={press} onExpect={expect} onPin={pin} names={names} onMove={move} onNew={name} onMute={mute} onUnread={unread} />;
  /** One the reader put where it is, in either view. */
  const placed = (each: ChatRow) => <ChatLine key={each.chat} placed row={each} people={people} known={known} seat now={now} on={open === each.chat} onChat={press} onExpect={expect} onPin={pin} names={names} onMove={move} onNew={name} onMute={mute} onUnread={unread} />;
  const yours = yourPeople(rows);
  const others = rows.filter((each) => !isYours(each));
  return (
    <View
      style={[styles.column, look.compact && styles.columnTouch]}
      // Under a pointer the rows keep their places; leaving puts them in order.
      onPointerEnter={(event) => event.nativeEvent.pointerType !== "touch" && onHold(true)}
      onPointerLeave={() => onHold(resting.current > 0)}
      testID="agent-mail-list"
    >
      {faces ? (
        <>
          <View style={styles.stripTop}>
            <BackKey to="notes" onPress={onBack} testID="agent-mail-back" />
          </View>
          <FacePins tex={tex} texOpen={texOpen} onTex={onTex} asks={asks} asksOpen={asksOpen} onAsks={onAsks} />
        </>
      ) : (
        <>
          <Bar>
            <BackKey to="notes" onPress={onBack} testID="agent-mail-back" />
            {ways !== null && !ways.team && view === "inbox" ? (
              <Text role="heading" aria-level={1} style={[styles.ink, styles.bold, styles.views, { fontSize: look.compact ? touchType.lede : look.row }]} testID="agent-mail-view">Inbox</Text>
            ) : (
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
            )}
            <View style={styles.grow} />
            {look.compact ? status : null}
            {look.compact ? null : (
              <>
                <Key icon="search" label="Search" onPress={onFind} testID="agent-mail-find" />
                <Key icon="compose" label="New message" onPress={onNew} testID="agent-mail-new" />
              </>
            )}
          </Bar>
          <TileRow>
            {tex === null ? null : (
              <Tile label={texWords(tex)} words="Tex" on={texOpen} waits={tex.waiting} onPress={onTex} testID="agent-mail-tex">
                <TexFace size={FACE} />
              </Tile>
            )}
            {ways !== null ? null : (
              <Tile label={asksWords(asks)} words="Needs you" on={asksOpen} onPress={onAsks} testID="agent-mail-asks">
                <AsksRing asks={asks} />
              </Tile>
            )}
          </TileRow>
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
        {faces ? (
          <FacePinned pins={pins} people={people} open={open} onChat={press} onPin={pin} />
        ) : (
          <>
            {pinned.length === 0 ? null : <Head words="Pinned" first quiet inset={space.x2} />}
            {pinned.map(placed)}
            {sections.map((each, at) => (
              <Fragment key={each.name}>
                <Head words={each.name} first={at === 0 && pinned.length === 0} quiet inset={space.x2} />
                {each.rows.map(placed)}
              </Fragment>
            ))}
          </>
        )}
        {faces && pins.length > 0 && rows.length > 0 ? <View style={styles.stripLine} /> : null}
        {view === "team" ? (
          <>
            {pins.length > 0 && rows.length > 0 && !faces ? <Head words="Others" quiet inset={space.x2} /> : null}
            {rows.map((each, at) => row(each, at))}
          </>
        ) : (
          <>
            {yours.length > 0 && !faces ? <Head words="Your people" first={pins.length === 0} quiet inset={space.x2} /> : null}
            {yours.map((each, at) => row(each, at, true))}
            {others.length > 0 && !faces ? <Head words="Others" first={yours.length === 0 && pins.length === 0} quiet inset={space.x2} /> : null}
            {others.length > 0 && yours.length > 0 && faces ? <View style={styles.stripLine} /> : null}
            {others.map((each, at) => row(each, yours.length + at))}
          </>
        )}
        {faces ? (
          <StripState list={list} onRetry={onRetry} />
        ) : (
          <>
            {list.failed ? <DidNotLoad what={list.rows === null ? "Your mail" : "The rest"} retry={onRetry} place={list.rows === null ? "pane" : "line"} /> : null}
            {list.loading && list.rows === null ? <Loading words="Loading your mail" place="pane" /> : null}
            {list.loading && list.rows !== null && list.next !== null ? <Loading style={listInset} words="Loading more" testID="agent-mail-more" /> : null}
            {ways !== null && view === "inbox" ? (ways.screen === null ? null : <View style={styles.ways}>{ways.screen}</View>) : list.rows?.length === 0 && !list.loading ? <Text style={[styles.muted, { fontSize: look.sub }]}>No mail yet</Text> : null}
          </>
        )}
      </ScrollView>
      {said === null ? null : <UndoLine message={said.words} onUndo={said.undo} touch={look.compact} style={styles.said} testID="agent-mail-pin-said" undoTestID="agent-mail-pin-undo" />}
      {naming === null ? null : (
        <NameSection
          chat={rowSays(naming.row, people, false).name}
          names={names}
          onName={(to) => {
            setNaming(null);
            place(naming.row, true, naming.byKey, to);
          }}
          onCancel={() => {
            setNaming(null);
            focusChat(naming.row.chat);
          }}
        />
      )}
      {faces ? <FaceKeys onFind={onFind} onNew={onNew} /> : null}
      {look.compact ? (
        <View style={styles.keys}>
          <BottomKey icon="search" label="Search" onPress={onFind} color={colors.accent} />
          <BottomKey icon="compose" label="New" onPress={onNew} color={colors.accent} />
        </View>
      ) : null}
    </View>
  );
}

/** The keyboard goes with a chat it moved, once the chat is drawn in its new place. */
function focusChat(chat: string) {
  if (Platform.OS !== "web") return;
  requestAnimationFrame(() => [...document.querySelectorAll<HTMLElement>("[data-testid]")].find((each) => each.dataset.testid === `agent-mail-chat-${chat}`)?.focus());
}

/** What the list says about itself, in a column too narrow for its words. */
function StripState({ list, onRetry }: { list: Listed<ChatRow>; onRetry: () => void }) {
  if (list.failed) return <View style={bottom.state} role="alert"><StripKey icon="undo" label={`${list.rows === null ? "Your mail" : "The rest"} didn’t load. Try again`} onPress={onRetry} testID="agent-mail-strip-retry" /></View>;
  return list.loading && (list.rows === null || list.next !== null) ? <Loading words="Loading your mail" wordless style={bottom.state} /> : null;
}

function BottomKey({ icon, label, onPress, color }: { icon: "search" | "compose"; label: string; onPress: () => void; color: string }) {
  return (
    <PressRow accessibilityLabel={label} onPress={onPress} radius={radii.control} style={bottom.key} testID={`agent-mail-key-${label.toLowerCase()}`}>
      <Icon name={icon} size={20} color={color} />
      <Text style={{ fontSize: touchType.ui, color }}>{label}</Text>
    </PressRow>
  );
}

const NO_NAMES: readonly string[] = [];

interface ChatLineProps {
  faces?: boolean;
  row: ChatRow;
  people: PeopleMap;
  /** `peopleKnown()`: the row's names can change when this does. */
  known: unknown;
  seat: boolean;
  /** The time, to the hour; absent where a row says no time. */
  now?: number;
  on: boolean;
  onChat: (row: ChatRow) => void;
  onExpect?: (row: ChatRow) => void;
  /** It is under Pinned or a section, where the reader put it. */
  placed?: boolean;
  /** Absent where a chat is only found, not kept. */
  onPin?: (row: ChatRow, byKey: boolean) => void;
  /** The reader's sections, and into or out of one. */
  names?: readonly string[];
  onMove?: (row: ChatRow, to: string | null, byKey: boolean) => void;
  onNew?: (row: ChatRow, byKey: boolean) => void;
  onMute?: (row: ChatRow, byKey: boolean) => void;
  onUnread?: (row: ChatRow) => void;
}

/**
 * One chat: a face and a name, marked when it waits and heavier when it holds something unread. Drawn again only when
 * what it is given changes: pressing one chat draws that row and the one left, not the list.
 */
export const ChatLine = memo(function ChatLine({ row, people, seat, now, on, onChat, onExpect, onPin, names = NO_NAMES, onMove, onNew, onMute, onUnread, placed = false, faces = false }: ChatLineProps) {
  useBotCards();
  const onPress = () => onChat(row);
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  useBotStates();
  const { name, shown, seat: title, trouble, waits, mark, unread, label: says } = rowSays(row, people, seat);
  const label = placed ? `${says}. ${placeWords(row)}` : says;
  const pinned = placed && row.filed === undefined;
  const sections = onMove === undefined || onNew === undefined ? undefined : { names, mine: placed ? row.filed : undefined, onMove: (to: string | null, byKey: boolean) => onMove(row, to, byKey), onNew: (byKey: boolean) => onNew(row, byKey) };
  const quiet = onMute === undefined || onUnread === undefined || !mayQuiet(row) ? undefined : { muted: row.muted === true, onMute: (byKey: boolean) => onMute(row, byKey), onUnread: row.unread ? null : () => onUnread(row) };
  /** It waits on the reader: a reply arrow says so, in place of the clock. */
  const mine = mark === "yours";
  const fresh = row.unread || unread !== null;
  // In the phone's tabs an unread chat is its bold name alone, as its list draws it: no box behind the row.
  const shell = usePhoneShell() !== null;
  const time = now === undefined || row.last_at === "" ? "" : rowTime(row.last_at, now);
  const box = useRef<View>(null);
  useHoverTitle(box, trouble === null ? null : `${name}. ${trouble}`);
  const acting = (dots: typeof DOTS | null, draw: (holds: Holds) => ReactNode) =>
    onPin === undefined ? draw(NOT_HELD) : <ChatActs chat={row.chat} name={name} pinned={pinned} onPin={(byKey) => onPin(row, byKey)} sections={sections} quiet={quiet} dots={dots}>{draw}</ChatActs>;
  const ground = (lit: boolean) => (lit ? colors.rowSelected : shell ? colors.ground : look.compact ? colors.noteSheet : colors.chromeSurface);
  if (faces) {
    return acting(null, () => (
      <FaceTile label={label} on={on} mark={mark} onPress={onPress} testID={`agent-mail-chat-${row.chat}`}>
        <ChatFace parties={row.with} size={40} ground={ground(on)} />
      </FaceTile>
    ));
  }
  return acting(DOTS, (holds) => (
    <View ref={box}>
      <PressRow
        accessibilityLabel={label}
        onPress={onPress}
        onIntent={() => onExpect?.(row)}
        onLongPress={holds.onLongPress}
        delayLongPress={holds.delayLongPress}
        selected={on}
        radius={look.compact ? radii.card : radii.control}
        style={[styles.row, { height: look.chat }, look.compact && styles.rowTouch, fresh && !shell && styles.fresh, holds.over && styles.on]}
        hoverStyle={styles.hover}
        testID={`agent-mail-chat-${row.chat}`}
      >
        <ChatFace parties={row.with} size={look.face} ground={ground(holds.over)} />
        <View style={styles.words}>
          <View style={styles.name}>
            {waits !== null && !mine ? (
              <Waiting {...shown} size={look.row} bold open={on} />
            ) : (
              <PickedName on={on} seed={`chat:${row.chat}`}>
                <Named {...shown} style={[fresh || on ? styles.ink : styles.read, { fontSize: look.row, lineHeight: 20 }, (fresh || on) && styles.bold]} />
              </PickedName>
            )}
          </View>
          {title === "" ? null : (
            <Text numberOfLines={1} style={[styles.muted, styles.seat, { fontSize: look.seat, lineHeight: 20 }]}>
              {title}
            </Text>
          )}
        </View>
        {/* The three dots take their place, and the row's words keep theirs. */}
        <View style={[styles.end, holds.dots && styles.under]}>
          {mine ? <Icon name="reply" size={16} color={colors.text} /> : null}
          {row.muted === true ? <Icon name="bellOff" size={16} color={colors.muted} /> : null}
          {time === "" ? null : <Text style={[fresh ? styles.ink : styles.muted, fresh && styles.bold, styles.unread, { fontSize: look.seat, lineHeight: 20 }]}>{time}</Text>}
        </View>
      </PressRow>
    </View>
  ));
});

const DOTS = { right: space.x1, size: 28 } as const;
const bottom = StyleSheet.create({ key: { flexDirection: "row", alignItems: "center", gap: space.x2, height: 48, paddingHorizontal: space.x6 }, state: { alignItems: "center", paddingVertical: space.x3 } });
const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    column: { flex: 1, minHeight: 0, backgroundColor: colors.chromeSurface },
    columnTouch: { backgroundColor: colors.noteSheet },
    grow: { flex: 1 },
    views: { marginLeft: space.x1 },
    rows: { paddingHorizontal: space.x2, paddingTop: space.x1, paddingBottom: space.x3 },
    stripTop: { height: 48, flexShrink: 0, alignItems: "center", justifyContent: "center" },
    stripRows: { gap: space.x1, paddingBottom: space.x3 },
    stripLine: { height: 1, marginVertical: space.x1, marginHorizontal: space.x4, backgroundColor: colors.line },
    row: { flexDirection: "row", alignItems: "center", gap: space.x2, marginTop: space.x1, paddingHorizontal: space.x2, borderRadius: radii.control },
    fresh: { backgroundColor: colors.chipFill },
    read: { color: colors.text2 },
    end: { flexDirection: "row", alignItems: "center", gap: space.x2, flexShrink: 0 },
    rowTouch: { gap: space.x3, borderRadius: radii.card },
    hover: { backgroundColor: colors.rowSelected },
    on: { backgroundColor: colors.rowSelected },
    words: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: space.x2 },
    // The position gives way before the name does.
    name: { flexShrink: 1, minWidth: 0 },
    seat: { flexGrow: 1, flexShrink: 1_000_000, flexBasis: "auto", minWidth: 0 },
    ink: { color: colors.text },
    bold: { fontWeight: "600" },
    unread: { flexShrink: 0, fontVariant: ["tabular-nums"] },
    under: { opacity: 0 },
    muted: { color: colors.muted },
    ways: { paddingTop: space.x6 },
    said: { paddingHorizontal: space.x4, paddingVertical: space.x2 },
    keys: { flexDirection: "row", justifyContent: "space-around", alignItems: "center", height: 56, flexShrink: 0, borderTopWidth: 1, borderTopColor: colors.line },
  });
