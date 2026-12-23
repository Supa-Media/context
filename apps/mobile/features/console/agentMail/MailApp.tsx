/**
 * Agent Mail as an app (SUPA-290): Tex and Asks pinned over the chats of Inbox and Team, a chat opening on its
 * threads, and a thread opening beside them. On a phone each takes the whole screen.
 *
 * It opens on Asks with a pointer, on the list with a finger. The thread and the details panel share the right side,
 * one at a time. Escape closes the topmost thing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Platform, ScrollView, View, type LayoutChangeEvent } from "react-native";
import { EmptyState } from "../../design/components/EmptyState";
import { PressRow } from "../../design/components/PressRow";
import { Text } from "../../design/components/Text";
import { pointerType, radii, space } from "../../design/tokens";
import { useColors, useThemedStyles } from "../../design/theme";
import type { AskRow, ChatRow, MailParty, MailView, SearchHit } from "./data/types";
import { wantThreadIn } from "../files/comments/wantedThread";
import { useClosedAsks } from "./data/closed";
import { useClosedShown } from "./data/closedShown";
import { waitingId } from "./data/outgoing";
import type { Prompt } from "./data/prompts";
import { pageName } from "./data/words";
import { useMailStore } from "./data/useMailStore";
import { useOutgoing } from "./data/useOutgoing";
import { chatName, namesOf, reachWords, seatLine, shownName, shownSides, useBotCards } from "./data/names";
import { makeStyles } from "./parts/appStyles";
import { AskFoot } from "./parts/AskFoot";
import { Bar, Key, Named, Waiting } from "./parts/Bits";
import { Details, type OpenFile } from "./parts/Details";
import { ColumnEdge } from "./parts/ColumnEdge";
import { fitColumns, useColumns, type Column } from "./parts/columns";
import { ClosedBar, ClosedFoot, ClosedForYou, ToClosed } from "./parts/ClosedForYou";
import { ChatFace } from "./parts/Faces";
import { FilePane } from "./parts/FilePane";
import { FindList } from "./parts/FindList";
import { useMailLook } from "./parts/look";
import { MailList, nearEnd } from "./parts/MailList";
import type { PageLink } from "./parts/MailWords";
import { PagePane } from "./parts/PagePane";
import { NO_DRAFT, type Draft } from "./parts/Composer";
import { ThreadPane, WriteBox } from "./parts/ThreadPane";
import { TexPane } from "./parts/TexPane";
import { AskRows, TopicRows } from "./parts/Topics";
import { useAskActs } from "./parts/useAskActs";
import { usePromptAsks } from "./parts/usePromptAsks";
import type { MailPorts } from "./ports";

/** What the middle holds. `null` is a phone's list, or a pointer's page before anything is chosen. */
type Place = { kind: "asks" } | { kind: "closed" } | { kind: "tex" } | { kind: "chat"; chat: string; parties: MailParty[] } | null;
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
  useBotCards();
  const { store, state: held } = useMailStore(ports.api, ports.live, ports.saved, ports.me);
  const now = (ports.now ?? Date.now)();
  const [width, setWidth] = useState(ACROSS_FROM + SPLIT_FROM);
  const stacked = compact || width < ACROSS_FROM;
  const measure = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  const [view, setView] = useState<MailView>("inbox");
  useEffect(() => store.show(view), [store, view]);
  const [place, setPlace] = useState<Place>(compact ? null : { kind: "asks" });
  const [mode, setMode] = useState<"find" | "new" | null>(null);
  const [page, setPage] = useState<PageLink | null>(null);
  /** The ask made on a page that is open, with its page, where a thread would be. */
  const [asked, setAsked] = useState<{ ask: string; page: PageLink } | null>(null);
  const prompts = usePromptAsks(ports.prompts, now);
  const closePrompt = prompts.close;
  const [info, setInfo] = useState(false);
  const [file, setFile] = useState<OpenFile | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({});
  const [open, setOpen] = useState<OpenThread | null>(null);
  const { state, start, reply, onUnsent } = useOutgoing(ports, store, held, open?.thread ?? null, (landed) => {
    if (landed === null) return hide();
    // A thread begun offline has its own id now, and its chat may have its first.
    if (place?.kind === "chat" && place.chat === open!.chat && place.chat !== landed.chat) setPlace({ ...place, chat: landed.chat });
    see({ ...open!, ...landed });
  });
  const { people } = state;
  const acts = useAskActs(store, state.asks);
  // Mail that waited lands under its note's key; once read back, the page follows it to the chat that note is part of.
  const readChat = open === null ? undefined : state.mail[open.thread]?.thread?.chat;
  useEffect(() => {
    if (open === null || readChat === undefined || readChat === open.chat) return;
    if (place?.kind === "chat" && place.chat === open.chat) setPlace({ ...place, chat: readChat });
    setOpen({ ...open, chat: readChat });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a read that names another chat moves the page.
  }, [readChat, open?.chat]);
  const fromAsks = place?.kind === "asks" || place?.kind === "closed";
  /** The chat whose only thread opens by itself, once its threads are known. */
  const lone = useRef<string | null>(null);
  const pressed = useRef({ thread: "", at: 0 });

  const chat = place?.kind === "chat" ? place.chat : null;
  const { closed, read: readClosed, reopen, picks } = useClosedAsks(ports.api, place?.kind === "closed", state.asks.counts, () => void store.readAsks());
  const parties = place?.kind === "chat" ? place.parties : (open?.parties ?? []);
  const threads = chat === null ? undefined : state.threads[chat];
  const [closedShown, setClosedShown] = useClosedShown(store, chat, threads);

  const see = useCallback(
    (next: OpenThread | null) => {
      setOpen(next);
      setPage(null);
      setAsked(null);
      closePrompt();
      store.watch(next === null || waitingId(next.thread) !== null ? null : next.thread);
    },
    [store, closePrompt],
  );
  const go = (next: Place) => {
    // One answered in the Tex chat, or on another device, is gone from the list it comes back to.
    if (next?.kind === "asks") ports.prompts?.relist();
    setPlace(next);
    see(null);
    setInfo(false);
    setFile(null);
    lone.current = null;
  };
  const openChat = (key: string, with_: MailParty[]) => {
    go({ kind: "chat", chat: key, parties: with_ });
    lone.current = key;
    void store.openThreads(key);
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
  const pressAsk = (ask: Pick<AskRow, "ask" | "thread" | "chat" | "note" | "comment" | "topic">, parties: MailParty[]) => {
    if (ask.thread !== null && ask.chat !== null) pressThread({ thread: ask.thread, chat: ask.chat, parties });
    else if (ask.note !== null) {
      const again = asked?.ask === ask.ask;
      see(null);
      if (again && !stacked) return;
      // The editor opens the comment itself, once it holds the page.
      if (ask.comment != null) wantThreadIn(ask.note, ask.comment);
      setAsked({ ask: ask.ask, page: { path: ask.note, href: "", title: ask.topic || pageName(ask.note) } });
    }
  };
  const pressPrompt = (next: Prompt) => {
    // Tex's own is answered where Tex asked it.
    if (next.approval === null) return go({ kind: "tex" });
    see(null);
    prompts.press(next, !stacked);
  };
  const openRule = (rule: PageLink) => {
    see(null);
    setAsked({ ask: "rule", page: rule });
  };
  const hide = () => {
    lone.current = null;
    see(null);
  };

  // A chat holding one open thread opens on it: the list between would hold one row.
  useEffect(() => {
    if (chat === null || lone.current !== chat || threads?.open.rows == null) return;
    const rows = threads.open.rows;
    lone.current = null;
    if (rows.length === 1 && threads.closedCount === 0) see({ thread: rows[0]!.thread, chat, parties });
    // `parties` belongs to `chat`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, threads, see]);

  const changeView = (next: MailView) => {
    if (next === view) return;
    setView(next);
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
  const titleOf = (key: string): string | null => [...(state.chats.inbox.rows ?? []), ...(state.chats.team.rows ?? [])].find((each) => each.chat === key)?.title ?? Object.values(state.mail).find((each) => each.thread?.chat === key)?.thread?.title ?? null;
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
      if (fromAsks && open !== null) {
        setPlace({ kind: "chat", chat: open.chat, parties: open.parties });
        void store.readThreads(open.chat);
      }
      hide();
    }
    setInfo(!info);
  };

  const opened = open !== null || asked !== null || prompts.opened;
  // Escape closes the topmost thing. The editor and any menu take it first, by preventing it.
  const escape = useRef<() => boolean>(() => false);
  escape.current = () => {
    if (mode !== null) closeMode();
    else if (page !== null) setPage(null);
    else if (file !== null) setFile(null);
    else if (info) setInfo(false);
    else if (opened) hide();
    else if (place?.kind === "asks" && acts.picked.size > 0) acts.clear();
    else if (picks.picking) picks.clear();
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

  const shown = shownSides(parties);
  const one = shown.length === 1 && shown[0]!.kind === "bot" ? shown[0]! : null;
  const bot = ports.useBot(one);
  const draftOf = (key: string) => drafts[key] ?? NO_DRAFT;
  const setDraft = (key: string, draft: Draft) => setDrafts((was) => ({ ...was, [key]: draft }));
  const note = shown.length > 1 ? reachWords(parties, viewOf(chat ?? open?.chat ?? "") === "team") : one !== null && bot?.paused === true ? `${shownName(one)} is paused. It reads this when you resume it.` : null;

  const status = ports.offline ? <Waiting words="Offline" size={look.sub} style={CENTRE} /> : state.updating ? <Text style={[styles.muted, { fontSize: look.sub }]} testID="agent-mail-updating">Updating</Text> : null;
  const split = !stacked && width >= SPLIT_FROM && opened;

  const { columns, drag, step, keep } = useColumns();
  const fit = fitColumns(columns, width, width >= SPLIT_FROM, mode !== null);
  const edge = (column: Column, label: string, from: "left" | "right" = "left") => (
    <ColumnEdge label={label} width={fit[column]} from={from} onResize={(to) => drag(column, to)} onStep={(way) => step(column, fit[column], way)} onDone={keep} testID={`agent-mail-edge-${column}`} />
  );

  const listColumn =
    mode !== null ? (
      <FindList mode={mode} api={ports.api} recent={(state.chats.inbox.rows ?? []).slice(0, 4)} people={people} now={now} sides={ports.sides} onClose={closeMode} onTex={ports.Tex === null ? null : () => { closeMode(); go({ kind: "tex" }); }} onPerson={toPerson} onHit={toHit} onChat={toChat} />
    ) : (
      <MailList
        faces={!stacked && fit.faces}
        view={view}
        onView={changeView}
        list={state.chats[view]}
        people={people}
        open={chat}
        asksOpen={fromAsks}
        texOpen={place?.kind === "tex"}
        asks={state.asks.counts === null && prompts.count === 0 ? null : (state.asks.counts?.you ?? 0) + prompts.count}
        tex={ports.Tex === null ? null : ports.tex}
        status={status}
        onBack={onBack}
        onAsks={() => go({ kind: "asks" })}
        onTex={() => go({ kind: "tex" })}
        onChat={(row) => openChat(row.chat, row.with)}
        onExpect={(row) => store.expect({ chat: row.chat })}
        onMore={() => void store.moreChats(view)}
        onRetry={() => void store.readChats(view)}
        onHold={(held) => store.hold(held)}
        onFind={() => setMode("find")}
        onNew={() => setMode("new")}
      />
    );

  const back = <Key icon="chevronLeft" label="Back to the list" onPress={() => go(null)} testID="agent-mail-to-list" />;
  const promptRows = prompts.rows(split, pressPrompt);
  const allClear = place?.kind === "asks" && promptRows === null && state.asks.sections !== null && Object.values(state.asks.sections).every((each) => each.length === 0);
  const topics =
    place?.kind === "closed" ? (
      <ClosedForYou closed={closed} me={ports.me} now={now} open={asked?.ask ?? open?.thread ?? null} narrow={split} onAsk={pressAsk} picks={picks} onReopen={(ask) => void reopen([ask])} onRule={openRule} onRetry={() => void readClosed()} />
    ) : place?.kind === "asks" ? (
      <AskRows asks={state.asks} people={people} now={now} open={asked?.ask ?? open?.thread ?? null} narrow={split} sides={ports.sides} me={ports.me} acts={acts} onAsk={pressAsk} onExpect={(thread) => store.expect({ thread })} onRetry={() => void store.readAsks()} first={promptRows} />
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
        onExpect={(thread) => store.expect({ thread })}
        onClosed={() => {
          const was = closedShown[place.chat] === true;
          setClosedShown({ ...closedShown, [place.chat]: !was });
          if (was && open !== null && threads?.closed.rows?.some((each) => each.thread === open.thread)) hide();
        }}
        onRetry={() => void store.readThreads(place.chat)}
      />
    ) : null;
  const toClosed = <ToClosed fresh={state.asks.counts?.closed_new ?? 0} onPress={() => go({ kind: "closed" })} />;
  const middleBar =
    place?.kind === "chat" ? (
      <Bar style={styles.middleBar}>
        {stacked ? back : null}
        <PressRow accessibilityLabel={`${titleOf(place.chat) ?? namesOf(place.parties)}, details`} ariaExpanded={info} onPress={toggleInfo} radius={radii.card} style={[styles.who, compact && styles.whoTouch]} hoverStyle={styles.hover} testID="agent-mail-who">
          <ChatFace parties={place.parties} size={compact ? 32 : 26} ground={colors.noteSheet} />
          <View style={compact ? styles.whoStack : styles.whoLine}>
            <Named {...chatName(place.parties, titleOf(place.chat))} style={[styles.name, { fontSize: look.row }]} />
            {shown.length > 1 || seatLine(shown[0]!) === "" ? null : <Text numberOfLines={1} style={[styles.muted, { fontSize: compact ? pointerType.meta : look.row }]}>{seatLine(shown[0]!)}</Text>}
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
        {toClosed}
        {compact ? status : null}
      </Bar>
    ) : place?.kind === "closed" ? (
      <ClosedBar onBack={() => go({ kind: "asks" })} picks={picks} status={compact ? status : null} />
    ) : null;

  const startKey = chat === null ? "" : `chat:${chat}`;
  const topicColumn = (
    <View style={split ? [styles.topics, { width: fit.topics }] : styles.middle} testID="agent-mail-topics">
      {middleBar}
      <ScrollView style={styles.grow} contentContainerStyle={split ? styles.topicsNarrow : [styles.column, compact && styles.columnTouch]} scrollEventThrottle={64} onScroll={(event) => {
        if (!nearEnd(event.nativeEvent)) return;
        if (place?.kind === "asks") void store.readAsks(true);
        else if (place?.kind === "closed") void readClosed(true);
        else if (chat !== null && threads?.open.next != null) void store.readThreads(chat, { more: true });
        else if (chat !== null && threads?.closed.rows != null) void store.readClosed(chat, { more: true });
      }}>
        {topics}
      </ScrollView>
      {place?.kind === "asks" ? <AskFoot acts={acts} /> : place?.kind === "closed" ? <ClosedFoot picks={picks} /> : null}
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
              const sent = await start(place.chat, draft.subject, draft.words);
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
    prompts.opened ? prompts.pane(split ? null : hide, split ? hide : null) : asked !== null ? (
      <PagePane page={asked.page} Page={ports.Page} onBack={split ? null : hide} back={place?.kind === "closed" ? "Back to Closed for you" : "Back to Asks"} onFull={() => ports.openFull({ path: asked.page.path })} onClose={split ? hide : null} />
    ) : open === null ? null : (
      <ThreadPane
        key={open.thread}
        held={state.mail[open.thread]}
        parties={open.parties}
        me={ports.me}
        people={people}
        now={now}
        /** From Asks the chat isn't in view, so its names lead the thread and open its details. */
        names={fromAsks}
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
          const only = place?.kind === "chat" && held?.open.rows != null && held.open.rows.length === 1 && held.closedCount === 0;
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
        offline={ports.offline}
        onUnsent={onUnsent}
        onSend={waitingId(open.thread) !== null ? null : async (draft) => {
          const sent = await reply(open.chat, open.thread, draft.words);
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
      <FilePane file={file} Page={ports.Page} back={stacked ? `Back to ${namesOf(parties)}` : null} onFull={() => ports.openFull(file)} onClose={() => setFile(null)} />
    );

  const texPane = ports.Tex === null ? null : <TexPane Tex={ports.Tex} back={stacked ? back : null} status={status} />;
  const middle =
    filePane ??
    (place?.kind === "tex" ? (
      texPane
    ) : place === null || (allClear && threadPane === null) ? (
      <View style={styles.empty}>
        {stacked ? <Bar>{back}</Bar> : null}
        <View style={styles.centre}>
          <EmptyState headline="All caught up" testID="agent-mail-clear">{toClosed}</EmptyState>
        </View>
      </View>
    ) : split ? (
      <View style={styles.split}>
        {topicColumn}
        <View style={styles.thread}>{threadPane}</View>
        {edge("topics", "Resize the thread")}
      </View>
    ) : threadPane !== null ? (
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
      <View style={[styles.list, { width: fit.list }]}>
        <View style={styles.grow}>{listColumn}</View>
        {state.updating && !ports.offline && !fit.faces ? <Text style={[styles.muted, styles.foot, { fontSize: look.sub }]} testID="agent-mail-foot">Saved copy, updating</Text> : null}
      </View>
      <View style={[styles.grow, styles.sheet]}>{width < SPLIT_FROM ? (filePane ?? details ?? middle) : middle}</View>
      {details === null || width < SPLIT_FROM ? null : <View style={[styles.side, { width: fit.side }]}>{details}</View>}
      {edge("list", "Resize the chat list")}
      {details === null || width < SPLIT_FROM ? null : edge("side", "Resize the details", "right")}
      {/* Heard as well as seen: the line above for the saved copy, the console's own status bar for "Offline". */}
      <Text role="status" style={styles.hidden}>{ports.offline ? "Offline" : state.updating ? "Saved copy, updating" : ""}</Text>
    </View>
  );
}

const CENTRE = { alignSelf: "center", marginRight: space.x2 } as const;
