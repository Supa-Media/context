/**
 * Agent Mail as an app (SUPA-290): Tex and Asks pinned over the chats of Inbox and Team, a chat opening on its
 * threads, and a thread opening beside them. On a phone each takes the whole screen.
 *
 * It opens on Asks with a pointer, on the list with a finger. The thread and the details panel share the right side,
 * one at a time. Escape closes the topmost thing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { EmptyState } from "../../design/components/EmptyState";
import { PressRow } from "../../design/components/PressRow";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../design/theme";
import type { AskRow, ChatRow, MailParty, MailView, SearchHit } from "./data/types";
import { useMailStore } from "./data/useMailStore";
import { namesOf } from "./data/words";
import { Bar, Key, Waiting } from "./parts/Bits";
import { Details, type OpenFile } from "./parts/Details";
import { ChatFace, TexFace } from "./parts/Faces";
import { FindList } from "./parts/FindList";
import { useMailLook } from "./parts/look";
import { MailList, nearEnd } from "./parts/MailList";
import type { PageLink } from "./parts/MailWords";
import { NO_DRAFT, type Draft } from "./parts/Composer";
import { PagePane } from "./parts/PagePane";
import { ThreadPane, WriteBox } from "./parts/ThreadPane";
import { AskRows, TopicRows } from "./parts/Topics";
import type { MailPorts } from "./ports";

/** What the middle holds. `null` is a phone's list, or a pointer's page before anything is chosen. */
type Place = { kind: "asks" } | { kind: "tex" } | { kind: "chat"; chat: string; parties: MailParty[] } | null;
interface OpenThread {
  thread: string;
  chat: string;
  parties: MailParty[];
}

/** Two presses this close are one double press. */
const DOUBLE_MS = 400;
/** Narrower than this a thread takes the middle whole, its topics a step back. */
const SPLIT_FROM = 900;
/** Narrower than this the page is one column at a time, as on a phone. A computer's narrow window can be. */
const ACROSS_FROM = 620;

export function MailApp({ ports, onBack }: { ports: MailPorts; onBack: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const look = useMailLook();
  const { compact } = look;
  const { store, state } = useMailStore(ports.api, ports.live, ports.saved, ports.me);
  const { people } = state;
  const now = (ports.now ?? Date.now)();
  const [width, setWidth] = useState(ACROSS_FROM + SPLIT_FROM);
  const stacked = compact || width < ACROSS_FROM;
  const measure = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  const [view, setView] = useState<MailView>("inbox");
  const [place, setPlace] = useState<Place>(compact ? null : { kind: "asks" });
  const [open, setOpen] = useState<OpenThread | null>(null);
  const [mode, setMode] = useState<"find" | "new" | null>(null);
  const [page, setPage] = useState<PageLink | null>(null);
  const [info, setInfo] = useState(false);
  const [file, setFile] = useState<OpenFile | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [closedShown, setClosedShown] = useState<Readonly<Record<string, boolean>>>({});
  /** The chat whose only thread opens by itself, once its threads are known. */
  const lone = useRef<string | null>(null);
  const pressed = useRef({ thread: "", at: 0 });

  const chat = place?.kind === "chat" ? place.chat : null;
  const parties = place?.kind === "chat" ? place.parties : (open?.parties ?? []);
  const threads = chat === null ? undefined : state.threads[chat];

  const see = useCallback(
    (next: OpenThread | null) => {
      setOpen(next);
      setPage(null);
      store.watch(next?.thread ?? null);
    },
    [store],
  );
  const go = (next: Place) => {
    setPlace(next);
    see(null);
    setInfo(false);
    setFile(null);
    lone.current = null;
  };
  const openChat = (key: string, with_: MailParty[]) => {
    go({ kind: "chat", chat: key, parties: with_ });
    lone.current = key;
    void store.readThreads(key);
  };
  const showThread = (next: OpenThread) => {
    lone.current = null;
    setInfo(false);
    setFile(null);
    see(next);
  };
  /** A pointer's second press on the open thread hides it, wherever the first one left the row. */
  const pressThread = (next: OpenThread) => {
    const at = Date.now();
    const twice = pressed.current.thread === next.thread && at - pressed.current.at < DOUBLE_MS;
    pressed.current = { thread: next.thread, at };
    if (!stacked && (twice || open?.thread === next.thread)) return hide();
    showThread(next);
  };
  const pressAsk = (ask: AskRow, parties: MailParty[]) => {
    if (ask.thread !== null && ask.chat !== null) pressThread({ thread: ask.thread, chat: ask.chat, parties });
    else if (ask.note !== null) ports.openFull({ path: ask.note });
  };
  const hide = () => {
    lone.current = null;
    see(null);
  };

  // A chat holding one thread opens on it: the list between would hold one row.
  useEffect(() => {
    if (chat === null || lone.current !== chat || threads?.open.rows == null) return;
    const rows = threads.open.rows;
    if (rows.length + threads.closedCount !== 1) {
      lone.current = null;
      return;
    }
    const only = rows[0] ?? threads.closed.rows?.[0];
    if (only === undefined) return;
    lone.current = null;
    see({ thread: only.thread, chat, parties });
    // `parties` belongs to `chat`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, threads, see]);

  // With nothing open the closed ones are the chat, so they are read without a press.
  const wantsClosed = chat !== null && threads?.open.rows != null && threads.closedCount > 0 && threads.closed.rows === null && !threads.closed.loading && !threads.closed.failed && (threads.open.rows.length === 0 || closedShown[chat] === true);
  useEffect(() => {
    if (wantsClosed) void store.readClosed(chat!);
  }, [wantsClosed, chat, store]);

  const changeView = (next: MailView) => {
    if (next === view) return;
    setView(next);
    void store.readChats(next);
    if (compact) return;
    if (next === "inbox") return go({ kind: "asks" });
    const first = state.chats.team.rows?.find((each) => each.overdue !== true) ?? state.chats.team.rows?.[0];
    if (first !== undefined) openChat(first.chat, first.with);
  };
  // Team opened before it was read: its first chat opens when the list lands.
  const teamRows = state.chats.team.rows;
  useEffect(() => {
    if (compact || view !== "team" || teamRows === null || teamRows.length === 0 || place?.kind !== "asks" || open !== null) return;
    const first = teamRows.find((each) => each.overdue !== true) ?? teamRows[0]!;
    openChat(first.chat, first.with);
    // Only the list landing opens it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamRows === null]);

  const closeMode = () => setMode(null);
  const viewOf = (key: string) => (state.chats.inbox.rows?.some((each) => each.chat === key) ? "inbox" : state.chats.team.rows?.some((each) => each.chat === key) ? "team" : view);
  const toHit = (hit: SearchHit, with_: MailParty[]) => {
    closeMode();
    setView(viewOf(hit.chat));
    openChat(hit.chat, with_);
    showThread({ thread: hit.thread, chat: hit.chat, parties: with_ });
  };
  const toPerson = (party: MailParty) => {
    closeMode();
    setView("inbox");
    openChat(ports.chatWith(party.id), [party]);
    // Picked to write to, so it stays on its threads and the box for a new one.
    lone.current = null;
  };
  const toChat = (row: ChatRow) => {
    closeMode();
    openChat(row.chat, row.with);
  };
  const toggleInfo = () => {
    setFile(null);
    if (!info && !stacked) {
      // Both sit on the right, so one makes way; from Asks the panel comes with its chat.
      if (place?.kind === "asks" && open !== null) {
        setPlace({ kind: "chat", chat: open.chat, parties: open.parties });
        void store.readThreads(open.chat);
      }
      hide();
    }
    setInfo(!info);
  };

  // Escape closes the topmost thing. The editor and any menu take it first, by preventing it.
  const escape = useRef<() => boolean>(() => false);
  escape.current = () => {
    if (mode !== null) closeMode();
    else if (page !== null) setPage(null);
    else if (file !== null) setFile(null);
    else if (info) setInfo(false);
    else if (open !== null) hide();
    else return false;
    return true;
  };
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (escape.current()) event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const one = parties.length === 1 && parties[0]!.kind === "bot" ? parties[0]! : null;
  const bot = ports.useBot(one);
  const draftOf = (key: string) => drafts[key] ?? NO_DRAFT;
  const setDraft = (key: string, draft: Draft) => setDrafts((was) => ({ ...was, [key]: draft }));
  const note = parties.length > 1 ? `You’re reading along. ${namesOf(parties)} both get what you send.` : one !== null && bot?.paused === true ? `${one.name} is paused. It reads this when you resume it.` : null;

  const status = ports.offline ? <Waiting words="Offline" size={look.sub} style={CENTRE} /> : state.updating ? <Text style={[styles.muted, { fontSize: look.sub }]} testID="agent-mail-updating">Updating</Text> : null;
  const split = !stacked && width >= SPLIT_FROM && open !== null;

  const listColumn =
    mode !== null ? (
      <FindList mode={mode} api={ports.api} recent={(state.chats.inbox.rows ?? []).slice(0, 4)} people={people} now={now} sides={ports.sides} onClose={closeMode} onTex={ports.Tex === null ? null : () => { closeMode(); go({ kind: "tex" }); }} onPerson={toPerson} onHit={toHit} onChat={toChat} />
    ) : (
      <MailList
        view={view}
        onView={changeView}
        list={state.chats[view]}
        people={people}
        open={chat}
        asksOpen={place?.kind === "asks"}
        texOpen={place?.kind === "tex"}
        asks={state.asks.counts?.you ?? null}
        tex={ports.Tex === null ? null : ports.tex}
        status={status}
        onBack={onBack}
        onAsks={() => go({ kind: "asks" })}
        onTex={() => go({ kind: "tex" })}
        onChat={(row) => openChat(row.chat, row.with)}
        onMore={() => void store.moreChats(view)}
        onRetry={() => void store.readChats(view)}
        onHold={(held) => store.hold(held)}
        onFind={() => setMode("find")}
        onNew={() => setMode("new")}
      />
    );

  const back = <Key icon="chevronLeft" label="Back to the list" onPress={() => go(null)} testID="agent-mail-to-list" />;
  const allClear = place?.kind === "asks" && state.asks.sections !== null && Object.values(state.asks.sections).every((each) => each.length === 0);
  const topics =
    place?.kind === "asks" ? (
      <AskRows asks={state.asks} people={people} now={now} open={open?.thread ?? null} narrow={split} sides={ports.sides} onAsk={pressAsk} onRetry={() => void store.readAsks()} />
    ) : place?.kind === "chat" ? (
      <TopicRows
        chat={threads}
        parties={place.parties}
        me={ports.me}
        people={people}
        now={now}
        open={open?.thread ?? null}
        closedShown={closedShown[place.chat] === true || (open !== null && threads?.closed.rows?.some((each) => each.thread === open.thread) === true)}
        narrow={split}
        onThread={(row) => pressThread({ thread: row.thread, chat: place.chat, parties: place.parties })}
        onClosed={() => {
          const was = closedShown[place.chat] === true;
          setClosedShown({ ...closedShown, [place.chat]: !was });
          if (was && open !== null && threads?.closed.rows?.some((each) => each.thread === open.thread)) hide();
        }}
        onRetry={() => void store.readThreads(place.chat)}
      />
    ) : null;
  const middleBar =
    place?.kind === "chat" ? (
      <Bar style={styles.middleBar}>
        {stacked ? back : null}
        <PressRow accessibilityLabel={`${namesOf(place.parties)}, details`} ariaExpanded={info} onPress={toggleInfo} radius={radii.card} style={[styles.who, compact && styles.whoTouch]} hoverStyle={styles.hover} testID="agent-mail-who">
          <ChatFace parties={place.parties} size={compact ? 32 : 26} ground={colors.noteSheet} />
          <View style={compact ? styles.whoStack : styles.whoLine}>
            <Text numberOfLines={1} style={[styles.name, { fontSize: look.row }]}>{namesOf(place.parties)}</Text>
            {place.parties.length > 1 || place.parties[0]!.seat === "" ? null : <Text numberOfLines={1} style={[styles.muted, { fontSize: compact ? pointerType.meta : look.row }]}>{place.parties[0]!.seat}</Text>}
          </View>
        </PressRow>
        <View style={styles.grow} />
        {compact ? status : null}
      </Bar>
    ) : place?.kind === "asks" ? (
      <Bar style={styles.middleBar}>
        {stacked ? back : null}
        <Text role="heading" aria-level={1} style={[styles.name, styles.asks, { fontSize: look.row }]}>Asks</Text>
        <View style={styles.grow} />
        {compact ? status : null}
      </Bar>
    ) : null;

  const startKey = chat === null ? "" : `chat:${chat}`;
  const topicColumn = (
    <View style={split ? styles.topics : styles.middle} testID="agent-mail-topics">
      {middleBar}
      <ScrollView style={styles.grow} contentContainerStyle={split ? styles.topicsNarrow : [styles.column, compact && styles.columnTouch]} scrollEventThrottle={64} onScroll={(event) => {
        if (!nearEnd(event.nativeEvent)) return;
        if (place?.kind === "asks") void store.readAsks(true);
        else if (chat !== null && threads?.open.next != null) void store.readThreads(chat, { more: true });
        else if (chat !== null && threads?.closed.rows != null) void store.readClosed(chat, { more: true });
      }}>
        {topics}
      </ScrollView>
      {split || place?.kind !== "chat" ? null : (
        <WriteBox>
          <WriteBox.Composer
            key={startKey}
            subject
            draft={draftOf(startKey)}
            onDraft={(draft) => setDraft(startKey, draft)}
            placeholder={`Message ${namesOf(place.parties)}`}
            label={`Message ${namesOf(place.parties)}`}
            note={note}
            onSend={async (draft) => {
              const sent = await store.start(place.chat, draft.subject, draft.words);
              if (!sent.ok) return sent.problem;
              setDraft(startKey, NO_DRAFT);
              // The first message to someone makes their chat, under its own key.
              if (sent.chat !== place.chat) setPlace({ ...place, chat: sent.chat });
              showThread({ thread: sent.thread, chat: sent.chat, parties: place.parties });
              return null;
            }}
          />
        </WriteBox>
      )}
    </View>
  );

  const threadKey = open === null ? "" : `thread:${open.thread}`;
  const threadPane =
    open === null ? null : (
      <ThreadPane
        key={open.thread}
        held={state.mail[open.thread]}
        parties={open.parties}
        me={ports.me}
        people={people}
        now={now}
        /** From Asks the chat isn't in view, so its names lead the thread and open its details. */
        names={place?.kind === "asks"}
        page={page}
        Page={ports.Page}
        draft={draftOf(threadKey)}
        note={note}
        status={status}
        alone={!split}
        onDraft={(draft) => setDraft(threadKey, draft)}
        onNames={toggleInfo}
        onBack={() => {
          const held = open === null ? undefined : state.threads[open.chat];
          const only = place?.kind === "chat" && held?.open.rows != null && held.open.rows.length + held.closedCount === 1;
          if (only) go(null);
          else hide();
        }}
        onHide={hide}
        onOlder={() => void store.olderMail(open.thread)}
        onEnd={() => store.saw(open.thread)}
        onRetry={() => store.retryThread(open.thread)}
        onPage={setPage}
        onFull={(each) => ports.openFull(each)}
        onClose={() => store.close(open.thread)}
        onSend={async (draft) => {
          const sent = await store.reply(open.thread, draft.words);
          if (!sent.ok) return sent.problem;
          setDraft(threadKey, NO_DRAFT);
          setPage(null);
          // A reply to an archived thread starts a new one with its subject.
          if (sent.thread !== open.thread) showThread({ thread: sent.thread, chat: sent.chat, parties: open.parties });
          return null;
        }}
      />
    );

  const mailNote = (open === null ? undefined : state.mail[open.thread]?.thread?.note) ?? Object.values(state.mail).find((each) => each.thread?.chat === chat)?.thread?.note ?? null;
  const details =
    info && parties.length > 0 ? (
      <Details
        parties={parties}
        bot={one === null ? null : bot}
        file={file?.path ?? null}
        onFile={(next) => setFile(!stacked && file?.path === next.path ? null : next)}
        onParty={toPerson}
        onBotPage={bot?.page === undefined ? null : () => ports.openFull({ path: bot.page! })}
        onNote={mailNote === null ? null : () => ports.openFull({ path: mailNote })}
        onClose={toggleInfo}
      />
    ) : null;
  const filePane =
    file === null ? null : (
      <View style={styles.middle} testID="agent-mail-file">
        <Bar style={styles.middleBar}>
          {stacked ? <Key icon="chevronLeft" label={`Back to ${namesOf(parties)}`} onPress={() => setFile(null)} /> : null}
          <Text numberOfLines={1} style={[styles.name, styles.asks, { fontSize: look.row }]}>{file.who}</Text>
          <Text style={[styles.muted, { fontSize: look.sub }]}>{file.label}</Text>
          <View style={styles.grow} />
          <Key icon="expand" label="Full page" onPress={() => ports.openFull(file)} />
          {stacked ? null : <Key icon="close" label="Close file" onPress={() => setFile(null)} testID="agent-mail-file-close" />}
        </Bar>
        <View style={styles.grow}>
          <ports.Page key={file.path} page={{ path: file.path, href: "", title: file.label }} onHead={IGNORE} />
        </View>
      </View>
    );

  const Tex = ports.Tex;
  const texPane =
    Tex === null ? null : (
      <View style={styles.middle}>
        <Bar style={styles.middleBar}>
          {stacked ? back : null}
          <View style={styles.who}>
            <TexFace size={compact ? 32 : 26} />
            <Text role="heading" aria-level={1} style={[styles.name, { fontSize: look.row }]}>Tex</Text>
          </View>
          <View style={styles.grow} />
          {compact ? status : null}
        </Bar>
        <View style={styles.tex}><Tex active /></View>
      </View>
    );
  const middle =
    filePane ??
    (place?.kind === "tex" ? (
      texPane
    ) : place === null || (allClear && open === null) ? (
      <View style={styles.empty}>
        {stacked ? <Bar>{back}</Bar> : null}
        <View style={styles.centre}>
          <EmptyState headline="All caught up" testID="agent-mail-clear" />
        </View>
      </View>
    ) : split ? (
      <View style={styles.split}>
        {topicColumn}
        <View style={styles.thread}>{threadPane}</View>
      </View>
    ) : open !== null ? (
      threadPane
    ) : (
      topicColumn
    ));

  if (stacked) {
    return (
      <View onLayout={measure} style={[styles.page, place === null || mode !== null ? null : styles.sheet]} testID="agent-mail">
        {mode !== null || place === null ? listColumn : filePane ?? details ?? middle}
      </View>
    );
  }
  return (
    <View onLayout={measure} style={[styles.page, styles.across]} testID="agent-mail">
      <View style={styles.list}>
        <View style={styles.grow}>{listColumn}</View>
        {state.updating && !ports.offline ? <Text style={[styles.muted, styles.foot, { fontSize: look.sub }]} testID="agent-mail-foot">Saved copy, updating</Text> : null}
      </View>
      <View style={[styles.grow, styles.sheet]}>{width < SPLIT_FROM ? (filePane ?? details ?? middle) : middle}</View>
      {details === null || width < SPLIT_FROM ? null : <View style={styles.side}>{details}</View>}
      {/* Heard as well as seen: the line above for the saved copy, the console's own status bar for "Offline". */}
      <Text role="status" style={styles.hidden}>{ports.offline ? "Offline" : state.updating ? "Saved copy, updating" : ""}</Text>
    </View>
  );
}

const IGNORE = () => {};
const CENTRE = { alignSelf: "center", marginRight: space.x2 } as const;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    foot: { paddingHorizontal: space.x3, paddingVertical: space.x2 },
    page: { flex: 1, minHeight: 0, minWidth: 0, backgroundColor: colors.surface },
    across: { flexDirection: "row" },
    list: { width: 300, flexShrink: 0, borderRightWidth: 1, borderRightColor: colors.line },
    sheet: { backgroundColor: colors.noteSheet, minWidth: 0 },
    side: { width: 300, flexShrink: 0, borderLeftWidth: 1, borderLeftColor: colors.line },
    grow: { flex: 1 },
    middle: { flex: 1, minHeight: 0, minWidth: 0 },
    middleBar: { paddingRight: space.x3 },
    split: { flex: 1, minHeight: 0, flexDirection: "row" },
    topics: { width: 340, flexShrink: 1, minHeight: 0 },
    topicsNarrow: { paddingTop: space.x2, paddingHorizontal: space.x2, paddingBottom: space.x4 },
    thread: { flex: 1, minWidth: 0, minHeight: 0, borderLeftWidth: 1, borderLeftColor: colors.line, backgroundColor: colors.surface },
    column: { width: "100%", maxWidth: 688, alignSelf: "center", paddingHorizontal: space.x6, paddingTop: space.x5, paddingBottom: space.x6 },
    columnTouch: { paddingHorizontal: space.x4, paddingTop: space.x4, paddingBottom: space.x5 },
    who: { flexDirection: "row", alignItems: "center", gap: 10, height: 36, paddingLeft: 6, paddingRight: 10, borderRadius: radii.card, flexShrink: 1, minWidth: 0 },
    whoTouch: { height: 44, flexGrow: 1 },
    whoLine: { flexDirection: "row", alignItems: "baseline", gap: 6, minWidth: 0, flexShrink: 1 },
    whoStack: { minWidth: 0, flexShrink: 1 },
    hover: { backgroundColor: colors.surface3 },
    name: { color: colors.text, fontWeight: "600" },
    asks: { paddingLeft: space.x1 },
    muted: { color: colors.muted },
    tex: { flex: 1, minHeight: 0, width: "100%", maxWidth: 688, alignSelf: "center" },
    empty: { flex: 1 },
    centre: { flex: 1, justifyContent: "center" },
    hidden: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  });
