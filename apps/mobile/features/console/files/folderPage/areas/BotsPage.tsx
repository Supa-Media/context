/**
 * The bots folder's page, `bots/` beside the Areas folder (the owner, 2026-11-25: "top level bots yes", in place of
 * the Areas folder's Bots and Mail tabs; and, approving the prototype: "make it clear in the UI that its not a chat,
 * and that its mail, because we wont be able to see into its thinking, stream, etc").
 *
 * - **`bots/`**: every bot card the reader can see, theirs first, each with the areas it holds and its caps there. A
 *   press shows the bot in the side panel (`BotPanel.tsx`).
 * - **`bots/<bot>/`**: that bot's page, the same panel drawn as the page.
 *
 * Everything is read from the notes the page already holds (`bots.ts`) and each mail note's text at the reader's
 * clearance; nothing here is a store of its own.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "../../../../design/components/Text";
import { radii, space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { ListNote } from "../../listBlock/model";
import type { PropertyChanges } from "../useFolderPage";
import { OwnerFace, type Face } from "../Glyphs";
import { DelegateBar, type SeatIO } from "./DelegateBar";
import { threadOf, type Thread } from "./areaMail";
import { botsOf, conversationsOf, mailOfBot, withHooks, type Bot, type Conversation } from "./bots";
import { botsFolder } from "./seat";
import { AnyBotPanel } from "./LiveBotPanel";
import { AnyEnvironmentPanel } from "./EnvironmentPanel";
import { AnyRefreshAll } from "./RefreshAll";
import { panelSlot, PanelSlotView, type EnvironmentHeld } from "./botPanelSlot";
import { botLabel } from "@context/shared/src/areaBots.cjs";
import type { OwnerSearch } from "../../owners";
import { BotLookupsScope, MailCounts, UnreadDot, botLookups, cardPresence, mailWords, useBotHealth, useBotMail } from "./botHealth";
import { healthTone } from "./BotHelpers";
import type { HookRow } from "./PanelBotHook";
import type { RoutineStateNow } from "./areaRoutines";
import { AddBotForm, usePeopleList } from "./PanelBotFields";
import { helpersOf, liveLine } from "./botHelpers";
import { newBotMailName } from "@context/shared/src/botFolders.cjs";
import { agentName } from "../agents";
import { botCardsIn } from "./seat";
import { AddBotPanel, type AddBotPanelProps } from "./AddBotPanel";
import { addMemoryOf, rememberAdd } from "./addBotMemory";
import { botSetupPrompt } from "./PanelBotFields";
import { appForHarness, draftChanges } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";
import { placeStatus } from "./botComputers";
import { useBotRun } from "./useBotRun";
import { StatusWords } from "../../../../design/components/StatusWords";
import { healthLine } from "./runHealth";
import { environmentFolderOf, environmentsIn } from "./environments";
import { EnvironmentsList } from "./EnvironmentsList";
import type { EnvironmentNotes } from "./EnvironmentPanel";
import { useLinkedEnvironment } from "./linkedEnvironment";
import { BotChatScreen, type BotChatScreenProps } from "../../../../botChat/BotChatScreen";
import { botMailNote } from "./bots";
import { useChatLasts } from "../../../../botChat/useChatLasts";
import { chatListOrder, lastLineWords, listTime, type ChatListItem } from "../../../../botChat/botChatModel";
import { PushedPage } from "../../../../design/components/PushedPage";

export interface BotsPageProps {
  root: string;
  /** On a bot's own folder page, that bot's slug: the page is that bot's panel. */
  only?: string;
  notes: readonly ListNote[];
  compact: boolean;
  canEdit: boolean;
  /** The reader's own `@handle`. */
  me?: string;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  /** A note's text at the reader's clearance. */
  read?: (path: string) => Promise<{ text: string; encrypted: boolean } | null>;
  /** Writes a new note; absent where the reader may not write. */
  create?: (path: string, text: string) => Promise<unknown>;
  chooseMany: (target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>;
  open: (path: string) => void;
  onPanel?: (panel: ((width: number) => React.ReactNode) | null) => void;
  /** The workspace's people, for whose a new bot is. */
  people?: OwnerSearch;
  /** Adds a Grok bot: its name to the workspace's agents and its card here; absent for somebody who may not. */
  addBot?: (name: string, whose: string, app: string, extra?: PropertyChanges) => Promise<string | null>;
  /** The bot runner's IO, only while its flag is on for the reader (`projects/bot-runner`): spend, run setup, Add a bot in the panel. */
  run?: BotRunIO;
  /** The workspace's id, for the panel's mail saves and the bot's health; absent in a fixture. */
  workspaceId?: string;
  /** The workspace's `@handle`, named in what Refresh asks. */
  workspace?: string;
  /** The workspace's saved webhooks (`botHookList`), undefined while asking or where none can be read. */
  hooks?: readonly HookRow[];
  /** How its area routines ran, for each bot's health. */
  routineState?: RoutineStateNow;
  /** The reader's delegate seat (`DelegateBar.tsx`); absent where the gateway can't be asked. */
  seat?: SeatIO;
  /** Keeps a picture in the workspace, for a picture sent in a bot's chat; absent where the reader may not write. */
  storePicture?: BotChatScreenProps["storePicture"];
  /** A picture a note embeds, read through that note, for the pictures in a bot's chat. */
  readPicture?: BotChatScreenProps["readPicture"];
}

/** The mail notes the page reads in full: the open bot's own, none while only the list shows. */
export function threadPathsFor(bot: Bot | undefined, conversations: readonly Conversation[]): string[] {
  return bot === undefined ? [] : mailOfBot(bot, conversations).map((each) => each.path);
}

/** Each note's count and newest line, read once per path list. */
export function useThreads(paths: readonly string[], read: BotsPageProps["read"]): ReadonlyMap<string, Thread> {
  const [threads, setThreads] = useState<ReadonlyMap<string, Thread>>(new Map());
  const key = paths.join("\n");
  useEffect(() => {
    if (read === undefined || paths.length === 0) return;
    let live = true;
    void Promise.all(paths.slice(0, 60).map(async (path) => [path, await read(path).catch(() => null)] as const)).then((found) => {
      if (!live) return;
      const next = new Map<string, Thread>();
      for (const [path, body] of found) if (body !== null && !body.encrypted) next.set(path, threadOf(body.text));
      setThreads(next);
    });
    return () => {
      live = false;
    };
    // `key` stands for `paths`, whose array is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, read]);
  return threads;
}

export function BotsPage(props: BotsPageProps) {
  const { hooks, routineState = null, seat, run, only, root, notes, compact, canEdit, me, faceOf, label, read, create, chooseMany, open, onPanel, people, addBot, workspaceId, workspace, storePicture, readPicture } = props;
  const { width: windowWidth } = useWindowDimensions();
  const styles = useThemedStyles(makeStyles);
  // A bot with a saved webhook is reached by it, whatever its card says (`bots.ts` `withHooks`); every bot's health, for
  // everyone who can see the page (Dev, 2026-11-27: "see the health of each bot at a glance, even if I dont own the bot").
  const hooked = useMemo(() => (hooks === undefined ? undefined : new Set(hooks.map((row) => row.bot))), [hooks]);
  const lookups = useMemo(() => (hooks === undefined ? undefined : botLookups(hooks, routineState, Date.now())), [hooks, routineState]);
  const bots = useMemo(() => withHooks(botsOf(root, notes, me), hooked), [root, notes, me, hooked]);
  const conversations = useMemo(() => conversationsOf(root, notes, bots, me), [root, notes, bots, me]);
  const [selected, setSelectedBot] = useState<string | null>(null);
  // A bot's chat (SUPA-267): a row opens it where the reader can write; its header opens the bot's panel.
  const [chatting, setChatting] = useState<string | null>(null);
  // A helper's thread (Dev, 2026-12-21), opened from its bot's Helpers line: the same chat, over the helper's note.
  const [helperOpen, setHelperOpen] = useState<{ bot: string; path: string } | null>(null);
  const chatOn = run !== undefined && me !== undefined && create !== undefined && canEdit;
  // An environment open in the side panel (null for a new one), from the Environments list or a bot's Environment row.
  const [envOpen, setEnvOpen] = useState<{ name: string | null; addSecret?: boolean } | null>(null);
  const setSelected = (slug: string | null) => {
    if (slug !== null) {
      setEnvOpen(null);
      setChatting(null);
    }
    setHelperOpen(null);
    setSelectedBot(slug);
  };
  const openChat = (slug: string | null) => {
    if (slug !== null) {
      setEnvOpen(null);
      setSelectedBot(null);
    }
    setFromChat(null);
    setHelperOpen(null);
    setChatting(slug);
  };
  const openHelper = (slug: string, path: string) => {
    setEnvOpen(null);
    setChatting(null);
    setSelectedBot(null);
    setHelperOpen({ bot: slug, path });
  };
  // On a phone, a bot's settings opened from its chat's header go back to that chat, not to the list.
  const [fromChat, setFromChat] = useState<string | null>(null);
  const mineCloud = bots.filter((each) => each.mine && each.run?.runsOn === "cloudflare");
  const envFolder = (bots.find((each) => each.mine) === undefined ? null : environmentFolderOf(bots.find((each) => each.mine)!.card.path)) ?? `${botsFolder(root)}/environments`;
  const environments = useMemo(() => environmentsIn(envFolder, notes), [envFolder, notes]);
  const editEnvironment = (name: string | null) => {
    setSelectedBot(null);
    setChatting(null);
    setHelperOpen(null);
    setAddPanel(false);
    setEnvOpen({ name });
  };
  // "+ Add a bot" under the list, the same form an area's Owner menu opens (the owner, 2026-11-26: "no way to add new
  // bots on this page?"); the reader is offered first as whose it is.
  const [adding, setAdding] = useState(false);
  // Under the bot runner flag, "+ Add a bot" opens its steps in the side panel instead (`AddBotPanel.tsx`).
  const [addPanel, setAddPanelState] = useState(() => addMemoryOf(root).open);
  const setAddPanel = (open: boolean) => {
    rememberAdd(root, open ? { open } : { open: false, draft: null, done: null });
    setAddPanelState(open);
  };
  const known = usePeopleList(people, adding);
  const whoseChoices = me === undefined ? known : [me, ...known.filter((each) => each.toLowerCase() !== me.toLowerCase())];
  // `only` is a bot's own folder (`bots/shyoh/muse`), or an owner's (`bots/shyoh`), whose bots are listed (bots grouped
  // by owner, Dev2 2026-11-28). An older caller's bare slug still finds its bot.
  const onlyBot =
    only === undefined
      ? undefined
      : (bots.find((each) => each.mailFolder === `${only}/mail`) ?? (only.includes("/") ? undefined : bots.find((each) => each.slug === only)));
  const ownersBots = only !== undefined && onlyBot === undefined ? bots.filter((each) => each.mailFolder.startsWith(`${only}/`)) : [];
  const listOnly = ownersBots.length > 0 ? undefined : only;
  const bot = listOnly !== undefined ? onlyBot : selected === null ? undefined : bots.find((each) => each.slug === selected);
  // Only the open bot's mail is read, for its panel: every bot's was read in full as the page opened, up to 60 notes,
  // while the list itself draws none of it (Dev, 2026-12-01: "the bots page" among the pages that "load super slow").
  const threadPaths = useMemo(() => threadPathsFor(bot, conversations), [bot, conversations]);
  const threads = useThreads(threadPaths, read);
  // The reader's newest line with each bot, for the chat list: only their own notes that exist, read once per list.
  const lasts = useChatLasts(chatOn ? bots : [], me, notes, read);

  // A secret link (`bot_run` secret-link, `?environment=web-app`): that environment opens once, on its Add secret form.
  // A name the page doesn't hold leaves the page as it is.
  const linked = useLinkedEnvironment();
  const linkOpened = useRef(false);
  const linkHeld = linked !== null && run !== undefined && listOnly === undefined && environments.some((each) => each.name === linked);
  useEffect(() => {
    if (!linkHeld || linkOpened.current) return;
    linkOpened.current = true;
    setSelectedBot(null);
    setEnvOpen({ name: linked, addSecret: true });
  }, [linkHeld, linked]);

  // The bot shows in the side panel where the page has one; on a phone it takes the page's place.
  const slot = useRef(panelSlot()).current;
  // Drawn in the page's place on a phone: each panel fills the column it sits in, up to this width, never sized from
  // the window (A-B4: at 390 the window gave 358 in a 308 column, and every Setup value was cut).
  const inPlace = compact ? 360 : 560;
  const addProps: Omit<AddBotPanelProps, "width"> | null =
    !addPanel || run === undefined || addBot === undefined || me === undefined
      ? null
      : {
          io: run,
          mailFor: (name) => newBotMailName(botCardsIn(root, notes), name, me),
          create: async (d) => {
            const named = agentName(d.name);
            if ("problem" in named) return { error: named.problem };
            const mail = newBotMailName(botCardsIn(root, notes), named.name, me);
            const why = await addBot(named.name, me, appForHarness(d.harness), draftChanges(d));
            return why === null ? { mail } : { error: why };
          },
          promptFor: (mail) => {
            const made = bots.find((each) => each.slug === mail);
            return made === undefined ? null : botSetupPrompt(made.card, [], workspace, made.card.path);
          },
          onClose: () => setAddPanel(false),
          remembered: (() => {
            const kept = addMemoryOf(root);
            return kept.draft !== null && kept.done !== null ? { draft: kept.draft, done: kept.done } : null;
          })(),
          onCreated: (draft, done) => rememberAdd(root, { draft, done }),
          onAgain: () => rememberAdd(root, { draft: null, done: null }),
        };
  // On a phone a panel is a page of its own, with Back to the list (the bot runner mocks, fix 6), or to the chat it was
  // opened from.
  const back = onPanel === undefined && listOnly === undefined ? (fromChat !== null && fromChat === selected ? "Chat" : "Bots") : undefined;
  const envNotes: EnvironmentNotes = {
    read: async (path) => (read === undefined ? null : await read(path).then((found) => (found === null || found.encrypted ? null : { text: found.text })).catch(() => null)),
    write: async (path, text, etag) => {
      if (create === undefined || etag !== undefined) throw new Error("No writer");
      await create(path, text);
    },
  };
  const envProps: EnvironmentHeld | null =
    envOpen === null || run === undefined || listOnly !== undefined
      ? null
      : { name: envOpen.name, ...(envOpen.addSecret === true ? { addSecret: true } : {}), folder: envFolder, environments, run, bot: mineCloud[0]?.slug ?? null, compact, ...(back === undefined ? {} : { back }), ...(workspaceId === undefined ? {} : { workspaceId }), fallback: envNotes, onClose: () => setEnvOpen(null), onSaved: () => setEnvOpen(null) };
  const talkingTo = helperOpen?.bot ?? chatting;
  const chatBot = chatOn && listOnly === undefined && talkingTo !== null ? bots.find((each) => each.slug === talkingTo) : undefined;
  const helper = chatBot === undefined || helperOpen === null ? undefined : helpersOf(chatBot, notes).find((each) => each.path === helperOpen.path);
  let chatProps: BotChatScreenProps | null = null;
  if (chatBot !== undefined && run !== undefined && me !== undefined && create !== undefined && (helperOpen === null || helper !== undefined)) {
    const path = helper?.path ?? botMailNote(chatBot, me);
    const slug = chatBot.slug;
    // A helper's thread goes back to its bot's panel, where its Helpers line opened it.
    const back = helper === undefined ? () => setChatting(null) : () => setSelected(slug);
    chatProps = {
      bot: chatBot, me, path, exists: notes.some((note) => note.path === path), run, create, face: faceOf(chatBot.ownerLine),
      ...(helper === undefined ? {} : { helper }),
      ...(workspaceId === undefined ? {} : { workspaceId }), ...(lookups === undefined ? {} : { lookups }),
      ...(onPanel === undefined ? { onBack: back } : {}),
      onOpenPanel: () => {
        setSelected(slug);
        if (onPanel === undefined && helper === undefined) setFromChat(slug);
      },
      ...(storePicture === undefined || !canEdit ? {} : { storePicture }),
      ...(readPicture === undefined ? {} : { readPicture }),
    };
  }
  const panel =
    envProps !== null
      ? { env: envProps }
      : addProps !== null && listOnly === undefined
      ? { add: addProps }
      : chatProps !== null
      ? { chat: chatProps }
      : bot === undefined
      ? null
      : { bot, root, notes, conversations, threads, canEdit, ...(me === undefined ? {} : { me }), faceOf, label, ...(create === undefined ? {} : { create }), ...(workspaceId === undefined ? {} : { workspaceId }), ...(workspace === undefined ? {} : { workspace }), ...(lookups === undefined ? {} : { lookups }), chooseMany, open, ...(run === undefined ? {} : { run, editEnvironment }), ...(chatOn ? { openHelper: (path: string) => openHelper(bot.slug, path) } : {}), ...(back === undefined ? {} : { back }), onClose: () => (listOnly !== undefined ? open(botsFolder(root)) : fromChat !== null && fromChat === selected ? openChat(fromChat) : setSelected(null)) };
  useEffect(() => slot.set(panel));
  const panelOpen = (bot !== undefined || addProps !== null || envProps !== null || chatProps !== null) && onPanel !== undefined && listOnly === undefined;
  useEffect(() => {
    onPanel?.(panelOpen ? (width: number) => <PanelSlotView slot={slot} width={width} /> : null);
  }, [onPanel, panelOpen, slot]);
  useEffect(() => () => onPanel?.(null), [onPanel]);

  // A bot's own folder page (`bots/<owner>/<bot>/`) is that bot's panel, drawn as the page.
  if (listOnly !== undefined && panel !== null && !("env" in panel) && !("add" in panel) && !("chat" in panel)) return <AnyBotPanel {...panel} width={inPlace} />;
  // On a phone each panel is a full page pushed over the list (`PushedPage.tsx`): the chat with its back chevron
  // (chat-ui-spec section 1), and a bot's settings, Add a bot and an environment with their "‹ Bots".
  const phoneWidth = Math.min(560, Math.max(280, windowWidth - 2 * space.x4));
  const phonePanel = (body: React.ReactNode) => (
    <ScrollView style={styles.phoneScroll} contentContainerStyle={styles.phoneBody} keyboardShouldPersistTaps="handled">
      {body}
    </ScrollView>
  );
  const phonePage =
    onPanel !== undefined || listOnly !== undefined || panel === null ? null : envProps !== null ? (
      <PushedPage onBack={envProps.onClose} testID="bots-phone-page">
        {phonePanel(<AnyEnvironmentPanel {...envProps} width={phoneWidth} />)}
      </PushedPage>
    ) : addProps !== null ? (
      <PushedPage onBack={addProps.onClose} testID="bots-phone-page">
        {phonePanel(<AddBotPanel {...addProps} width={phoneWidth} />)}
      </PushedPage>
    ) : chatProps !== null ? (
      <PushedPage onBack={chatProps.onBack ?? (() => setChatting(null))} testID="bots-phone-page">
        <BotChatScreen {...chatProps} />
      </PushedPage>
    ) : bot !== undefined && "bot" in panel ? (
      <PushedPage onBack={panel.onClose} testID="bots-phone-page">
        {phonePanel(<AnyBotPanel {...panel} width={phoneWidth} />)}
      </PushedPage>
    ) : null;
  if (listOnly !== undefined) {
    return (
      <Text variant="treeMeta" style={styles.muted} testID="bot-page-missing">
        No card here yet: a bot's card is its folder's about.md.
      </Text>
    );
  }

  const groups = new Map<string, Bot[]>();
  // With chat on, each group is ordered by its newest message with the reader, then by name (chat-ui-spec section 1).
  const listed = ownersBots.length > 0 ? ownersBots : bots;
  const ordered = chatOn ? chatListOrder(listed.map((each) => ({ ...chatItemOf(each, lasts), bot: each }))).map((item) => item.bot) : listed;
  for (const each of ordered) {
    const key = each.mine ? "mine" : each.whose || "nobody";
    groups.set(key, [...(groups.get(key) ?? []), each]);
  }
  return (
    <BotLookupsScope lookups={lookups}>
    <View style={styles.page} testID="areas-bots-view">
      {phonePage}
      {/* The reader's own seat, above the list (placement A, SUPA-194); drawn only while the seat is on for them. The
          gateway knows who is reading, so the bar never waits on the owner search that names the "Yours" group. */}
      {seat === undefined ? null : <DelegateBar io={seat} faceOf={faceOf} compact={compact} />}
      {canEdit && create !== undefined && me !== undefined && bots.length > 0 ? (
        <AnyRefreshAll bots={bots} notes={notes} me={me} create={create} {...(workspace === undefined ? {} : { workspace })} {...(workspaceId === undefined ? {} : { workspaceId })} />
      ) : null}
      {bots.length === 0 ? (
        <Text variant="treeMeta" style={styles.muted}>
          {addBot === undefined ? "No bots yet." : "No bots yet. Add one below, then give it an area from that area's Owner list."}
        </Text>
      ) : null}
      {[...groups].map(([key, list]) => (
        <View key={key} style={styles.group}>
          <Text variant="eyebrow" style={styles.groupTitle}>
            {key === "mine" ? `Yours${me ? ` · ${me}` : ""}` : key === "nobody" ? "Nobody's yet" : `${key}'s · only ${key} can change them`}
          </Text>
          {list.map((each) => (
            <BotRow key={each.slug} compact={compact} bot={each} last={chatOn ? chatItemOf(each, lasts) : null} io={run !== undefined && each.mine && (each.run?.runsOn === "cloudflare" || each.run?.runsOn === "computer") ? run : undefined} helpers={liveLine(helpersOf(each, notes))} face={faceOf(each.ownerLine)} selected={!addPanel && (each.slug === selected || each.slug === chatting || each.slug === helperOpen?.bot)} onPress={() => { setAddPanel(false); setFromChat(null); if (chatOn) return openChat(each.slug === chatting && !addPanel ? null : each.slug); setSelected(each.slug === selected && !addPanel ? null : each.slug); }} />
          ))}
        </View>
      ))}
      {addBot === undefined ? null : adding ? (
        <AddBotForm
          people={whoseChoices}
          label={label}
          onAdd={async (name, whose, app) => {
            const why = await addBot(name, whose, app);
            if (why === null) {
              setAdding(false);
              setSelected(name);
            }
            return why;
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <Pressable
          onPress={() => {
            if (run === undefined || me === undefined) return setAdding(true);
            setSelected(null);
            setAddPanel(true);
          }}
          accessibilityRole="button"
          style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, styles.addRow, (hovered || addPanel) && styles.rowOn]}
          testID="bots-add"
        >
          <Text variant="tree" style={styles.addWord}>
            + Add a bot
          </Text>
        </Pressable>
      )}
      {run === undefined || me === undefined || ownersBots.length > 0 ? null : (
        <EnvironmentsList environments={environments} bots={bots.filter((each) => each.mine)} selected={envOpen === null ? undefined : envOpen.name} onOpen={editEnvironment} canAdd={canEdit} run={run} secretsBot={mineCloud[0]?.slug ?? null} />
      )}
    </View>
    </BotLookupsScope>
  );
}

/** "20% of its week here", "Caps: 30% in 2 areas", or "No caps". */
export function capWords(bot: Bot): string {
  const capped = bot.areas.filter((area) => area.cap !== null);
  if (capped.length === 0) return "No caps";
  const total = capped.reduce((sum, area) => sum + (area.cap ?? 0), 0);
  return capped.length === 1 ? `${total}% of its week here` : `${total}% of its week over ${capped.length} areas`;
}

/** A bot as a chat-list row: its newest line with the reader, from `useChatLasts`. */
function chatItemOf(bot: Bot, lasts: ReadonlyMap<string, ChatListItem["last"]>): ChatListItem {
  return { slug: bot.slug, name: bot.shown, last: lasts.get(bot.slug) ?? null, unread: 0 };
}

function BotRow({ bot, io, face, selected, compact, helpers, last, onPress }: { bot: Bot; io: BotRunIO | undefined; face: Face; selected: boolean; compact: boolean; helpers: string | null; last: ChatListItem | null; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  // The runner's own check, read only for the reader's own Cloudflare bots (`io` is undefined for the rest).
  const runner = useBotRun(io, bot.slug);
  const needs = runner.status?.on === true ? healthLine(runner.status.run.health) : null;
  const health = useBotHealth(bot.slug, bot.card.reach, cardPresence(bot.card));
  // A bot on a lent computer says where its run is, from the gateway: waiting for a computer, or running on one. Idle,
  // it is answering: it keeps no check-in cadence for its health word to read.
  const hosted = bot.run?.runsOn === "computer" && runner.status?.on === true && health?.state !== "paused" ? runner.status : null;
  const place = hosted === null ? null : (placeStatus(hosted.place, hosted.run.state === "running") ?? (hosted.run.state === "running" ? null : ({ tone: "ok", words: "Answering" } as const)));
  const mail = useBotMail(bot.slug);
  const mailLine = mailWords(mail);
  const where = bot.areas.length === 0 ? "Holds no area yet" : bot.areas.map((area) => area.title).join(", ");
  return (
    <Pressable
      onPress={onPress}
      accessibilityLabel={`${bot.name}, ${(botLabel(bot.card.bot) || "Bot")}${place !== null ? `, ${place.words}` : health === undefined ? "" : `, ${health.word}`}${needs === null ? "" : `, Needs you, ${needs.reason}`}${helpers === null ? "" : `, ${helpers}`}${mailLine === null ? "" : `, ${mailLine}`}`}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [styles.row, (hovered || selected) && styles.rowOn]}
      testID={`areas-bot-${bot.name}`}
    >
      <OwnerFace face={face} size={24} />
      <View style={styles.rowText}>
        <Text variant="tree" numberOfLines={1} style={styles.name}>
          {bot.shown}
        </Text>
        <Text variant="treeMeta" numberOfLines={1} style={styles.muted} testID={last?.last ? `areas-bot-last-${bot.name}` : undefined}>
          {(last === null ? null : lastLineWords(last)) ?? `${botLabel(bot.card.bot) || "Bot"} · ${where}`}
        </Text>
        {/* "Needs you · Mail waiting 40 min": the runner's check in a few words; its fix is in the bot's panel. It waits on
            its person, so it is the amber underline, as in the bot's panel (RunHealthLine), never the red box (guide 2). */}
        {needs === null ? null : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.needs} testID={`areas-bot-needs-${bot.name}`}>
            <StatusWords tone="waiting" variant="treeMeta">Needs you</StatusWords>
            {` · ${needs.reason}`}
          </Text>
        )}
        {/* "2 helpers working": the sessions it started for deep work, when any is live (`botHelpers.ts`). */}
        {helpers === null ? null : (
          <Text variant="treeMeta" numberOfLines={1} style={styles.muted} testID={`areas-bot-helpers-${bot.name}`}>
            {helpers}
          </Text>
        )}
      </View>
      {/* Its health, for everyone who sees the list, its person or not (Dev, 2026-11-27); its caps under it, where
          there is room (a phone leaves them to the bot's Works in tab). */}
      <View style={styles.side}>
        {last?.last ? (
          <Text variant="treeMeta" style={styles.muted} numberOfLines={1} testID={`areas-bot-time-${bot.name}`}>
            {listTime(last.last.at, new Date())}
          </Text>
        ) : null}
        {place === null ? null : (
          <StatusWords tone={place.tone} variant="treeMeta" testID={`areas-bot-place-${bot.name}`}>{place.words}</StatusWords>
        )}
        {place === null && runner.status?.on === true && runner.status.run.state === "running" ? (
          <StatusWords tone="track" variant="treeMeta" testID={`areas-bot-working-${bot.name}`}>Working</StatusWords>
        ) : null}
        {health === undefined || hosted !== null ? null : (
          <StatusWords tone={healthTone(health.tone)} variant="treeMeta" accessibilityLabel={health.word} testID={`areas-bot-health-${bot.name}`}>
            {health.word}
          </StatusWords>
        )}
        {/* Its mail waiting, read or not (projects/legible-messaging-state): a silent bot reads apart from a busy one. */}
        {last === null ? (
          <MailCounts mail={mail} testID={`areas-bot-mail-${bot.name}`} />
        ) : (
          <UnreadDot mail={mail} testID={`areas-bot-mail-${bot.name}`} />
        )}
        {compact ? null : (
          <Text variant="treeMeta" style={styles.muted} numberOfLines={1}>
            {capWords(bot)}
          </Text>
        )}
      </View>
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { gap: space.x2 },
    muted: { color: colors.muted },
    group: { gap: 2, marginTop: space.x2 },
    groupTitle: { marginBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 52, paddingVertical: 6, paddingHorizontal: space.x2, marginHorizontal: -space.x2, borderRadius: radii.sm },
    rowOn: { backgroundColor: colors.chipFill },
    rowText: { flexGrow: 1, flexShrink: 1, minWidth: 0 },
    name: { fontWeight: "600" },
    side: { alignItems: "flex-end", gap: 2, flexShrink: 0, maxWidth: "45%" },
    addRow: { minHeight: 40, marginTop: space.x1 },
    addWord: { color: colors.noteLink },
    needs: { color: colors.text2, marginTop: 2 },
    phoneScroll: { flex: 1 },
    phoneBody: { paddingHorizontal: space.x4, paddingVertical: space.x2, alignItems: "center" },
  });
