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
import { ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { GroupHeading, ListGroup, ListRow, ROW_FACE, RowFact } from "../../../../design/components/ListRow";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { ListNote } from "../../listBlock/model";
import type { PropertyChanges } from "../useFolderPage";
import { giveFocusBack } from "../../../../design/components/menuPress";
import { useFocusBack } from "../tasks/usePanelBox";
import { OwnerFace, type Face } from "../Glyphs";
import { botsOf, conversationsOf, mailOfBot, withHooks, type Bot, type Conversation } from "./bots";
import { botsFolder } from "../cards";
import { AnyBotPanel } from "./LiveBotPanel";
import { AnyEnvironmentPanel } from "./EnvironmentPanel";
import { BotDirectoryRows } from "./BotDirectoryRows";
import type { BotDirectory } from "./useBotDirectory";
import { ownerFolder, refreshTargets } from "./botDirectory";
import { AnyRefreshAll } from "./RefreshAll";
import { panelSlot, PanelSlotView, type EnvironmentHeld } from "./botPanelSlot";
import { botLabel } from "@context/shared/src/areaBots.cjs";
import type { OwnerSearch } from "../../owners";
import { BotLookupsScope, botLookups, botStatusNow, cardPresence, mailWords, useBotHealth, useBotMail } from "./botHealth";
import type { HookRow } from "./PanelBotHook";
import type { RoutineStateNow } from "../routineState";
import { AddBotForm, usePeopleList } from "./PanelBotFields";
import { helpersOf, liveLine } from "./botHelpers";
import { newBotMailName } from "@context/shared/src/botFolders.cjs";
import { agentName } from "../agents";
import { botCardsIn } from "../cards";
import { AddBotPanel, type AddBotPanelProps } from "./AddBotPanel";
import { addMemoryOf, rememberAdd, addBotAnswered, addBotAsked } from "./addBotMemory";
import { botSetupPrompt } from "./PanelBotFields";
import { appForHarness, draftChanges, harnessWords } from "./runSetup";
import type { BotRunIO } from "./useBotRunIO";
import { placeStatus } from "./botComputers";
import { useBotRun } from "./useBotRun";
import { fewAtOnce } from "./fewAtOnce";
import { StatusWords } from "../../../../design/components/StatusWords";
import { healthLine } from "./runHealth";
import { environmentFolderOf, environmentsIn } from "./environments";
import { EnvironmentsList } from "./EnvironmentsList";
import type { EnvironmentNotes } from "./EnvironmentPanel";
import { useLinkedEnvironment, useLinkedOpenRouter } from "./linkedEnvironment";
import { BotChatScreen, type BotChatScreenProps } from "../../../../botChat/BotChatScreen";
import { botMailNote } from "./bots";
import { useChatLasts } from "../../../../botChat/useChatLasts";
import { chatListOrder, lastLineWords, listTime, type ChatListItem } from "../../../../botChat/botChatModel";
import { botPlaceWords, ELSEWHERE } from "./botPlace";
import { TexRow, useStraightToTex, type BotsOnTex } from "./TexFirst";
import { PushedPage, usePushedOver } from "../../../../design/components/PushedPage";
import type { FolderListSource } from "../../listBlock/model";
import { BackButton } from "../../../../design/components/BackButton";
import { useBotHelperNotes } from "./useBotHelperNotes";
import { useNotesUnder } from "./useNotesUnder";
import { useThreads } from "./useThreads";
import { AREAS } from "../areasHere";
import { useAreasOn } from "../../../plugins/areasOn";

/** How many rows ask for their bot's status at once. */
const ROWS_AT_ONCE = 4;

/** Where the delegate bar is drawn: as rows of the directory or its own card. */
export interface SeatBarPlace {
  rows: boolean;
  faceOf: (who: string | null) => Face;
  compact: boolean;
}

export interface BotsPageProps {
  directory?: BotDirectory;
  root: string;
  /** On a bot's own folder page, that bot's slug: the page is that bot's panel. */
  only?: string;
  notes: readonly ListNote[];
  /** Reads the open bot's own `helpers/` folder, which sits below what the page's notes hold (`useBotHelperNotes.ts`). */
  source?: FolderListSource;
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
  /** Draws the reader's own delegate seat above the list; absent where the gateway can't be asked. Organization's, handed in (`../AreasPage.tsx`). */
  seatBar?: (at: SeatBarPlace) => React.ReactNode;
  /** Keeps a picture in the workspace, for a picture sent in a bot's chat; absent where the reader may not write. */
  storePicture?: BotChatScreenProps["storePicture"];
  /** A picture a note embeds, read through that note, for the pictures in a bot's chat. */
  readPicture?: BotChatScreenProps["readPicture"];
  /** One kind of bot: Tex first, and where each bot runs. Absent for a visitor. */
  onTex?: BotsOnTex;
  /** Whether every note of the folder has been read, so a list with no bots has none. */
  complete?: boolean;
}

/** The mail notes the page reads in full: the open bot's own, none while only the list shows. */
export function threadPathsFor(bot: Bot | undefined, conversations: readonly Conversation[]): string[] {
  return bot === undefined ? [] : mailOfBot(bot, conversations).map((each) => each.path);
}

export function BotsPage(props: BotsPageProps) {
  const { hooks, routineState = null, seatBar, run, only, root, notes, compact, canEdit, me, faceOf, label, read, create, chooseMany, open, onPanel, people, addBot, workspaceId, workspace, storePicture, readPicture, onTex, complete = false } = props;
  const { directory } = props;
  const toolsHere = !directory || directory.mine;
  const memory = directory ? JSON.stringify([workspaceId, directory.folder, me]) : root;
  const { width: windowWidth } = useWindowDimensions();
  const styles = useThemedStyles(makeStyles);
  // A bot with a saved webhook is reached by it, whatever its card says (`bots.ts` `withHooks`); every bot's health, for
  // everyone who can see the page (Dev, 2026-11-27: "see the health of each bot at a glance, even if I dont own the bot").
  const hooked = useMemo(() => (hooks === undefined ? undefined : new Set(hooks.map((row) => row.bot))), [hooks]);
  const lookups = useMemo(() => (hooks === undefined ? undefined : botLookups(hooks, routineState, Date.now())), [hooks, routineState]);
  const cards = directory?.cards;
  const areas = useAreasOn() === false ? null : AREAS;
  const bots = useMemo(() => {
    const all = withHooks(botsOf(root, notes, me, areas), hooked);
    if (!cards) return all;
    const paths = new Set(cards.map(card => card.path));
    return all.filter(bot => paths.has(bot.card.path));
  }, [root, notes, me, areas, hooked, cards]);
  const conversations = useMemo(() => conversationsOf(root, notes, bots, me, areas), [root, notes, bots, me, areas]);
  const [selected, setSelectedBot] = useState<string | null>(null);
  // A bot's chat (SUPA-267), where the reader can write. In the side panel a row opens the bot's profile, whose Chat
  // button opens this and whose Back returns there (Dev, 2026-12-24: "why are we not showing the bot profile on the
  // right side"); on a phone the list is the chat list, so a row opens the chat and its header the bot's settings.
  const [chatting, setChatting] = useState<string | null>(null);
  // A helper's thread (Dev, 2026-12-21), opened from its bot's Helpers line: the same chat, over the helper's note.
  const [helperOpen, setHelperOpen] = useState<{ bot: string; path: string } | null>(null);
  const chatOn = run !== undefined && me !== undefined && create !== undefined && canEdit;
  // Every row asks for its own bot's status: a few at once, so a long list never sends them all in one second.
  const rowRun = useMemo(() => (run === undefined ? undefined : { ...run, status: fewAtOnce(run.status, ROWS_AT_ONCE) }), [run]);
  // An environment open in the side panel (null for a new one), from the Environments list or a bot's Environment row.
  const [envOpen, setEnvOpen] = useState<{ name: string | null; addSecret?: boolean; addOpenRouter?: boolean } | null>(null);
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

  const linked = useLinkedEnvironment();
  const openRouter = useLinkedOpenRouter();
  const linkedOwner = linked && directory?.home ? ownerFolder(me) : null;
  const cloudPool = linkedOwner ? botsOf(root, directory?.linkedCards ?? [], me, areas) : bots;
  const accountBot = cloudPool.find(each => each.mine && (each.run?.runsOn === "cloudflare" || each.run?.runsOn === "computer"));
  const mineCloud = cloudPool.filter(each => each.mine && each.run?.runsOn === "cloudflare");
  const envFolder = directory ? (linkedOwner ?? directory.folder) + "/environments" : (bots.find((each) => each.mine) === undefined ? null : environmentFolderOf(bots.find((each) => each.mine)!.card.path)) ?? `${botsFolder(root)}/environments`;
  // `bots/<owner>/environments/` is a folder lower than the page's listing goes, so it is read on its own.
  const withEnvironments = useNotesUnder(props.source, (toolsHere || linkedOwner) && (!directory || run) ? envFolder : null, notes);
  const environments = useMemo(() => environmentsIn(envFolder, withEnvironments), [envFolder, withEnvironments]);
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
  const [addPanel, setAddPanelState] = useState(() => !directory && addMemoryOf(memory).open);
  useFocusBack(directory && (addPanel || adding) ? "add" : null, { add: ["bots-add"] });
  const setAddPanel = (open: boolean) => {
    rememberAdd(memory, open ? { open } : { open: false, draft: null, done: null });
    setAddPanelState(open);
  };
  const showAdd = () => {
    if (run === undefined || me === undefined) return setAdding(true);
    setSelected(null);
    setAddPanel(true);
  };
  const startAdding = () => directory ? directory.prepare(null, showAdd) : showAdd();
  // Sent here from Agent Mail's "Add a bot": opened on it, and not sent on to Tex for having no bot yet.
  const [sentToAdd] = useState(() => toolsHere && (addBotAsked(workspaceId, directory?.folder) || (!!directory && addMemoryOf(memory).open)));
  const mayAdd = addBot !== undefined;
  // Left before it could open, it is not asked for any more.
  useEffect(() => { if (!directory) return addBotAnswered; }, [directory]);
  useEffect(() => {
    if (!sentToAdd || !mayAdd) return;
    addBotAnswered();
    startAdding();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as soon as the reader may
  }, [sentToAdd, mayAdd]);
  const known = usePeopleList(people, adding);
  const whoseChoices = directory && me ? [me] : me === undefined ? known : [me, ...known.filter((each) => each.toLowerCase() !== me.toLowerCase())];
  // `only` is a bot's own folder (`bots/shyoh/muse`), or an owner's (`bots/shyoh`), whose bots are listed (bots grouped
  // by owner, Dev2 2026-11-28). An older caller's bare slug still finds its bot.
  const onlyBot =
    only === undefined
      ? undefined
      : (bots.find((each) => each.mailFolder === `${only}/mail`) ?? (only.includes("/") ? undefined : bots.find((each) => each.slug === only)));
  const ownersBots = only !== undefined && onlyBot === undefined ? bots.filter((each) => each.mailFolder.startsWith(`${only}/`)) : [];
  const listOnly = ownersBots.length > 0 ? undefined : only;
  const bot = listOnly !== undefined ? onlyBot : selected === null ? undefined : bots.find((each) => each.slug === selected);
  const helperBot = bot ?? (helperOpen === null ? undefined : bots.find((each) => each.slug === helperOpen.bot));
  const helperNotes = useBotHelperNotes(props.source, helperBot?.card.path, withEnvironments);
  // Only the open bot's mail is read, for its panel: every bot's was read in full as the page opened, up to 60 notes,
  // while the list itself draws none of it (Dev, 2026-12-01: "the bots page" among the pages that "load super slow").
  const threadPaths = useMemo(() => threadPathsFor(bot, conversations), [bot, conversations]);
  const threads = useThreads(threadPaths, read);
  const texFirst = toolsHere && onTex?.tex === true && only === undefined;
  useStraightToTex(`${workspaceId ?? ""}:${root}`, directory || !texFirst || !complete || sentToAdd ? null : bots.length === 0);
  // The reader's newest line with each bot, for the chat list: only their own notes that exist, read once per list.
  const lasts = useChatLasts(chatOn && !directory ? bots : [], me, notes, read);

  // A secret link (`bot_run` secret-link, `?environment=web-app`): that environment opens once, on its Add secret form.
  // A name the page doesn't hold leaves the page as it is.
  const linkOpened = useRef(false);
  const linkHeld = (toolsHere || !!linkedOwner) && linked !== null && run !== undefined && listOnly === undefined && environments.some((each) => each.name === linked);
  useEffect(() => {
    if (!linkHeld || linkOpened.current) return;
    linkOpened.current = true;
    setSelectedBot(null);
    setEnvOpen({ name: linked, addSecret: !openRouter, addOpenRouter: openRouter });
  }, [linkHeld, linked, openRouter]);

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
          onClose: () => {
            // The desktop slot remains mounted as it closes, so its Close button still holds focus.
            if (directory && onPanel && typeof document !== "undefined") {
              giveFocusBack(document.querySelector('[data-testid="bots-add"]'), [document.querySelector('[data-testid="add-bot-panel"]')]);
            }
            setAddPanel(false);
          },
          remembered: (() => {
            const kept = addMemoryOf(memory);
            return kept.draft !== null && kept.done !== null ? { draft: kept.draft, done: kept.done } : null;
          })(),
          onCreated: (draft, done) => rememberAdd(memory, { draft, done }),
          onAgain: () => rememberAdd(memory, { draft: null, done: null }),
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
      : { name: envOpen.name, addOpenRouter: envOpen.addOpenRouter === true, accountBot: accountBot?.slug ?? null, ...(envOpen.addSecret === true ? { addSecret: true } : {}), folder: envFolder, environments, run, bot: mineCloud[0]?.slug ?? null, compact, ...(back === undefined ? {} : { back }), ...(workspaceId === undefined ? {} : { workspaceId }), fallback: envNotes, onClose: () => setEnvOpen(null), onSaved: () => setEnvOpen(null) };
  const talkingTo = helperOpen?.bot ?? chatting;
  // On a bot's own folder page the only chat is one of its helpers' threads, opened over the panel the page draws.
  const chatBot = !chatOn || talkingTo === null ? undefined : listOnly === undefined ? bots.find((each) => each.slug === talkingTo) : onlyBot?.slug === talkingTo ? onlyBot : undefined;
  const helper = chatBot === undefined || helperOpen === null ? undefined : helpersOf(chatBot, helperNotes).find((each) => each.path === helperOpen.path);
  let chatProps: BotChatScreenProps | null = null;
  if (chatBot !== undefined && run !== undefined && me !== undefined && create !== undefined && (helperOpen === null || helper !== undefined)) {
    const path = helper?.path ?? botMailNote(chatBot, me);
    const slug = chatBot.slug;
    // In the side panel a chat goes back to its bot's profile. On a phone it goes back to the list, and a helper's
    // thread to its bot's settings, where its Helpers line opened it.
    const inPanel = onPanel !== undefined;
    const back = inPanel || helper !== undefined ? () => setSelected(slug) : () => setChatting(null);
    chatProps = {
      bot: chatBot, me, path, exists: helperNotes.some((note) => note.path === path), run, create, face: faceOf(chatBot.ownerLine), card: notes.find((note) => note.path === chatBot.card.path)?.properties ?? {},
      ...(helper === undefined ? {} : { helper }),
      ...(workspaceId === undefined ? {} : { workspaceId }), ...(lookups === undefined ? {} : { lookups }),
      onBack: back,
      inPanel,
      onOpenPanel: () => {
        setSelected(slug);
        if (onPanel === undefined && helper === undefined) setFromChat(slug);
      },
      ...(storePicture === undefined || !canEdit ? {} : { storePicture }),
      ...(readPicture === undefined ? {} : { readPicture }),
    };
  }
  const botPanel =
    bot === undefined
      ? null
      : { bot, root, notes: helperNotes, conversations, threads, canEdit, ...(me === undefined ? {} : { me }), faceOf, ...(create === undefined ? {} : { create }), ...(workspaceId === undefined ? {} : { workspaceId }), ...(workspace === undefined ? {} : { workspace }), ...(lookups === undefined ? {} : { lookups }), chooseMany, open, ...(run === undefined ? {} : { run, editEnvironment }), ...(props.source === undefined ? {} : { source: props.source }), ...(chatOn ? { openHelper: (path: string) => openHelper(bot.slug, path) } : {}), ...(listOnly !== undefined ? {} : { ...(chatOn && onPanel !== undefined ? { openChat: () => openChat(bot.slug) } : {}), openPage: () => open(bot.card.path.slice(0, bot.card.path.lastIndexOf("/"))) }), ...(back === undefined ? {} : { back }), onClose: () => (listOnly !== undefined ? open(botsFolder(root)) : fromChat !== null && fromChat === selected ? openChat(fromChat) : setSelected(null)) };
  const panel =
    envProps !== null
      ? { env: envProps }
      : addProps !== null && listOnly === undefined
      ? { add: addProps }
      : chatProps !== null
      ? { chat: chatProps }
      : botPanel;
  useEffect(() => slot.set(panel));
  const panelOpen = (bot !== undefined || addProps !== null || envProps !== null || chatProps !== null) && onPanel !== undefined && (listOnly === undefined || chatProps !== null);
  useEffect(() => {
    onPanel?.(panelOpen ? () => <PanelSlotView slot={slot} /> : null);
  }, [onPanel, panelOpen, slot]);
  useEffect(() => () => onPanel?.(null), [onPanel]);

  const release = directory?.release;
  useEffect(() => {
    if (!adding && !addPanel && selected === null && chatting === null && helperOpen === null) release?.();
  }, [adding, addPanel, selected, chatting, helperOpen, release]);

  const pushes = onPanel === undefined && listOnly === undefined;
  const arrives = usePushedOver(pushes && panel !== null, pushes);

  // A bot's own folder page (`bots/<owner>/<bot>/`) is that bot's panel, drawn as the page. A helper's thread opens
  // beside it, or on a phone as a page pushed over it, and the panel stays as it was for the way back.
  if (listOnly !== undefined && botPanel !== null) {
    return (
      <>
        <AnyBotPanel {...botPanel} page width={inPlace} />
        {chatProps === null || onPanel !== undefined ? null : (
          <PushedPage name="Chat" paper onBack={chatProps.onBack ?? (() => setHelperOpen(null))} testID="bots-phone-page">
            <BotChatScreen {...chatProps} />
          </PushedPage>
        )}
      </>
    );
  }
  // On a phone each panel is a full page pushed over the list (`PushedPage.tsx`): the chat with its back chevron
  // (chat-ui-spec section 1), and a bot's settings, Add a bot and an environment with their "‹ Bots".
  const phoneWidth = Math.min(560, Math.max(280, windowWidth - 2 * space.x4));
  const phonePanel = (body: React.ReactNode) => (
    <ScrollView style={styles.phoneScroll} contentContainerStyle={styles.phoneBody} keyboardShouldPersistTaps="handled">
      {body}
    </ScrollView>
  );
  const phonePage =
    !pushes || panel === null ? null : envProps !== null ? (
      <PushedPage name="Environment" onBack={envProps.onClose} arrives={arrives} level={2} testID="bots-phone-page">
        {phonePanel(<AnyEnvironmentPanel {...envProps} width={phoneWidth} />)}
      </PushedPage>
    ) : addProps !== null ? (
      <PushedPage name="Add a bot" onBack={addProps.onClose} arrives={arrives} testID="bots-phone-page">
        {phonePanel(<AddBotPanel {...addProps} width={phoneWidth} />)}
      </PushedPage>
    ) : chatProps !== null ? (
      <PushedPage name="Chat" onBack={chatProps.onBack ?? (() => setChatting(null))} arrives={arrives} level={helper === undefined ? 0 : 2} paper testID="bots-phone-page">
        <BotChatScreen {...chatProps} />
      </PushedPage>
    ) : bot !== undefined && "bot" in panel ? (
      <PushedPage name="Bot settings" onBack={panel.onClose} arrives={arrives} level={1} paper testID="bots-phone-page">
        <View style={styles.phoneBar}>
          <BackButton alone to={back ?? "Bots"} onPress={panel.onClose} touch testID="bot-panel-back" />
        </View>
        {phonePanel(<AnyBotPanel {...panel} barAbove width={phoneWidth} />)}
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
  const ordered = directory ? [] : chatOn ? chatListOrder(listed.map((each) => ({ ...chatItemOf(each, lasts), bot: each }))).map((item) => item.bot) : listed;
  for (const each of ordered) {
    const key = each.mine ? "mine" : each.whose || "nobody";
    groups.set(key, [...(groups.get(key) ?? []), each]);
  }
  // One kind of bot: the reader's own under "Your bots", with Add a bot as its last row.
  const addsToMine = onTex !== undefined && addBot !== undefined && only === undefined;
  if (addsToMine && !groups.has("mine")) groups.set("mine", []);
  const grouped = addsToMine ? [...groups].sort(([a], [b]) => Number(b === "mine") - Number(a === "mine")) : [...groups];
  const adder =
    addBot === undefined ? null : adding ? (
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
      <ListRow
        icon="plus"
        title="Add a bot"
        picked={addPanel}
        onPress={startAdding}
        testID="bots-add"
      />
    );
  // The reader's own seat (placement A, SUPA-194), drawn only while the seat is on for them, and Refresh all. The gateway
  // knows who is reading, so the bar never waits on the owner search that names the "Yours" group. Above the list, or
  // under it with one kind of bot, where nothing comes between Tex and the bots.
  const targets = directory ? refreshTargets(root, directory.folder, me ?? "", bots, directory.cards) : bots;
  const tools = (
    <>
      {seatBar?.({ rows: !!directory, faceOf, compact })}
      {canEdit && create !== undefined && me !== undefined && targets.length > 0 ? (
        <AnyRefreshAll {...(directory && props.source ? { own: { directory, source: props.source, root, compact } } : {})} bots={targets} notes={notes} me={me} create={create} {...(workspace === undefined ? {} : { workspace })} {...(workspaceId === undefined ? {} : { workspaceId })} />
      ) : null}
    </>
  );
  return (
    <BotLookupsScope lookups={lookups}>
    <View style={directory ? styles.directory : styles.page} testID="areas-bots-view">
      {phonePage}
      {texFirst ? (
        <TexRow
          others={panel !== null}
          onOpen={() => {
            setAddPanel(false);
            setFromChat(null);
            setChatting(null);
            setEnvOpen(null);
            setSelected(null);
          }}
        />
      ) : null}
      {directory ? (
        <BotDirectoryRows directory={directory} bots={bots} faceOf={faceOf} open={open}
          adder={directory.mine && directory.canWrite ? adder : null} selected={selected ?? chatting}
          onBot={each => {
            if (each.slug === selected) return setSelected(null);
            directory.prepare(each.card.path, () => {
              setAddPanel(false);
              setFromChat(null);
              if (chatOn && onPanel === undefined) openChat(each.slug);
              else setSelected(each.slug);
            });
          }} />
      ) : <>
      {onTex === undefined ? tools : null}
      {bots.length === 0 && !addsToMine ? (
        <Text variant="treeMeta" style={styles.muted}>
          {addBot === undefined ? "No bots yet." : "No bots yet. Add one below, then give it an area from that area's Owner list."}
        </Text>
      ) : null}
      {grouped.map(([key, list]) => (
        <View key={key} style={styles.group}>
          <GroupHeading>
            {key === "mine" && onTex !== undefined ? "Your bots" : key === "mine" ? `Yours${me ? ` · ${me}` : ""}` : key === "nobody" ? "Nobody's yet" : `${key}'s · only ${key} can change them`}
          </GroupHeading>
          <ListGroup>
          {list.map((each) => (
            <BotRow key={each.slug} bot={each} compact={compact} last={chatOn ? chatItemOf(each, lasts) : null} io={run !== undefined && (each.run?.runsOn === "cloudflare" || each.run?.runsOn === "computer") ? rowRun : undefined} helpers={liveLine(helpersOf(each, notes))} place={onTex === undefined ? null : botPlaceWords(notes.find((note) => note.path === each.card.path)?.properties, each.mine)} face={faceOf(each.ownerLine)} selected={!addPanel && (each.slug === selected || each.slug === chatting || each.slug === helperOpen?.bot)} onPress={() => { setAddPanel(false); setFromChat(null); if (chatOn && onPanel === undefined) return openChat(each.slug === chatting && !addPanel ? null : each.slug); setSelected(each.slug === selected && !addPanel ? null : each.slug); }} />
          ))}
          {addsToMine && key === "mine" && !adding ? adder : null}
          </ListGroup>
          {addsToMine && key === "mine" && adding ? adder : null}
        </View>
      ))}
      {addsToMine || adder === null ? null : adding ? adder : <ListGroup>{adder}</ListGroup>}
      </>}
      {toolsHere && (directory || onTex !== undefined) ? tools : null}
      {!toolsHere || run === undefined || me === undefined || ownersBots.length > 0 ? null : (
        <EnvironmentsList environments={environments} bots={bots.filter((each) => each.mine)} selected={envOpen === null ? undefined : envOpen.name} onOpen={editEnvironment} canAdd={canEdit} run={run} secretsBot={mineCloud[0]?.slug ?? null} />
      )}
    </View>
    </BotLookupsScope>
  );
}

/** A bot as a chat-list row: its newest line with the reader, from `useChatLasts`. */
function chatItemOf(bot: Bot, lasts: ReadonlyMap<string, ChatListItem["last"]>): ChatListItem {
  return { slug: bot.slug, name: bot.shown, last: lasts.get(bot.slug) ?? null, unread: 0 };
}

function BotRow({ bot, compact, io, face, selected, helpers, place, last, onPress }: { bot: Bot; compact: boolean; io: BotRunIO | undefined; face: Face; selected: boolean; helpers: string | null; /** Where it runs, under one kind of bot; null draws today's row. */ place: string | null; last: ChatListItem | null; onPress: () => void }) {
  const styles = useThemedStyles(makeStyles);
  // The runner's own check, for every bot Context runs, as its panel has it (`io` is undefined for the rest).
  const runner = useBotRun(io, bot.slug);
  const needs = runner.status?.on === true ? healthLine(runner.status.run.health) : null;
  const whom = bot.mine ? "you" : bot.whose || "its person";
  const health = useBotHealth(bot.slug, bot.card.reach, cardPresence(bot.card));
  // A bot on a lent computer says where its run is, from the gateway: waiting for a computer, or running on one. Idle,
  // it says what every bot's row says.
  const hosted = bot.run?.runsOn === "computer" && runner.status?.on === true && health?.state !== "paused" ? runner.status : null;
  const runPlace = hosted === null ? null : placeStatus(hosted.place, hosted.run.state === "running");
  const mail = useBotMail(bot.slug);
  const mailLine = mailWords(mail);
  // Its health is read off its webhook, its check-ins or the bot runner. A bot on a computer or our models has none of
  // them, so its health is unknown here and not drawn, unless its card pauses it.
  const known = place === null || place === ELSEWHERE || bot.run?.runsOn === "cloudflare" || health?.state === "paused" ? health : undefined;
  // Its runner gave no answer, so nothing here calls it online.
  const now = runner.status?.on === true && runner.status.run.unread === true && known?.bad !== true && known?.state !== "paused" ? null : botStatusNow(known, runner.status?.on === true ? runner.status.run.state : null);
  const where = bot.areas.length === 0 ? "Holds no area yet" : bot.areas.map((area) => area.title).join(", ");
  const unread = (mail?.unread ?? 0) > 0;
  // On a computer it is what runs there, as its panel says, never the app its card once named.
  const kind = place ?? (bot.run?.runsOn === "computer" ? harnessWords(bot.run) : botLabel(bot.card.bot) || "Bot");
  // One line under the name, the one that matters most now: what needs its person, then the helpers it has at work
  // (`botHelpers.ts`), then its newest line with the reader, then what it is and where. With one kind of
  // bot, where it runs takes the place of the last two.
  const under =
    needs !== null ? (
      <StatusWords tone="waiting" variant="treeMeta" numberOfLines={compact ? 2 : 1} testID={`areas-bot-needs-${bot.name}`}>
        {`Needs ${whom}: ${needs.reason}`}
      </StatusWords>
    ) : helpers !== null ? (
      <RowFact testID={`areas-bot-helpers-${bot.name}`}>{helpers}</RowFact>
    ) : place !== null ? (
      <RowFact testID={`areas-bot-place-${bot.name}`}>{place}</RowFact>
    ) : (
      <RowFact testID={last?.last ? `areas-bot-last-${bot.name}` : undefined}>{(last === null ? null : lastLineWords(last)) ?? `${kind} · ${where}`}</RowFact>
    );
  return (
    <ListRow
      face={<OwnerFace face={face} size={ROW_FACE} />}
      title={bot.shown}
      sub={under}
      fresh={unread}
      picked={selected}
      label={`${bot.name}, ${kind}${now === null ? "" : `, ${now.word}`}${needs === null ? "" : `, Needs ${whom}, ${needs.reason}`}${helpers === null ? "" : `, ${helpers}`}${mailLine === null ? "" : `, ${mailLine}`}`}
      onPress={onPress}
      testID={`areas-bot-${bot.name}`}
      side={
        // Its health, for everyone who sees the list, its person or not (Dev, 2026-11-27), then its mail waiting or
        // when it last wrote. Its caps are in the bot's Works in tab.
        <>
          {runPlace !== null ? (
            // One line: on a phone the short words ("Waiting", "On Studio Mac"), since the sentence wrapped and squeezed the name; its panel says it in full.
            <StatusWords tone={runPlace.tone} variant="treeMeta" numberOfLines={1} style={styles.end} testID={`areas-bot-run-place-${bot.name}`}>{compact && runPlace.short !== undefined ? runPlace.short : runPlace.words}</StatusWords>
          ) : now === null ? null : (
            <StatusWords tone={now.tone} variant="treeMeta" style={styles.end} accessibilityLabel={now.word} testID={`areas-bot-${now.word === "Working" ? "working" : "health"}-${bot.name}`}>
              {now.word}
            </StatusWords>
          )}
          {mailLine !== null ? (
            <RowFact testID={`areas-bot-mail-${bot.name}`}>{unread ? `${mail?.unread} unread` : mailLine}</RowFact>
          ) : last?.last ? (
            <RowFact testID={`areas-bot-time-${bot.name}`}>{listTime(last.last.at, new Date())}</RowFact>
          ) : null}
        </>
      }
    />
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    page: { gap: space.x2 },
    directory: { gap: space.x6 },
    end: { alignSelf: "flex-end" },
    muted: { color: colors.muted },
    group: { gap: 2, marginTop: space.x2 },
    phoneBar: { flexDirection: "row", paddingHorizontal: space.x4 },
    phoneScroll: { flex: 1 },
    phoneBody: { paddingHorizontal: space.x4, paddingVertical: space.x2, alignItems: "center" },
  });
