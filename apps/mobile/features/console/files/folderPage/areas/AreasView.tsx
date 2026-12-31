/**
 * The Areas folder's page body: List or Chart of the open area folder, the
 * seat menu a right-click or ⋯ opens, the seat pop-up, and "Add a sub-area".
 *
 * Everything it writes is a few frontmatter lines, through the folder page's
 * own `chooseMany`, so each write is drawn at once and taken back if refused:
 * the seat goes to the area's `about.md`, a holder's card to the Areas
 * folder's `people/<holder>.md`, and a new area is its folder's `about.md`.
 * See `seat.ts` for the shape and `docs/decisions/app-and-console/areas-as-seats.md`
 * for why.
 */

import { reachOf } from "@context/shared/src/botApps.cjs";
import type { OwnerSearch } from "../../owners";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Dialog, DialogActions } from "../../../../design/components/Dialog";
import { TextField } from "../../../../design/components/Input";
import { Text } from "../../../../design/components/Text";
import { useScheme, useThemedStyles, type Colors } from "../../../../design/theme";
import type { ListNote } from "../../listBlock/model";
import type { Face } from "../Glyphs";
import type { PropertyChanges } from "../useFolderPage";
import { AreaPanel, type AreaPanelProps } from "./AreaPanel";
import { AreasChart } from "./AreasChart";
import { AreasList } from "./AreasList";
import { SeatDialog } from "../organization/SeatDialog";
import { SeatMenu } from "./SeatMenu";
import { seatMenuModel, type SeatMenuId } from "./seatMenuParts";
import type { Listings } from "../../data/useDataWorkspace";
import { useDataMaking } from "../../data/useDataMaking";
import type { FolderPageHost } from "../useFolderPage";
import { areaReading, metricOptions, pickedEdit, workspaceMetricFor } from "./areaMetric";
import { MetricPicker } from "./MetricPicker";
import { useReadings, type ReadBody } from "./useReadings";
import { trackedMetrics, useWorkspaceMetrics } from "./useWorkspaceMetrics";
import { newBotMailName, newCardPath, sameOwnerClash } from "@context/shared/src/botFolders.cjs";
import {
  botCardsIn,
  botsFolder,
  isBotCardPath,
  avatarFor,
  cardChanges,
  cardOf,
  cardPath,
  cardSlug,
  cardsFolderOf,
  reachLine,
  type Card,
} from "../cards";
import { areaTitle } from "../noteLines";
import {
  AREA_KEY,
  areaTree,
  notesUnder,
  PEOPLE_ABOUT,
  seatChanges,
  type AreaNode,
  type Seat,
  type SeatEdit,
} from "./seat";
import { mailNotesOf } from "./areaMail";
import { BotsPage, type BotsPageProps } from "../bots/BotsPage";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { BotLookupsScope, botLookups, type BotLookups } from "../bots/botHealth";
import type { HookRow } from "../bots/PanelBotHook";
import { useAreaProjects } from "./useAreaProjects";
import { useAreaCards } from "../bots/useAreaCards";
import { useAreaRoutineState } from "../useAreaRoutineState";
import { useAreaRoutineTools } from "./useAreaRoutineTools";
import { projectsFolderNow } from "../../jobIcons/jobFoldersNow";
import { noteAvatar, themedCardKey } from "../../../faces/botPictures";
import { botIdentityFor, shownAgentName } from "../../../faces/botIdentity";
import { useQueryWhileSignedIn } from "../../../useQueryWhileSignedIn";

export type AreasPageView = "list" | "chart" | "bots";

export interface AreasViewProps {
  directory?: BotsPageProps["directory"];
  folder: string;
  /** The Areas folder, by job. */
  root: string;
  /** What the workspace is called, drawn as the top of the chart and the list in the Areas folder itself. */
  rootName: string;
  notes: readonly ListNote[];
  view: AreasPageView;
  compact: boolean;
  canEdit: boolean;
  faceOf: (owner: string | null) => Face;
  label: (owner: string) => string;
  isAgent: (owner: string) => boolean;
  /** The workspace's people, searched in the pop-up's owner picker. */
  people: OwnerSearch;
  /** The workspace's agents (`agents:`), offered as an owner or a person's agent. */
  agents: readonly string[];
  /** Adds a name to the workspace's agents (a new bot); absent for somebody who may not. */
  addAgent?: (name: string) => Promise<string | null>;
  /** The workspace's handle, `@supa`, named in a bot's prompt. */
  workspace?: string;
  chooseMany: (target: string, changes: PropertyChanges, creates: boolean) => Promise<string | null>;
  onSelect: (path: string) => void;
  /** Reads a note's text at the reader's clearance: each area's `metrics.csv`. Absent where nothing can be read. */
  readBody?: ReadBody;
  /**
   * Where the page has room for the side panel: hands the page what to draw
   * there (`PanelBeside`), or null to close it. Absent on a phone, where a
   * press opens the area as it always has.
   */
  onPanel?: (panel: ((width: number) => ReactNode) | null) => void;
  /**
   * The file browser's listings, which find the data folder's sources and
   * metrics, and the page's host, whose source reads them and whose create
   * makes a metric or a source. Without them every area reads its own
   * `metrics.csv`, as before there were workspace metrics.
   */
  listings?: Listings;
  host?: FolderPageHost;
  /** On a bot's own folder page (`bots/<bot>/`), that bot's slug: the page is that bot. */
  bot?: string;
  /** Whether every note of the folder has been read. */
  complete?: boolean;
}

const NO_METRICS: ReadonlySet<string> = new Set();

/** Two presses on one area this close together are a double click: they open it. */
export const DOUBLE_PRESS_MS = 400;

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export function AreasView(props: AreasViewProps) {
  const { folder, root, rootName, notes, view, compact, canEdit, faceOf: plainFace, label, isAgent, people, agents, addAgent, workspace: handle, chooseMany, onSelect, readBody, onPanel, listings, host, bot, complete = false } = props;
  const tree = useMemo(() => areaTree(folder, root, notes), [folder, root, notes]);
  // The bots folder's page draws bots, never an area's reading or projects: it reads none of them.
  const onBots = view === "bots";
  const readings = useReadings(tree, notes, onBots ? undefined : readBody);
  // The projects that serve each area: the Projects folder's own read, front matter only.
  const projectTools = useAreaProjects(onBots ? undefined : host, projectsFolderNow());
  // The workspace's metrics, worked out as they are read; an area naming one reads it, any other its metrics.csv. Only
  // the metrics these areas track are worked out, and so only their sheets read, until a picker or builder wants all.
  const [everyMetric, setEveryMetric] = useState(false);
  const tracked = useMemo(() => (everyMetric ? null : onBots ? NO_METRICS : trackedMetrics(tree)), [everyMetric, onBots, tree]);
  const { metrics: workspace, ws } = useWorkspaceMetrics(host?.source, listings, tracked, host?.workspaceId ?? null);
  const readingOf = useCallback(
    (seat: Seat) => areaReading(seat.metrics[0], workspace, readings.get(seat.folder)),
    [readings, workspace],
  );
  const [picking, setPicking] = useState<Seat | null>(null);
  // The picker lists every metric with its value: from its first opening on, every metric is worked out.
  useEffect(() => {
    if (picking !== null) setEveryMetric(true);
  }, [picking]);
  const options = useMemo(() => metricOptions(workspace), [workspace]);
  const making = useDataMaking({ host, listings, ws, compact, open: onSelect, stay: true });
  const pick = useCallback((seat: Seat) => setPicking(seat), []);
  const [menu, setMenu] = useState<{ seat: Seat; at: { x: number; y: number } | undefined } | null>(null);
  const [editing, setEditing] = useState<{ seat: Seat; start?: "metric" } | null>(null);
  const [adding, setAdding] = useState<Seat | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Who a new conversation in an area's mail is from: the reader's own @handle, as the owner search knows them.
  const directory = props.directory;
  const [handleFound, setMyHandle] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (directory) return;
    let live = true;
    people("", [])
      .then((found) => live && setMyHandle(found.people.find((person) => person.isMe && person.value.startsWith("@"))?.value))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [people, directory]);
  const myHandle = directory ? directory.me : handleFound;

  // The `people/` cards sit beside the areas, so an area's own page reads them from the Areas folder.
  const withCards = useAreaCards(directory ? undefined : host?.source, root, folder, notes);
  const cardFor = useCallback(
    (holder: string, kind: Card["kind"]) => cardOf(holder, kind, root, withCards),
    [root, withCards],
  );
  // A bot whose card names its logo is drawn as that logo, read through its card (the owner, 2026-11-25).
  const readPicture = host?.source.readPicture;
  const keptPicture = host?.source.keptPicture;
  // A logo made for one theme is drawn by its card's other one in the other (Dev, 2026-11-27).
  const scheme = useScheme();
  const faceOf = useCallback(
    (owner: string | null): Face => {
      const plain = plainFace(owner);
      // An agent with no logo here is its character, never the robot (Seyi, 2026-12-05).
      const face: Face = owner !== null && plain.kind === "agent" && plain.picture === undefined ? { kind: "agent", name: botIdentityFor(owner)?.name ?? shownAgentName(owner) } : plain;
      if (owner === null || readPicture === undefined) return face;
      // A bot is known by its card too: `Tex Quality · Tex reply quality` is on the agents list as Tex Quality (Dev, 2026-11-26).
      const written = cardFor(owner, "agent");
      if (face.kind !== "agent" && (written.creates || written.kind !== "agent")) return face;
      const avatar = avatarFor(written, scheme);
      // A bot with no logo is its character, never the robot (Seyi, 2026-12-05): it still has a name.
      const shown = botIdentityFor(owner)?.name ?? shownAgentName(owner);
      if (avatar === "") return { kind: "bot", name: shown, src: null };
      const card = cardPath(root, owner, withCards);
      const workspace = host?.workspaceId ?? "";
      // Agent Mail draws this bot from here without reading its card again (`botPictures.ts`), in either theme.
      noteAvatar(themedCardKey(`${workspace}|${card}`, "light"), avatarFor(written, "light"));
      noteAvatar(themedCardKey(`${workspace}|${card}`, "dark"), avatarFor(written, "dark"));
      return {
        kind: "agent",
        name: shown,
        picture: { key: `${workspace}|${avatar}`, read: () => readPicture(card, avatar), ...(keptPicture === undefined ? {} : { kept: () => keptPicture(avatar) }) },
      };
    },
    [plainFace, readPicture, keptPicture, cardFor, root, withCards, host?.workspaceId, scheme],
  );
  // A mail note is named for its sender (`pipeline`): a bot's is drawn with its face.
  const senderFace = useCallback(
    (sender: string): Face | null => {
      const agent = agents.find((name) => cardSlug(name) === sender || name.toLowerCase() === sender.toLowerCase());
      return agent === undefined ? null : faceOf(agent);
    },
    [agents, faceOf],
  );
  // Every area a holder names itself the owner of, from the Areas folder down: a bot's setup prompt covers them all.
  const ownedAreas = useCallback(
    (holder: string) => {
      const out: { folder: string; title: string; modes: readonly string[]; actsFor?: string }[] = [];
      const same = (word: string | null) => word !== null && word.trim().toLowerCase() === holder.trim().toLowerCase();
      const walk = (node: AreaNode) => {
        const { seat } = node;
        if (same(seat.ownOwner)) out.push({ folder: seat.folder, title: areaTitle(seat.name), modes: seat.modes });
        // The area's delegate acts for its person owner there (the owner, 2026-11-25: one delegate per area).
        else if (same(seat.delegate) && seat.owner !== null && !isAgent(seat.owner)) out.push({ folder: seat.folder, title: areaTitle(seat.name), modes: seat.modes, actsFor: seat.owner });
        for (const child of node.areas) walk(child);
      };
      walk(areaTree(root, root, notes));
      return out;
    },
    [root, notes, isAgent],
  );
  const reach = useCallback(
    (owner: string) => reachLine(cardFor(owner, isAgent(owner) ? "agent" : "person")),
    [cardFor, isAgent],
  );
  const openMenu = useCallback((seat: Seat, at: { x: number; y: number } | null) => setMenu({ seat, at: at ?? undefined }), []);

  const save = useCallback(
    async (seat: Seat, edit: SeatEdit, cards: readonly Card[]): Promise<string | null> => {
      const wrote = await chooseMany(seat.about.target, seatChanges(edit), seat.about.creates);
      if (wrote !== null) return wrote;
      // A card is written only when it says something new: opening a seat never creates one.
      const same = (a: Card, b: Card) => JSON.stringify(cardChanges(a)) === JSON.stringify(cardChanges(b));
      const changed = cards.filter((card) => card.holder.trim() !== "" && !same(card, cardOf(card.holder, card.kind, root, withCards)));
      if (changed.length === 0) return null;
      const marked = new Set<string>();
      for (const card of changed) {
        const was = cardOf(card.holder, card.kind, root, withCards);
        // A cards' folder in the Areas folder (`people/`, or the old `bots/`) says it is not an area before its first
        // card is written there; the bots folder beside the Areas folder needs nothing.
        const cardsFolder = cardsFolderOf(root, was.path);
        const folderAbout = cardsFolder === null ? null : `${cardsFolder}/about.md`;
        if (folderAbout !== null && !marked.has(folderAbout) && !withCards.some((note) => note.path === folderAbout)) {
          const made = await chooseMany(folderAbout, PEOPLE_ABOUT, true);
          if (made !== null) return made;
        }
        if (folderAbout !== null) marked.add(folderAbout);
        const problemSaving = await chooseMany(was.path, cardChanges(card), was.creates);
        if (problemSaving !== null) return problemSaving;
      }
      return null;
    },
    [chooseMany, root, withCards],
  );

  // A bot added from the bots folder's page: its name joins the workspace's agents, and its card is written in its own
  // folder (`bots/<bot>/about.md`). It holds no area until an area's Owner menu gives it one.
  const addBot = useCallback(
    async (name: string, whose: string, app: string, extra: PropertyChanges = []): Promise<string | null> => {
      if (addAgent === undefined) return "Bots can’t be added here.";
      const same = (agent: string) => agent.trim().toLowerCase() === name.trim().toLowerCase();
      if (!agents.some(same)) {
        const why = await addAgent(name);
        if (why !== null) return why;
      }
      // A name is unique only in one person's folder (bots grouped by owner, Dev2 2026-11-28): a second Muse of theirs
      // is refused, another person's Muse is fine and goes in `bots/<whose>/muse/`, signing `muse-<whose>`.
      const cards = botCardsIn(root, withCards);
      const clash = sameOwnerClash(cards, name, whose);
      if (clash !== null) return clash;
      const path = newCardPath(botsFolder(root), name, whose);
      if (withCards.some((note) => note.path === path)) return `${name} is already a bot here.`;
      const was = cardOf(name, "agent", root, withCards, path);
      const card: Card = { ...was, holder: name, kind: "agent", bot: app, belongsTo: whose, reach: reachOf(null, app) };
      return chooseMany(path, [...cardChanges(card), ["mail_name", newBotMailName(cards, name, whose)] as const, ...extra], true);
    },
    [addAgent, agents, chooseMany, root, withCards],
  );

  const addArea = useCallback(
    async (parent: Seat, name: string): Promise<string | null> => {
      const slug = cardSlug(name);
      if (name.trim() === "") return "Give the area a name.";
      if (notes.some((note) => note.path.startsWith(`${parent.folder}/${slug}/`))) return `${parent.folder}/${slug} already exists.`;
      return chooseMany(`${parent.folder}/${slug}/about.md`, [[AREA_KEY, "true"]], true);
    },
    [chooseMany, notes],
  );

  const onMenu = (id: SeatMenuId) => {
    const seat = menu?.seat;
    setMenu(null);
    if (seat === undefined) return;
    if (id === "open") onSelect(seat.folder);
    else if (id === "up") onSelect(parentOf(folder));
    else if (id === "edit" || id === "owner" || id === "reach") setEditing({ seat });
    else if (id === "metric") setPicking(seat);
    else if (id === "add") setAdding(seat);
    else if (id === "about") onSelect(seat.about.target);
  };

  const dismissMenu = useCallback(() => setMenu(null), []);

  // One press shows the area in the side panel; a second on the same area opens it (the owner, 2026-11-24).
  const [peek, setPeek] = useState<string | null>(null);
  const lastPress = useRef<{ folder: string; at: number } | null>(null);
  const onArea = useCallback(
    (area: string) => {
      const now = Date.now();
      const last = lastPress.current;
      lastPress.current = { folder: area, at: now };
      // The top row is this page already: pressing it only ever shows it in the panel.
      const again = last !== null && last.folder === area && now - last.at < DOUBLE_PRESS_MS && area !== tree.seat.folder;
      if (onPanel === undefined || again) {
        lastPress.current = null;
        setPeek(null);
        onSelect(area);
        return;
      }
      setPeek(area);
    },
    [onPanel, onSelect, tree],
  );
  const closePeek = useCallback(() => setPeek(null), []);
  // A folder change (opening an area) closes the panel.
  useEffect(() => setPeek(null), [folder]);
  const rootTitle = folder === root ? rootName : areaTitle(tree.seat.name);
  const peekNode = peek === null ? undefined : findNode(tree, peek);
  // The routines' runs, asked while an area is in the panel and again when a routine is added or moved.
  const routinePaths = useMemo(() => notes.filter((note) => note.path.includes("/routines/")).map((note) => note.path).join("\n"), [notes]);
  // Asked on the bots page too, where every bot's health reads its routines' answers (`botHealth.tsx`).
  const { state: routineState, run: runRoutine } = useAreaRoutineState(peekNode !== undefined || (onBots && (!directory || directory.inspecting)), routinePaths);
  // The workspace's saved webhooks, which every member reads: whether each bot is reached, and how its last call went.
  const [hooks, setHooks] = useState<readonly HookRow[] | undefined>(undefined);
  const lookups = useMemo(() => (hooks === undefined ? undefined : botLookups(hooks, routineState, Date.now())), [hooks, routineState]);
  // A bot's own page, `bots/<bot>/`, where its setup and health are (Dev, 2026-11-27).
  const openBot = useCallback(
    (holder: string) => {
      const at = cardPath(root, holder, withCards);
      onSelect(isBotCardPath(root, at) ? at.slice(0, -"/about.md".length) : `${botsFolder(root)}/${cardSlug(holder)}`);
    },
    [root, withCards, onSelect],
  );
  const routinesFor = useAreaRoutineTools({ root, notes, cardNotes: withCards, cardFor, canEdit, host, chooseMany, open: onSelect, state: routineState, run: runRoutine });
  // The panel's contents follow this view's every render through a slot of
  // their own, so the page only hears when the panel opens or closes.
  const slot = useRef(panelSlot()).current;
  const panelProps: PanelProps =
    peekNode === undefined
      ? null
      : {
          node: peekNode,
          ...(peekNode === tree ? { top: rootTitle } : {}),
          canEdit,
          faceOf,
          readingOf,
          ...(canEdit ? { onPick: pick } : {}),
          onSave: save,
          ...(projectTools === null || peekNode === tree
            ? {}
            : {
                projects: {
                  projects: projectTools.of(peekNode.seat.folder),
                  choices: projectTools.choices(peekNode.seat.folder),
                  faceOf,
                  open: onSelect,
                  ...(canEdit && projectTools.attach !== undefined ? { attach: projectTools.attach } : {}),
                },
              }),
          ...(peekNode === tree ? {} : { routines: routinesFor(peekNode) }),
          mail: {
            notesIn: (area: string) => mailNotesOf(area, notes),
            ...(readBody === undefined ? {} : { read: readBody }),
            ...(canEdit && host?.tasks !== undefined ? { create: (path: string, text: string) => host.tasks!.io.create(path, text) } : {}),
            ...(myHandle === undefined ? {} : { me: myHandle }),
            open: onSelect,
            faceOf: senderFace,
          },
          ...(lookups === undefined ? {} : { lookups }),
          tools: { people, agents, isAgent, cardFor, label, openBot, cardPath: (holder: string) => cardPath(root, holder, withCards), ownedAreas, ...(canEdit && host?.source.storePicture !== undefined ? { storePicture: host.source.storePicture } : {}), ...(addAgent === undefined ? {} : { addAgent }), ...(handle === undefined ? {} : { workspace: handle }), ...(host === undefined ? {} : { workspaceId: host.workspaceId }) },
          onPeek: setPeek,
          onOpen: (area) => {
            setPeek(null);
            onSelect(area);
          },
          onClose: closePeek,
        };
  useEffect(() => slot.set(panelProps));
  // The bots folder's page keeps the side panel for a bot (`BotsPage.tsx`); an area's panel stays out of its way.
  const botsView = view === "bots";
  const peekOpen = peekNode !== undefined && !botsView;
  useEffect(() => {
    if (botsView) return;
    onPanel?.(peekOpen ? (width: number) => <PanelSlot slot={slot} width={width} /> : null);
  }, [onPanel, peekOpen, slot, botsView]);
  useEffect(() => () => onPanel?.(null), [onPanel]);
  const countNotes = useCallback((path: string) => notesUnder(path, notes), [notes]);
  const shared = { tree, rootTitle, notesUnder: countNotes, compact, faceOf, label, reach, onMenu: openMenu, readingOf, ...(projectTools === null ? {} : { projectsOf: projectTools.of }), ...(host === undefined ? {} : { remember: { workspaceId: host.workspaceId, folder } }) };
  const pickingTitle = picking === null ? "" : picking.folder === folder ? rootTitle : areaTitle(picking.name);
  return (
    <View testID="areas-view">
      {host === undefined || (directory && !directory.inspecting) ? null : <HookRows workspaceId={host.workspaceId} onRows={setHooks} />}
      {problem !== null ? (
        <Text variant="treeMeta" role="alert" testID="areas-problem">
          {problem}
        </Text>
      ) : null}
      {botsView ? (
        <BotsPage
          {...(directory ? { directory } : {})}
          root={root}
          {...(bot === undefined ? {} : { only: bot })}
          notes={withCards}
          {...(host?.source === undefined ? {} : { source: host.source })}
          compact={compact}
          canEdit={canEdit}
          {...(myHandle === undefined ? {} : { me: myHandle })}
          // A mail note is named for its sender (`grok-bot`, `seyi`): a bot's is drawn with its face, a person's with their name.
          faceOf={(who) => (who === null ? faceOf(null) : (senderFace(who) ?? (isAgent(who) || who.startsWith("@") || !cardFor(who, "agent").creates ? faceOf(who) : { kind: "person", name: who })))}
          label={label}
          {...(readBody === undefined ? {} : { read: readBody })}
          {...(canEdit && host?.tasks !== undefined ? { create: (path: string, text: string) => host.tasks!.io.create(path, text) } : {})}
          chooseMany={chooseMany}
          open={onSelect}
          {...(onPanel === undefined ? {} : { onPanel })}
          {...(canEdit && addAgent !== undefined ? { people, addBot } : {})}
          {...(host === undefined ? {} : { workspaceId: host.workspaceId })}
          {...(handle === undefined ? {} : { workspace: handle })}
          {...(hooks === undefined ? {} : { hooks })}
          routineState={routineState}
          complete={complete}
          {...(host?.botsOnTex === undefined ? {} : { onTex: host.botsOnTex })}
          {...(host?.seat === undefined ? {} : { seat: host.seat })}
          {...(host?.botRun === undefined ? {} : { run: host.botRun })}
          {...(canEdit && host?.source.storePicture !== undefined ? { storePicture: host.source.storePicture } : {})}
          {...(host?.source.readPicture === undefined ? {} : { readPicture: host.source.readPicture })}
        />
      ) : view === "chart" ? (
        <AreasChart
          {...shared}
          onOpen={onSelect}
          onArea={onArea}
          onAdd={canEdit ? (parent) => setAdding(parent) : null}
          onAssign={canEdit ? (seat) => setEditing({ seat }) : null}
        />
      ) : (
        <AreasList {...shared} onOpen={onSelect} onArea={onArea} selected={peek} rootPeeks={onPanel !== undefined} />
      )}
      {menu !== null ? (
        <SeatMenu
          model={seatMenuModel({
            seat: menu.seat,
            title: menu.seat.folder === folder ? rootTitle : areaTitle(menu.seat.name),
            isRoot: menu.seat.folder === folder,
            hasAreas: (findNode(tree, menu.seat.folder)?.areas.length ?? 0) > 0,
            upTo: folder === root ? null : parentOf(folder) === root ? "areas" : areaTitle(baseName(parentOf(folder))),
            canEdit,
            face: faceOf(menu.seat.owner),
            label,
            card: cardFor,
            isAgent,
          })}
          {...(menu.at === undefined ? {} : { anchor: menu.at })}
          onSelect={onMenu}
          onDismiss={dismissMenu}
        />
      ) : null}
      {editing !== null ? (
        <SeatDialog
          seat={editing.seat}
          {...(editing.start === undefined ? {} : { start: editing.start })}
          cardFor={cardFor}
          isAgent={isAgent}
          people={people}
          agents={agents}
          label={label}
          canEdit={canEdit}
          onSave={(edit, cards) => save(editing.seat, edit, cards)}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {picking !== null ? (
        <MetricPicker
          area={pickingTitle}
          face={faceOf(picking.owner)}
          owner={picking.owner === null ? null : label(picking.owner)}
          aboutPath={picking.about.target}
          options={options}
          known={workspace.known}
          current={picking.metrics[0] === undefined ? null : (workspaceMetricFor(picking.metrics[0].name, workspace.metrics)?.path ?? null)}
          target={picking.metrics[0]?.target ?? null}
          sheet={compact}
          {...(making.newMetric === undefined
            ? {}
            : {
                onNewMetric: () => {
                  setPicking(null);
                  making.newMetric?.();
                },
              })}
          {...(making.connect === undefined
            ? {}
            : {
                onConnect: () => {
                  setPicking(null);
                  making.connect?.();
                },
              })}
          onSave={async (option, mode, value) => {
            const seat = picking;
            const why = await save(seat, pickedEdit(seat, option.name, mode, value), []);
            if (why === null) host?.tasks?.say(`${pickingTitle} now tracks ${option.name}.`);
            return why;
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
      {making.dialogs}
      {adding !== null ? (
        <AddArea
          parent={adding}
          onAdd={async (name) => {
            const result = await addArea(adding, name);
            if (result === null) setProblem(null);
            return result;
          }}
          onClose={() => setAdding(null)}
        />
      ) : null}
    </View>
  );
}

type PanelProps = (Omit<AreaPanelProps, "width"> & { lookups?: BotLookups }) | null;

/** The side panel's latest contents, which the panel reads as they change. */
function panelSlot() {
  let current: PanelProps = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next: PanelProps) => {
      current = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Reads the workspace's saved webhooks and hands them up; drawn only where the page names its workspace. */
function HookRows({ workspaceId, onRows }: { workspaceId: string; onRows: (rows: readonly HookRow[] | undefined) => void }) {
  const rows = useQueryWhileSignedIn(api.functions.botHooks.botHookList, { workspaceId: workspaceId as Id<"workspaces"> });
  // Handed up only when what they say changes: a new array with the same rows would draw the page again for nothing.
  const said = rows === undefined ? "" : JSON.stringify(rows);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => onRows(rows), [said, onRows]);
  return null;
}

function PanelSlot({ slot, width }: { slot: ReturnType<typeof panelSlot>; width: number }) {
  const props = useSyncExternalStore(slot.subscribe, slot.get, slot.get);
  if (props === null) return null;
  const { lookups, ...panel } = props;
  return (
    <BotLookupsScope lookups={lookups}>
      <AreaPanel {...panel} width={width} />
    </BotLookupsScope>
  );
}

function findNode(node: AreaNode, folder: string): AreaNode | undefined {
  if (node.seat.folder === folder) return node;
  for (const child of node.areas) {
    const found = findNode(child, folder);
    if (found !== undefined) return found;
  }
  return undefined;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** "Add a sub-area": one name, written as the new folder's `about.md`. */
export function AddArea({ parent, onAdd, onClose }: { parent: Seat; onAdd: (name: string) => Promise<string | null>; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    const result = await onAdd(name);
    setBusy(false);
    if (result === null) onClose();
    else setProblem(result);
  };
  return (
    <Dialog title={`Add an area under ${parent.name}`} onClose={onClose} width={380} testID="area-add-dialog">
      <TextField
        label="Name, e.g. Marketing"
        labelHidden
        size="md"
        value={name}
        onChangeText={setName}
        placeholder="Name, e.g. Marketing"
        autoFocus
        onSubmitEditing={() => void submit()}
        testID="area-add-name"
      />
      {problem !== null ? <Text variant="treeMeta" style={styles.problem}>{problem}</Text> : null}
      <Text variant="treeMeta" style={styles.muted}>
        Makes {parent.folder}/{cardSlug(name || "name")}/ with an about.md that holds its seat.
      </Text>
      <DialogActions>
        <Button label="Cancel" variant="dialog" onPress={onClose} />
        <Button label="Add" variant="dialogPrimary" onPress={() => void submit()} disabled={busy || name.trim() === ""} testID="area-add-save" />
      </DialogActions>
    </Dialog>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    problem: { color: colors.critText },
    muted: { color: colors.muted },
  });
