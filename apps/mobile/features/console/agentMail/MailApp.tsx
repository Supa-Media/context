/**
 * Agent Mail as an app (SUPA-290): Tex and Asks pinned over the chats of Inbox and Team, a chat opening on its
 * topics as an inbox, and a topic taking their place while it is open (Dev, 2026-12-24). From Asks a thread opens
 * beside the list. On a phone each takes the whole screen.
 *
 * It opens on Asks with a pointer, on the list with a finger. The thread and the details panel share the right side,
 * one at a time. Escape closes the topmost thing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Linking, ScrollView, View } from "react-native";
import { Text } from "../../design/components/Text";
import { space } from "../../design/tokens";
import { useThemedStyles } from "../../design/theme";
import type { GroupChange, AskRow, ChatRow, MailParty, MailView, SearchHit } from "./data/types";
import { MAIL_HOME } from "../mailPage/mailAddress";
import { owedFrom } from "../mailPage/owedInbox";
import { ReviewPane } from "../mailPage/ReviewPane";
import { REVIEW_PATH } from "../mailPage/reviewPane";
import { wantThreadIn } from "../files/comments/wantedThread";
import { addressed } from "./data/asking";
import { useClosedAsks } from "./data/closed";
import { useClosedShown } from "./data/closedShown";
import { askOpen, openRequest, showingOf, type AskedPage, type OpenThread, type Place } from "./data/address";
import { changedGroup, GROUP_LEAST, groupKey, nameProblem, newGroupName, newGroupOf, NO_GROUP, type NewGroup as Making } from "./data/groups";
import { useKeptNewPress, type NewKind } from "./data/pressedNew";
import { foundHeld } from "./data/foundHeld";
import { waitingId } from "./data/outgoing";
import type { Prompt } from "./data/prompts";
import { askedWords, pageName } from "./data/words";
import { useDoublePress } from "./data/useDoublePress";
import { useDoneFind } from "./data/useDoneFind";
import { useDrafts } from "./data/useDrafts";
import { useEscape } from "./data/useEscape";
import { useMailAddress } from "./data/useMailAddress";
import { useMailStore } from "./data/useMailStore";
import { useOutgoing } from "./data/useOutgoing";
import { isYours, namesOf, reachWords, shownName, shownSides, useBotCards } from "./data/names";
import { makeStyles } from "./parts/appStyles";
import { AskFoot, NotDone } from "./parts/AskFoot";
import { BackKey, Waiting } from "./parts/Bits";
import type { OpenFile } from "./parts/BotDetails";
import { Details } from "./parts/Details";
import { ACROSS_FROM, SPLIT_FROM } from "./parts/columns";
import { useEdges } from "./parts/useEdges";
import { usePageRoom } from "./parts/usePageRoom";
import { rowFor, usePhoneChat } from "./parts/usePhoneChat";
import { usePhoneList } from "./parts/usePhoneList";
import { useFirstWays } from "./parts/FirstTime";
import { ClosedBar, ClosedFoot, ClosedForYou, ToClosed } from "./parts/ClosedForYou";
import { ChatHead } from "./parts/ChatHead";
import { AsksBar, ChatBar } from "./parts/MiddleBar";
import { FilePane } from "./parts/FilePane";
import { AllClear, Finding } from "./parts/Finding";
import { FindList } from "./parts/FindList";
import { Handed } from "./parts/Handed";
import { useMailLook } from "./parts/look";
import { MailList, nearEnd } from "./parts/MailList";
import { PhoneMailList } from "./parts/PhoneMailList";
import { usePhoneShell } from "../phoneShell/PhoneShellContext";
import { PushedPage } from "../phoneShell/PushedPage";
import { useHardwareBack } from "../phoneShell/useHardwareBack";
import type { PageLink } from "./parts/MailWords";
import { PagePane } from "./parts/PagePane";
import { GroupDetails } from "./parts/GroupDetails";
import { NewGroup } from "./parts/NewGroup";
import { NO_DRAFT } from "./parts/Composer";
import { StartBox } from "./parts/StartBox";
import { ThreadPane } from "./parts/ThreadPane";
import { TexPane } from "./parts/TexPane";
import { AskRows, TopicRows } from "./parts/Topics";
import { useAskActs } from "./parts/useAskActs";
import { quietActs } from "./data/quiet";
import { OpenTopicMenu } from "./parts/OpenTopicMenu";
import { topicActs, useTurns } from "./parts/topicActs";
import { usePromptAsks } from "./parts/usePromptAsks";
import { useTopicPicks } from "./parts/useTopicPicks";
import { DROP_AREA } from "./parts/useTakesFiles";
import type { MailPorts } from "./ports";

/** As fine as a row's time is said: given another number each time, every row would be drawn again each time. */
/** What pressing an ask needs: a mail thread, a page note, or a review's `rv-` id and the seat it waits on. */
type PressedAsk = Pick<AskRow, "ask" | "thread" | "chat" | "note" | "comment" | "topic" | "source"> & { waiting_on?: string };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export function MailApp(props: { ports: MailPorts; onBack: () => void }) {
  return (
    <Handed ports={props.ports}>
      <Mail {...props} />
    </Handed>
  );
}

function Mail({ ports, onBack }: { ports: MailPorts; onBack: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const { compact } = look;
  useBotCards();
  const { store, state: held } = useMailStore(ports.api, ports.live, ports.saved, ports.me);
  const now = (ports.now ?? Date.now)();
  const { width, root, edges, measure } = usePageRoom(compact);
  const stacked = compact || width < ACROSS_FROM;

  const [arrived] = useState(() => showingOf(ports.address?.current ?? MAIL_HOME, compact));
  const [view, setView] = useState<MailView>(arrived.view);
  useEffect(() => store.show(view), [store, view]);
  const [place, setPlace] = useState<Place>(arrived.place);
  const [mode, setMode] = useState<"find" | "new" | "group" | null>(arrived.find === null ? null : "find");
  const [words, setWords] = useState(arrived.find ?? "");
  /** Who is picked for a new group, kept while New message is open. */
  const [making, setMaking] = useState<Making>(NO_GROUP);
  const [page, setPage] = useState<PageLink | null>(null);
  /** The ask made on a page that is open, with its page, where a thread would be. */
  const [asked, setAsked] = useState<AskedPage | null>(arrived.asked);
  /** A formal position review opened from Asks: its question and decide buttons, decided as the reader's seats. */
  const [review, setReview] = useState<{ ask: PressedAsk; mine: readonly string[] } | null>(null);
  const prompts = usePromptAsks(ports.prompts, now);
  const closePrompt = prompts.close;
  const [info, setInfo] = useState(false);
  const [file, setFile] = useState<OpenFile | null>(null);
  const { draftOf, setDraft } = useDrafts();
  const [open, setOpen] = useState<OpenThread | null>(null);
  const { state, start, reply, going, readdress, onUnsent } = useOutgoing(ports, store, held, open?.thread ?? null, (landed) => {
    follow.quietly();
    if (landed === null) return hide();
    // A thread begun offline has its own id now, and its chat may have its first.
    if (place?.kind === "chat" && place.chat === open!.chat && place.chat !== landed.chat) setPlace({ ...place, chat: landed.chat });
    see({ ...open!, ...landed });
  });
  const { people } = state;
  const acts = useAskActs(store, state.asks, ports.me, ports.now);
  const turns = useTurns(store, state.asks, ports.now);
  // Mail that waited lands under its note's key; once read back, the page follows it to the chat that note is part of.
  const readChat = open === null ? undefined : state.mail[open.thread]?.thread?.chat;
  useEffect(() => {
    if (open === null || readChat === undefined || readChat === open.chat) return;
    follow.quietly();
    if (place?.kind === "chat" && place.chat === open.chat) setPlace({ ...place, chat: readChat });
    setOpen({ ...open, chat: readChat });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only a read that names another chat moves the page.
  }, [readChat, open?.chat]);
  const fromAsks = place?.kind === "asks" || place?.kind === "closed";
  /** The chat whose only thread opens by itself, once its threads are known. */
  const lone = useRef<string | null>(null);
  const twiceOn = useDoublePress();

  const chat = place?.kind === "chat" ? place.chat : null;
  const { closed, read: readClosed, reopen, picks } = useClosedAsks(ports.api, place?.kind === "closed", state.asks.counts, () => void store.readAsks());
  const rows = [...(state.chats.inbox.rows ?? []), ...(state.chats.team.rows ?? [])];
  const chatRow = (key: string | null) => [...rows, ...state.pins].find((each) => each.chat === key);
  /** The group the open chat is, who is in it as the last read said. */
  const groupRow = chatRow(chat ?? open?.chat ?? null);
  const group = groupRow?.group;
  const parties = group !== undefined ? groupRow!.with : place?.kind === "chat" ? place.parties : (open?.parties ?? []);
  const threads = chat === null ? undefined : state.threads[chat];
  const [closedShown, setClosedShown] = useClosedShown(store, chat, threads);
  /** Done is what shows, chosen or because the open topic is one of its. */
  const doneOn = chat !== null && (closedShown[chat] === true || (open !== null && threads?.closed.rows?.some((each) => each.thread === open.thread) === true));
  const doneFind = useDoneFind(ports.api, doneOn ? chat : null);
  /** The chat whose box for a new topic was asked for with New topic. */
  const [writing, setWriting] = useState<string | null>(null);
  const topicPicks = useTopicPicks(chat, threads?.open.rows);

  const see = useCallback(
    (next: OpenThread | null) => {
      setOpen(next);
      setPage(null);
      setAsked(null);
      setReview(null);
      closePrompt();
      store.watch(next === null || waitingId(next.thread) !== null ? null : next.thread);
    },
    [store, closePrompt],
  );
  // Knowing the reader's role a moment late makes the store again, and a new one has read nothing of what is open.
  useEffect(() => {
    if (chat !== null) void store.openThreads(chat);
    if (open !== null && waitingId(open.thread) === null) store.watch(open.thread);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another store asks this again; a press reads for itself.
  }, [store]);
  // The thread on screen was opened from the phone's list of what is waiting: Back returns there, not to its chat's topics.
  const fromList = useRef(false);
  const go = (next: Place) => {
    // One answered in the Tex chat, or on another device, is gone from the list it comes back to.
    if (next?.kind === "asks") ports.prompts?.relist();
    setPlace(next);
    see(null);
    setInfo(false);
    setFile(null);
    lone.current = null;
    fromList.current = false;
  };
  const openChat = (key: string, with_: MailParty[]) => {
    go({ kind: "chat", chat: key, parties: with_ });
    lone.current = key;
    void store.openThreads(key);
  };
  const follow = useMailAddress(ports, store, state, { view, place, open, asked, page, find: mode === "find" ? words : null }, compact, (next, alone) => {
    setView(next.view);
    if (next.view === "team") void store.readChats("team");
    go(next.place);
    see(next.open);
    setPage(next.page);
    setAsked(next.asked);
    setMode(next.find === null ? null : "find");
    setWords(next.find ?? "");
    if (next.place?.kind !== "chat") return;
    if (alone) lone.current = next.place.chat;
    void store.openThreads(next.place.chat);
  });
  const showThread = (next: OpenThread) => {
    lone.current = null;
    setInfo(false);
    setFile(null);
    see(next);
  };
  /** A pointer's second press on the open thread hides it, wherever the first one left the row. */
  const pressThread = (next: OpenThread) => {
    const twice = twiceOn(next.thread);
    if (!stacked && (twice || open?.thread === next.thread)) return hide();
    showThread(next);
  };
  const pressAsk = (ask: PressedAsk, parties: MailParty[]) => {
    if (ask.thread !== null && ask.chat !== null) pressThread({ thread: ask.thread, chat: ask.chat, parties });
    else if (ask.source === "review" && ask.note !== null && REVIEW_PATH.test(ask.note)) {
      const again = review?.ask.ask === ask.ask;
      see(null);
      if (again && !stacked) return;
      // The review is read through project_authority, and its buttons decide as one of the reader's positions.
      const authority = ports.authority ?? null;
      setReview({ ask, mine: [] });
      if (authority !== null) {
        void authority({ action: "owed" })
          .then((body) => {
            const owed = owedFrom(body);
            if (owed === null) return;
            setReview((now) => (now?.ask.ask === ask.ask ? { ...now, mine: owed.positions } : now));
          })
          .catch(() => {});
      }
    } else if (ask.note !== null) {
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
  /** What a link pressed in mail, or in a page beside it, opens: a page where `put` says, and a chat as itself. */
  const openPage = (put: (page: PageLink) => void) => (page: PageLink) => {
    if (page.address !== undefined && ports.address !== undefined) return ports.address.go(page.address, "push");
    if (page.comment !== undefined) wantThreadIn(page.path, page.comment);
    put(page);
  };
  const openFromTex = (href: string) => {
    const page = ports.links?.read(href) ?? null;
    if (page === null) return void Linking.openURL(href);
    openPage((next) => {
      // Tex has the middle whole, so its page opens beside the asks; Back returns to Tex.
      go({ kind: "asks" });
      setAsked({ ask: `page:${next.path}`, page: next });
    })(page);
  };
  const openRule = (rule: PageLink) => (see(null), setAsked({ ask: "rule", page: rule }));
  const hide = () => {
    lone.current = null;
    // The keyboard goes back to the row a page was opened from.
    if (given !== undefined) acts.backTo(given.ask);
    setReview(null);
    see(null);
  };
  // On a phone a chat holding one open thread opens on it: the list between would hold one row. With room for an
  // inbox a chat always opens on its topics, so one topic is never mistaken for the whole chat.
  useEffect(() => {
    if (!stacked) lone.current = null;
    if (chat === null || lone.current !== chat || threads?.open.rows == null) return;
    const rows = threads.open.rows;
    lone.current = null;
    if (rows.length !== 1 || threads.closedCount > 0) return;
    follow.quietly();
    see({ thread: rows[0]!.thread, chat, parties });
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
    follow.quietly();
    openChat(first.chat, first.with);
    // Only the list landing opens it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamRows === null]);

  const openMode = (next: "find" | "new") => (setWords(""), setMaking(NO_GROUP), setMode(next));
  const openNew = (kind: NewKind) => {
    openMode("new");
    if (kind === "group") setMode("group");
  };
  const closeMode = () => setMode(null);
  // In the phone's tabs this list is one of them, drawn as they are; its New key is the bar's.
  const inShell = usePhoneShell() !== null && stacked;
  usePhoneList({ root, inShell, shown: place === null && mode === null && follow.finding === null, searching: mode !== null, openNew });
  useKeptNewPress(openNew);
  const viewOf = (key: string) => (state.chats.inbox.rows?.some((each) => each.chat === key) ? "inbox" : state.chats.team.rows?.some((each) => each.chat === key) ? "team" : view);
  const titleOf = (key: string): string | null => chatRow(key)?.title ?? newGroupName(key) ?? Object.values(state.mail).find((each) => each.thread?.chat === key)?.thread?.title ?? null;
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

  // From a list of asks, the list stays while the thread beside it is found.
  const opened = open !== null || asked !== null || review !== null || prompts.opened || (follow.finding !== null && fromAsks);
  // Escape closes the topmost thing, by Back's own step on the phone. The editor and any menu take it first, by preventing it.
  useEscape(() => {
    if (mode === "group") setMode("new");
    else if (mode !== null) closeMode();
    else if (inShell && (page !== null || file !== null || info || opened)) stepBack();
    else if (page !== null) setPage(null);
    else if (file !== null) setFile(null);
    else if (info) setInfo(false);
    else if (opened) hide();
    else if (place?.kind === "asks" && acts.picked.size > 0) acts.clear();
    else if (place?.kind === "chat" && topicPicks.picked.size > 0) topicPicks.clear();
    else if (writing !== null) setWriting(null);
    else if (picks.picking) picks.clear();
    else if (inShell && place !== null) stepBack();
    else return false;
    return true;
  });

  const shown = shownSides(parties);
  const one = group === undefined && shown.length === 1 && shown[0]!.kind === "bot" ? shown[0]! : null;
  const bot = ports.useBot(one);
  const note = group?.in === true || (chat !== null && newGroupOf(chat) !== null) ? null : shown.length > 1 ? reachWords(parties, viewOf(chat ?? open?.chat ?? "") === "team") : one !== null && bot?.paused === true ? `${shownName(one)} is paused. It reads this when you resume it.` : null;

  const status = ports.offline ? <Waiting words="Offline" size={look.sub} style={CENTRE} /> : state.updating ? <Text style={[styles.muted, { fontSize: look.sub }]} testID="agent-mail-updating">Updating</Text> : null;
  // A chat's topic has the middle to itself, as an email does once it is opened; a list of asks keeps its thread beside it.
  const split = !stacked && width >= SPLIT_FROM && opened && place?.kind !== "chat";

  const { fit, edge } = useEdges(width, mode !== null);
  const { first, finding: unsure } = useFirstWays(store, state, ports, prompts.count, ports.Tex === null ? undefined : () => go({ kind: "tex" }));

  // A saved nothing is not a nothing: until the count is read again there may be asks, so no 0 is said.
  const asksNow = (state.asks.counts === null ? 0 : state.asks.counts.you + state.asks.counts.directs + state.asks.counts.team) + prompts.count;
  const asksShown = asksNow === 0 && (state.asks.counts === null || state.updating || state.asks.failed || ports.offline) ? null : asksNow;
  const yours = new Set((state.chats.inbox.rows ?? []).filter(isYours).map((each) => each.with[0]!.id));
  const listed = { pins: state.pins, people, onPin: store.pin.bind(store), quiet: quietActs(ports.api, store, { thread: open?.thread ?? null, leave: hide }) };
  const openKey = inShell ? (chat ?? open?.chat ?? null) : null;
  const chatMore = usePhoneChat(openKey === null ? null : rowFor(openKey, parties, [...state.pins, ...rows]), listed);
  const listColumn =
    mode === "group" ? (
      <NewGroup api={ports.api} me={ports.me} yours={yours} group={making} onGroup={setMaking} onBack={() => setMode("new")} onStart={(picked) => {
        const why = nameProblem(picked.name, rows);
        if (why !== null) return why;
        closeMode();
        setView("inbox");
        openChat(groupKey(picked), picked.with);
        lone.current = null;
        return null;
      }} />
    ) : mode !== null ? (
      <FindList mode={mode} q={words} onQ={setWords} api={ports.api} held={(q) => foundHeld(state, ports.api, q)} recent={(state.chats.inbox.rows ?? []).slice(0, 4)} people={people} now={now} sides={ports.sides} onClose={closeMode} onTex={ports.Tex === null ? null : () => { closeMode(); go({ kind: "tex" }); }} onGroup={() => {
        // A name is checked against every group the page knows.
        if (state.chats.team.rows === null) void store.readChats("team");
        setMode("group");
      }} yours={yours} onPerson={toPerson} onHit={toHit} onChat={toChat} />
    ) : inShell ? (
      <PhoneMailList
        list={state.chats[view]}
        now={now}
        asks={state.asks.sections?.you ?? null}
        waiting={asksNow}
        tex={ports.Tex === null ? null : ports.tex}
        status={status}
        ways={first?.screen ?? null}
        {...listed}
        onAsk={(ask) => {
          // Back returns to this list, wherever the thread is kept; one asked on a page returns to the asks.
          if (ask.thread !== null && ask.chat !== null) {
            openChat(ask.chat, ask.with ?? []);
            showThread({ thread: ask.thread, chat: ask.chat, parties: ask.with ?? [] });
            fromList.current = true;
            return;
          }
          go({ kind: "asks" });
          pressAsk(ask, ask.with ?? []);
        }}
        onAsks={() => go({ kind: "asks" })}
        onTex={() => go({ kind: "tex" })}
        onChat={(row) => openChat(row.chat, row.with)}
        onExpect={(row) => store.expect({ chat: row.chat })}
        onMore={() => void store.moreChats(view)}
        onRetry={() => void store.readChats(view)}
        onFind={() => openMode("find")}
      />
    ) : (
      <MailList
        faces={!stacked && fit.faces}
        view={view}
        onView={changeView}
        list={state.chats[view]}
        now={Math.floor(now / HOUR_MS) * HOUR_MS}
        open={chat}
        asksOpen={fromAsks}
        texOpen={place?.kind === "tex"}
        asks={asksShown}
        tex={ports.Tex === null ? null : ports.tex}
        status={status}
        onBack={onBack}
        onAsks={() => go({ kind: "asks" })}
        onTex={() => go({ kind: "tex" })}
        onChat={(row) => openChat(row.chat, row.with)}
        onExpect={(row) => store.expect({ chat: row.chat })}
        {...listed}
        ways={first === null || stacked ? first : { ...first, screen: null }}
        onMore={() => void store.moreChats(view)}
        onRetry={() => void store.readChats(view)}
        onHold={(held) => store.hold(held)}
        onFind={() => openMode("find")}
        onNew={() => openMode("new")}
      />
    );

  const back = <BackKey to="the list" onPress={() => go(null)} testID="agent-mail-to-list" />;
  const promptRows = prompts.rows(split, pressPrompt);
  const allClear = place?.kind === "asks" && promptRows === null && state.asks.sections !== null && Object.values(state.asks.sections).every((each) => each.length === 0);
  const given = asked === null ? undefined : openRequest(Object.values(state.asks.sections ?? {}).flat(), asked);
  const sheetRow = given?.interaction?.key?.match(/^lifecycle:(.+)$/)?.[1];
  const rowOpen = (rows: Parameters<typeof askOpen>[0]) => (asked === null ? (open?.thread ?? null) : askOpen(rows, asked));
  const topics =
    place?.kind === "closed" ? (
      <ClosedForYou closed={closed} me={ports.me} now={now} open={rowOpen(closed.rows ?? [])} narrow={split} onAsk={pressAsk} picks={picks} onReopen={(ask) => void reopen([ask])} onRule={openRule} onRetry={() => void readClosed()} />
    ) : place?.kind === "asks" ? (
      <AskRows asks={state.asks} people={people} now={Math.floor(now / MINUTE_MS) * MINUTE_MS} open={rowOpen(Object.values(state.asks.sections ?? {}).flat())} narrow={split} sides={ports.sides} me={ports.me} acts={acts} onAsk={pressAsk} onExpect={(thread) => store.expect({ thread })} onRetry={() => void store.readAsks()} first={promptRows} />
    ) : place?.kind === "chat" ? (
      <TopicRows
        chat={threads}
        parties={parties}
        title={titleOf(place.chat)}
        me={ports.me}
        people={people}
        now={now}
        open={open?.thread ?? null}
        closedShown={doneOn}
        narrow={stacked}
        picks={topicPicks}
        find={{ ...doneFind, toggle: () => (setClosedShown({ ...closedShown, [place.chat]: true }), doneFind.toggle()) }}
        {...topicActs(store, acts, topicPicks, place.chat, turns)}
        wanted={acts.next?.ask ?? null}
        onArrived={acts.arrived}
        turns={turns}
        clock={ports.now ?? Date.now}
        onThread={(row) => pressThread({ thread: row.thread, chat: place.chat, parties: place.parties })}
        onExpect={(thread) => store.expect({ thread })}
        onClosed={() => {
          setClosedShown({ ...closedShown, [place.chat]: !doneOn });
          if (doneOn && open !== null && threads?.closed.rows?.some((each) => each.thread === open.thread)) hide();
        }}
        onRetry={() => void store.readThreads(place.chat)}
      />
    ) : null;
  const startKey = chat === null ? "" : `chat:${chat}`;
  /** On a computer a chat leads with its own head in the column, and the box for a new topic waits for New topic. */
  const wideChat = !stacked && place?.kind === "chat";
  const started = draftOf(startKey);
  const inIt = newGroupOf(chat ?? "") !== null || group?.in === true ? parties.length + 1 : group !== undefined ? parties.length : null;
  const writes = !wideChat || writing === chat || (!threads?.open.rows?.length && !threads?.closedCount) || started.words !== "" || (started.subject ?? "") !== "";
  const toClosed = <ToClosed fresh={state.asks.counts?.closed_new ?? 0} onPress={() => go({ kind: "closed" })} />;
  const middleBar =
    place?.kind === "chat" ? (
      wideChat ? null : <ChatBar back={stacked ? back : null} parties={parties} title={titleOf(place.chat)} count={inIt} info={info} onInfo={toggleInfo} more={chatMore.more} muted={groupRow?.muted === true} status={compact ? status : null} />
    ) : place?.kind === "asks" ? (
      <AsksBar back={stacked ? back : null} status={compact ? status : null}>{toClosed}</AsksBar>
    ) : place?.kind === "closed" ? (
      <ClosedBar onBack={() => go({ kind: "asks" })} picks={picks} status={compact ? status : null} />
    ) : null;

  const topicColumn = (
    <View {...DROP_AREA} style={split ? [styles.topics, { width: fit.topics }] : styles.middle} testID="agent-mail-topics">
      {middleBar}
      <ScrollView style={styles.grow} contentContainerStyle={[split ? styles.topicsNarrow : [styles.column, compact && styles.columnTouch], place?.kind === "asks" && state.asks.sections === null && styles.waitFill]} keyboardShouldPersistTaps="handled" scrollEventThrottle={64} onScroll={(event) => {
        if (!nearEnd(event.nativeEvent)) return;
        if (place?.kind === "asks") void store.readAsks(true);
        else if (place?.kind === "closed") void readClosed(true);
        else if (!doneOn) void (chat !== null && threads?.open.next != null && store.readThreads(chat, { more: true }));
        else if (doneFind.rows !== null) doneFind.more();
        else if (chat !== null && threads?.closed.rows != null) void store.readClosed(chat, { more: true });
      }}>
        {wideChat && place?.kind === "chat" ? <ChatHead parties={parties} title={titleOf(place.chat)} count={inIt} info={info} onInfo={toggleInfo} onNew={writes ? null : () => setWriting(place.chat)} /> : null}
        {topics}
      </ScrollView>
      {place?.kind === "asks" || place?.kind === "chat" ? <AskFoot acts={acts} chat={place.kind === "chat" ? place.chat : null} /> : place?.kind === "closed" ? <ClosedFoot picks={picks} /> : null}
      {split || place?.kind !== "chat" || !writes ? null : (
        <StartBox
          key={startKey}
          parties={parties}
          title={titleOf(place.chat)}
          grouped={inIt !== null && group?.in !== false}
          focus={writing === place.chat}
          draft={started}
          onDraft={(draft) => setDraft(startKey, draft)}
          note={note}
          onStart={async (draft, asks) => {
            const sent = await start(place.chat, draft.subject, draft.words, asks);
            if (!sent.ok) return sent.problem;
            setDraft(startKey, NO_DRAFT);
            // Sent: the box goes away until New topic asks for it again.
            setWriting(null);
            // The first message to someone makes their chat, under its own key.
            if (sent.chat !== place.chat) setPlace({ ...place, chat: sent.chat });
            showThread({ thread: sent.thread, chat: sent.chat, parties: place.parties });
            return null;
          }}
        />
      )}
    </View>
  );

  const leaveThread = () => {
    const held = open === null ? undefined : state.threads[open.chat];
    const only = stacked && place?.kind === "chat" && held?.open.rows != null && held.open.rows.length === 1 && held.closedCount === 0;
    if (only || fromList.current) go(null);
    else hide();
  };
  /** What a swipe right does on a phone: what the Back on screen does. */
  const stepBack = () => {
    if (file !== null) setFile(null);
    else if (info) toggleInfo();
    else if (page !== null) setPage(null);
    else if (open !== null) leaveThread();
    else if (opened) hide();
    else if (place?.kind === "closed") go({ kind: "asks" });
    else go(null);
  };
  useHardwareBack(inShell && (mode !== null || place !== null || follow.finding !== null), () => (mode === "group" ? setMode("new") : mode !== null ? closeMode() : stepBack()));
  const threadKey = open === null ? "" : `thread:${open.thread}`;
  const finding = follow.finding === null ? null : <Finding finding={follow.finding} back={stacked ? back : null} onRetry={follow.retry} />;
  const reviewPane =
    review === null ? null : (
      <ReviewPane
        key={review.ask.ask}
        item={{ path: review.ask.note ?? "", topic: review.ask.topic || null, position: /^pos-[1-9]\d*$/.test(review.ask.waiting_on ?? "") ? { id: review.ask.waiting_on!, title: null } : null }}
        ask={ports.authority ?? null}
        mine={review.mine}
        wide={!compact}
        onDecided={() => void store.readAsks()}
        onOpenNote={(path, at) => {
          setReview(null);
          if (at !== null) wantThreadIn(path, at);
          setAsked({ ask: `page:${path}`, page: { path, href: "", title: pageName(path) } });
        }}
        onBack={split ? undefined : hide}
        onClose={split ? hide : undefined}
      />
    );
  const threadPane =
    finding !== null ? finding : prompts.opened ? prompts.pane(split ? null : hide, split ? hide : null) : reviewPane !== null ? reviewPane : asked !== null ? (
      <PagePane page={sheetRow ? { ...asked.page, sheetRow } : asked.page} Page={ports.Page} accept={given?.by !== "finished" ? null : { words: `${askedWords(given, people)}. If it isn’t, set its status back.`, onAccept: () => (hide(), acts.endRow(given, "accept")) }} onBack={split ? null : hide} back={place?.kind === "closed" ? "Handled for you" : "Needs you"} onOpen={openPage((next) => setAsked({ ask: `page:${next.path}`, page: next }))} onFull={() => ports.openFull({ path: asked.page.path })} onClose={split ? hide : null} />
    ) : open === null ? null : (
      <ThreadPane
        key={open.thread}
        held={state.mail[open.thread]}
        back={state.asks.sections?.later.find((each) => each.thread === open.thread)?.back_at ?? null}
        parties={open.parties}
        me={ports.me}
        people={people}
        now={now}
        clock={ports.now}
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
        onBack={leaveThread}
        onHide={hide}
        onOlder={() => void store.olderMail(open.thread)}
        onEnd={() => store.saw(open.thread)}
        onRetry={() => store.retryThread(open.thread)}
        onPage={(next) => (next === null ? setPage(null) : openPage(setPage)(next))}
        onFull={(each) => ports.openFull(each)}
        grouped={groupRow?.group !== undefined || newGroupOf(open.chat) !== null || state.mail[open.thread]?.thread?.group !== undefined}
        onClose={(how) => (acts.markDone([open.thread], open.chat, chat, how), hide())}
        onCant={(why) => acts.cant(open.thread, open.chat, chat, why, hide)}
        menu={<OpenTopicMenu ports={ports} store={store} acts={acts} turns={turns} open={open} yours={yours} onGone={hide} />}
        chatMuted={groupRow?.muted === true}
        foot={split && chat === open.chat ? null : <AskFoot acts={acts} chat={open.chat} />}
        offline={ports.offline}
        onUnsent={(id, what) => (what === "group" ? toggleInfo() : onUnsent(id, what))}
        onSend={waitingId(open.thread) !== null ? null : async (draft, asked) => {
          const sent = await reply(open.chat, open.thread, draft.words, asked === null ? undefined : addressed(asked));
          if (!sent.ok) return sent.problem;
          setDraft(threadKey, NO_DRAFT);
          setPage(null);
          // A reply to an archived thread starts a new one with its subject.
          if (sent.thread !== open.thread) showThread({ thread: sent.thread, chat: sent.chat, parties: open.parties });
          return null;
        }}
      />
    );

  const self: MailParty = people[ports.me] ?? { id: ports.me, name: ports.me, seat: "", kind: "person" };
  /** The open chat while it is a group with no message sent, changed here rather than on the server. */
  const draftKey = chat ?? open?.chat ?? null;
  const draftGroup = draftKey === null ? null : newGroupOf(draftKey);
  const changeDraft = async (change: GroupChange, added: readonly MailParty[]) => {
    const why = change.name === undefined ? null : nameProblem(change.name, rows);
    if (why !== null) return why;
    const next = changedGroup(draftGroup!, change, added);
    const key = groupKey(next);
    setDraft(`chat:${key}`, draftOf(`chat:${draftKey}`));
    setPlace({ kind: "chat", chat: key, parties: next.with });
    void store.openThreads(key);
    // What was refused goes again under the new name, and is what the reader sees next.
    const thread = await readdress(draftKey!, key);
    if (thread !== null) showThread({ thread, chat: key, parties: next.with });
    return null;
  };
  const mailNote = (open === null ? undefined : state.mail[open.thread]?.thread?.note) ?? Object.values(state.mail).find((each) => each.thread?.chat === chat)?.thread?.note ?? null;
  const details =
    info && draftGroup !== null ? (
      <GroupDetails title={newGroupName(draftKey!)!} parties={draftGroup.with} self={self} inIt fixed={going(draftKey!)} least={GROUP_LEAST} api={ports.api} yours={yours} onChange={changeDraft} onClose={toggleInfo} />
    ) : info && group !== undefined ? (
      <GroupDetails title={groupRow!.title ?? namesOf(parties)} parties={parties} self={self} inIt={group.in} api={ports.api} yours={yours} more={chatMore.more} onChange={(change) => store.group(groupRow!.chat, change)} onClose={toggleInfo} />
    ) : info && parties.length > 0 ? (
      <Details
        parties={parties}
        bot={one === null ? null : bot}
        file={file?.path ?? null}
        onFile={(next) => setFile(!stacked && file?.path === next.path ? null : next)}
        onParty={toPerson}
        onBotPage={bot?.page === undefined ? null : () => ports.openFull({ path: bot.page! })}
        onNote={mailNote === null ? null : () => ports.openFull({ path: mailNote })}
        more={chatMore.more}
        onClose={toggleInfo}
      />
    ) : null;
  const filePane =
    file === null ? null : (
      <FilePane file={file} Page={ports.Page} back={stacked ? namesOf(parties) : null} onOpen={openPage((next) => setFile({ ...file, path: next.path, page: next }))} onFull={() => ports.openFull(file)} onClose={() => setFile(null)} />
    );

  const texPane = ports.Tex === null ? null : <TexPane Tex={ports.Tex} onOpen={openFromTex} back={stacked ? back : null} status={status} />;
  const middle =
    (fromAsks ? null : finding) ?? filePane ??
    (place?.kind === "tex" ? (
      texPane
    ) : place === null || (allClear && threadPane === null) ? (
      <AllClear back={stacked ? back : null} finding={unsure} ways={first?.screen ?? null} foot={<AskFoot acts={acts} chat={null} />}>{toClosed}</AllClear>
    ) : threadPane !== null && !split ? (
      threadPane
    ) : (
      // One place for the list whether or not a thread is beside it, so a press keeps its rows and how far it is scrolled.
      <View style={styles.split}>
        {topicColumn}
        {split ? <View style={styles.thread}>{threadPane}</View> : null}
        {split ? edge("topics", "Resize the thread") : null}
      </View>
    ));

  if (inShell) {
    const over = mode !== null || (place === null && follow.finding === null) ? null : filePane ?? details ?? middle;
    return (
      <View ref={root} onLayout={measure} style={[styles.page, styles.shellPage]} testID="agent-mail">
        <PushedPage over={over === null ? null : <View style={[styles.page, styles.shellPage, edges]}>{over}{chatMore.foot}<NotDone acts={acts} /></View>} onBack={stepBack}>
          <View style={[styles.page, styles.shellPage, edges]}>{listColumn}<NotDone acts={acts} /></View>
        </PushedPage>
      </View>
    );
  }
  if (stacked) {
    return (
      <View ref={root} onLayout={measure} style={[styles.page, edges, (place === null && follow.finding === null) || mode !== null ? null : styles.sheet]} testID="agent-mail">
        {mode !== null || (place === null && follow.finding === null) ? listColumn : filePane ?? details ?? middle}
        <NotDone acts={acts} />
      </View>
    );
  }
  return (
    <View ref={root} onLayout={measure} style={[styles.page, edges, styles.across]} testID="agent-mail">
      <View style={[styles.list, { width: fit.list }]}>
        <View style={styles.grow}>{listColumn}</View>
        {state.updating && !ports.offline && !fit.faces ? <Text style={[styles.muted, styles.foot, { fontSize: look.sub }]} testID="agent-mail-foot">Saved copy, updating</Text> : null}
      </View>
      <View style={[styles.grow, styles.sheet]}>{width < SPLIT_FROM ? (filePane ?? details ?? middle) : middle}<NotDone acts={acts} /></View>
      {details === null || width < SPLIT_FROM ? null : <View style={[styles.side, { width: fit.side }]}>{details}</View>}
      {edge("list", "Resize the chat list")}
      {details === null || width < SPLIT_FROM ? null : edge("side", "Resize the details", "right")}
      {/* Heard as well as seen: the line above for the saved copy, the console's own status bar for "Offline". */}
      <Text role="status" style={styles.hidden}>{ports.offline ? "Offline" : state.updating ? "Saved copy, updating" : ""}</Text>
    </View>
  );
}

const CENTRE = { alignSelf: "center", marginRight: space.x2 } as const;
