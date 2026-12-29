/**
 * A folder page's head and body, around the file listing `FolderView` draws.
 *
 * A projects folder's page, and every page beneath it (`isProjectsFolder`),
 * can be seen two ways — **List**, the listing with a status dot, a grey
 * "2/3" and owners' faces on each task (`rowExtras.tsx`), and **Board**, the
 * tasks as columns — switched by two words on the title's row and remembered
 * per viewer, per folder (`viewMemory.ts`). It opens in List. With the Projects redesign on
 * (`projectsLook.ts`), a projects folder's List is the ranked, grouped one (`projects/RankedList.tsx`)
 * and a third view, Lanes, is offered beside them; in a workspace with an org chart the Projects folder's views are
 * Leads, Areas and Board (`projects/FocusPage.tsx`). Any other folder
 * is its listing with no switch and no `Set status`.
 *
 * Anything with a status is a task. A note's status goes in its own
 * frontmatter, a folder's in its front note, and a folder with none gets an
 * `about.md` holding just that. The page itself is one too — a project folder
 * is titled by its front note and says its status, owner and first paragraph
 * under the title (`Head.tsx`). A row opens what it names; somebody who may
 * write changes a task's status from its dot and its owner from its face
 * (`rowExtras.tsx`), and adds, moves and changes tasks on the Board — "+ Add",
 * a right-click, a selection, a drag — each write undoable from its toast (`tasks/useFolderTasks.tsx`), and on a desktop page
 * a card opens beside the Board in the side panel (`panel/`).
 *
 * Bots uses a one-level SDK directory behind its rollout flag. The file listing supplies folders with no front note.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { Loading } from "../../../design/components/Loading";
import { Reveal } from "../../../design/components/Reveal";
import { Text } from "../../../design/components/Text";
import { TextLink } from "../../../design/components/TextLink";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import type { FileEntry } from "../types";
import { ABOUT_NOTE } from "../paths";
import type { ListNote } from "../listBlock/model";
import { FolderBoard } from "./Board";
import { NARROW_BELOW, RANKED_PANEL_WIDTH, RANKED_WIDTH, RankedList } from "./projects/RankedList";
import { reposOf } from "./projects/prState";
import { columnDropFor } from "./projects/dropPlans";
import { laneBands } from "./projects/laneBands";
import { OwnerFace } from "./Glyphs";
import { useProjectsPage } from "./projects/useProjectsPage";
import { useDerivedProjectItemsState } from "./projects/useDerivedProjectItems";
import { ControllerPanel } from "./projects/ControllerPanel";
import { isProjectId, projectListItems, withAlternateFronts } from "./projects/projectIds";
import { useOutsideProjectsState } from "./projects/useOutsideProjects";
import { useDetailsHold } from "./projects/detailsHold";
import { useFlagOrDefaultWhereConnected } from "../../../flags/useFlag";
import { INSTANT_PAGES_FLAG } from "../prefetchWorkspaceViews";
import { useLeadChart } from "./projects/useLeadChart";
import { useProjectFocus } from "./projects/useProjectFocus";
import { FocusHead } from "./projects/FocusHead";
import { FocusPage } from "./projects/FocusPage";
import { useSheetIndex } from "./projects/sheetPrs";
import { ranksKey, ranksOf } from "./rankOrder";
import { projectsLook, useProjectsRedesign } from "./projectsLook";
import { boardWidth } from "./pageMeasures";

import { makeItTaskStatus, tasksWithSubtasks } from "./taskBasics";
import { rowExtras, RowExtrasProvider, type RowEdit } from "./rowExtras";
import { faceFor } from "./taskFace";
import { useTaskOwners } from "./useTaskOwners";
import { estimateOf } from "./taskProps";
import { PhoneWorkPage, usePhoneShell } from "../../phoneShell/PhoneShellContext";
import { AREA_VIEWS, CachedCopyNotice, FOCUS_VIEWS, FolderHead, PROJECT_VIEWS, PropertyLine, ViewSwitch } from "./Head";
import { AreasView } from "./areas/AreasView";
import { areaTree } from "./areas/seat";
import { archiveFolderNow, areasFolderNow, dataFolderNow, inAreasNow, projectsFolderNow } from "../jobIcons/jobFoldersNow";
import { projectAreaTag } from "./areas/areaProjects";
import { useAreaChoices } from "./areas/useAreaChoices";
import { TEX_AND_BOTS } from "./areas/TexFirst";
import { useBotDirectory } from "./areas/useBotDirectory";
import { botsShelfOf, useBotsFolderNotes } from "./areas/useBotsFolder";
import type { LedeEditing } from "./LedeEditor";
import { AboutBlock } from "./AboutBlock";
import { AboutSheet } from "./AboutSheet";
import { AboutPanel } from "./panel/AboutPanel";
import { ownerChoiceFor, textOf, type ItemActions, type OwnerChoice } from "./items";
import { localOwnerSearch, ownersInUse } from "../owners";
import { useOwnerLabels } from "./useOwnerLabels";
import { useAgents } from "./useAgents";
import { agentShown } from "./agents";
import {
  entriesIn,
  folderItems,
  frontNoteOf,
  groupFolderItems,
  isProjectsFolder,
  NOTE_STATUS,
  propertyChoices,
  rowsAreProjects,
  summarizeFolder,
  type FolderGroup,
  type FolderItem,
  type FolderPageView,
} from "./model";
import { SETTLE_AFTER, useFolderNotes, type FolderPageHost } from "./useFolderPage";
import { useSavedPage } from "./savedPage";
import {
  folderStatuses,
  GROUPS,
  governingFolder,
  groupOfStatus,
  statusBands,
  statusMenu,
  undeclaredStatuses,
  type StatusGroup,
} from "./statuses";
import { StatusesDialog } from "./StatusesDialog";
import { useStatusEdits } from "./useStatusEdits";
import { rememberView, rememberedView } from "./viewMemory";
import { PublishWebsite, isWebsiteFolder } from "../../website/PublishWebsite";
import { PanelBeside } from "./panel/PanelBeside";
import { AREA_PANEL_WIDTH, peekLayout } from "./panel/panelModel";
import { pageColumnWidth } from "../../../app/frame";
import { useOfferPageSide } from "../../aside/pageSide";

import { TaskPanel } from "./panel/TaskPanel";
import { useTaskPanel } from "./panel/useTaskPanel";
import type { RowNesting } from "../NestedRows";
import { usePendingNotes } from "./tasks/usePendingNotes";
import { backlogFolderOf } from "./tasks/backlogFolder";
import { countLabel } from "../../home/homeModel";
import { parkedOnBoard } from "./boardLayout";
import { useFolderTasks } from "./tasks/useFolderTasks";
import { planNewTask } from "./tasks/taskWrites";
import { BOARD_LOOPS, NEW_PROJECT_NAME, inBoardLoop, waitingOnMeCard, type BoardLoop } from "./projects/boardHead";
import { SwipeChoice } from "../../../design/components/sketch/SwipeChoice";
import { pageTitleText } from "../../../design/components/PageTitle";
import { SideScroll } from "../../../design/components/SideScroll";
import { Button } from "../../../design/components/Button";
import { BusyPart } from "../../../observability/timing/busy";

export type { FolderPageHost } from "./useFolderPage";

/** What the area's trend is drawn across in the right panel: its default 340 less its padding. */
const AREA_SIDE_WIDTH = 300;

const NO_WORDS: readonly string[] = [];
const NO_NOTES: readonly ListNote[] = [];
/** A redesign lane's width at rest, as the approved mock draws it. */
const LANE_WANT = 300;

export function FolderPage({
  folder,
  rows,
  listingLoading = false,
  aboutPath = null,
  host: given,
  rowsSaved = false,
  fallbackTitle,
  workspaceName = "Areas",
  workspaceHandle,
  icon = null,
  compact,
  pageWidth = 0,
  onSelect,
  rule,
  titleActions,
  files,
  listings,
  onRanks,
  bare = false,
}: {
  folder: string;
  /** The listing as `FolderView` draws it: placeholder dropped, in the tree's order. */
  rows: readonly FileEntry[];
  /** True while the folder's listing has not landed yet (`listing === undefined` in `FolderView`). */
  listingLoading?: boolean;
  /** The folder's about note as the listing names it (`aboutNoteOf`), which `rows` leaves out. */
  aboutPath?: string | null;
  host: FolderPageHost | undefined;
  /** `rows` are this browser's saved copy of the listing, drawn until the listing lands (`savedPage.ts`). */
  rowsSaved?: boolean;
  /** The folder's own name, for a folder no note names. */
  fallbackTitle: string;
  /** What the workspace is called ("Supa"): the top of the Areas folder's List and Chart. */
  workspaceName?: string;
  /** The workspace's handle, `@supa`, which a bot's prompt names. */
  workspaceHandle?: string;
  /** The folder's own emoji, drawn before its title. */
  icon?: string | null;
  compact: boolean;
  /**
   * The page's own width. A board is the one view that breaks the note's
   * measure (spec A2): it takes the page less a margin each side, centred on
   * the column, so four columns are on screen rather than two and a half.
   */
  pageWidth?: number;
  onSelect: (path: string) => void;
  /** The visibility sentence. Left out on a project's page, whose property line takes its place. */
  rule: ReactNode;
  /** On a phone, the folder's own buttons, on the title's row as Home's are (board 07). */
  titleActions?: ReactNode;
  /** The Notes view: the listing itself. */
  files: ReactNode;
  /** The file browser's listings: the Areas page finds the data folder's metrics by them. */
  listings?: RowNesting;
  /** With the Projects redesign on, the ranks the List sorts its rows by (`rankOrder.ts`); null when it draws the tree's order. */
  onRanks?: (ranks: ReadonlyMap<string, number> | null) => void;
  /** A bot's folder drawn as its panel alone, with no head: the office's side panel (`orgPage/OrgBotPanel.tsx`). */
  bare?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const botsShelf = given === undefined || given.personal === true || isProjectsFolder(folder) ? null : botsShelfOf(areasFolderNow(), folder);
  const directory = useBotDirectory(given?.botsByOwner && !bare && botsShelf ? given : undefined, areasFolderNow(), folder, rows, listingLoading || given?.botsByOwner === "pending", aboutPath, onSelect);
  const read = useFolderNotes(given, folder, directory?.notes);
  const redesign = useProjectsRedesign();
  // What the List itself just wrote, drawn before the device's copy and the listing catch up.
  const outside = useOutsideProjectsState(given?.source, redesign && folder !== "" && folder === projectsFolderNow());
  const listingNotes = useMemo(() => read.directoryOnly && read.notes
    ? withAlternateFronts(folder, read.notes, outside.notes) : read.notes, [read.directoryOnly, read.notes, outside.notes, folder]);
  const listingRows = useMemo(() => read.directoryOnly && listingNotes
    ? entriesIn(folder, listingNotes) : rows, [read.directoryOnly, listingNotes, folder, rows]);
  const pending = usePendingNotes(folder, listingNotes, listingRows);
  const notes = pending.notes;
  // The bots folder beside the Areas folder, and each bot's folder in it, is drawn as the bots (`areas/useBotsFolder.ts`).
  const bots = useBotsFolderNotes(given?.source, areasFolderNow(), botsShelf !== null && !directory, notes, read.round);
  // A page drawn from this browser's saved copy has nothing on it that writes until the current one lands.
  const { host, loaded, holding, cachedCopy } = useSavedPage(given, read, bots, rowsSaved);
  const botsNotes = directory ? loaded.notes : bots.notes;
  // How long the Areas folder waits, empty, for its notes before it draws the plain listing instead.
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(folder), SETTLE_AFTER);
    return () => clearTimeout(timer);
  }, [folder]);
  const [picked, setPicked] = useState<FolderPageView | null>(() =>
    host === undefined ? null : rememberedView(host.workspaceId, folder),
  );
  const [pickedFor, setPickedFor] = useState(folder);
  // The page is reconciled across folders without a key; a choice is per folder.
  if (pickedFor !== folder) {
    setPickedFor(folder);
    setPicked(host === undefined ? null : rememberedView(host.workspaceId, folder));
  }
  // The Projects List's grouping and filter, remembered per folder (`projects/useProjectsPage.ts`).
  const projectLook = useProjectsPage(host?.workspaceId ?? null, folder);
  // The Projects Board's and Lanes' loop, per folder: "Everything" until the viewer picks another (`projects/boardHead.ts`).
  const [loopHeld, setLoopHeld] = useState<{ folder: string; loop: BoardLoop } | null>(null);
  const boardLoop: BoardLoop = loopHeld !== null && loopHeld.folder === folder ? loopHeld.loop : "everything";
  const pickLoop = (loop: BoardLoop) => setLoopHeld({ folder, loop });
  const viewerNames = host?.me ?? NO_WORDS;

  const now = Date.now();
  // The folder's own front note says what the title and description are, and is read ahead of the rest.
  const described = directory ? null : notes ?? loaded.front;
  const projectsRoot = projectsFolderNow();
  const projectsParent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
  /** The rows here are projects: the Projects folder, or a folder of projects in it with no status of its own. */
  const projectRows = folder === projectsRoot || (projectsParent === projectsRoot && textOf(frontNoteOf(folder, notes ?? NO_NOTES)?.properties ?? {}, "status") === "");
  // Read by the cards, rows, sort and faces this page draws: only the Projects folder's own rows are drawn the new way.
  const drawsRedesign = redesign && projectRows;
  projectsLook.redesign = drawsRedesign;
  /** This page is a project: directly in the Projects folder, or in a folder of projects there. */
  const projectPage =
    projectsRoot !== "" &&
    (projectsParent === projectsRoot || (projectsParent.startsWith(`${projectsRoot}/`) && !projectsParent.slice(projectsRoot.length + 1).includes("/")));
  const summary = useMemo(
    () => (described === null || folder === "" ? null : summarizeFolder(folder, described)),
    [described, folder],
  );
  // The id is what makes a project: the Projects List's rows are the folder's id'd projects and those kept anywhere else.
  const projectsList = redesign && projectsRoot !== "" && folder === projectsRoot;
  const outsideProjects = outside.notes;
  // The pull requests sheet, so a row's "N PRs" counts what its panel lists (`projects/sheetPrs.ts`).
  const prSheet = useSheetIndex(host?.source.readBody, dataFolderNow(), projectsList);
  const leads = useLeadChart(host?.leadChart, host?.workspaceId ?? null, projectsList);
  // Leads, Areas and Board, in place of List, Board and Lanes, where the workspace has an org chart; while it is still asked for, too.
  /** The Projects half of the phone's Work tab: its bar over the page says Projects, and its New key makes one. */
  const workTab = usePhoneShell()?.work.at === "projects" && folder === projectsRoot;
  const focusHere = projectsList && (!leads.known || (leads.chart !== null && leads.chart.positions.length > 0));
  // While the folder listing is still on its way, draw from the notes already loaded (e.g. from preload or mirror)
  // rather than throwing them away and rendering an empty Projects List.
  const effectiveRows = useMemo(
    () => (listingLoading && pending.rows.length === 0 && notes !== null && notes.length > 0 ? entriesIn(folder, notes) : pending.rows),
    [listingLoading, pending.rows, notes, folder],
  );
  const listed = useMemo(() => folderItems(folder, effectiveRows, notes ?? []), [folder, effectiveRows, notes]);
  const skipped = listed.skipped;
  const rawItems = useMemo(
    () =>
      projectsList
        ? projectListItems(folder, listed.items, backlogFolderOf(listed.items, folder)?.path ?? null, outsideProjects, archiveFolderNow())
        : listed.items,
    [projectsList, folder, listed.items, outsideProjects],
  );
  const derived = useDerivedProjectItemsState(rawItems, isProjectsFolder(folder) ? host?.source : undefined);
  const items = derived.items;
  // Instant pages A4 (SUPA-272): hold until each row's lifecycle and the outside projects are in, so rows land once.
  const instantPages = useFlagOrDefaultWhereConnected(INSTANT_PAGES_FLAG);
  // Before its notes are in, a Projects List has no rows to wait for: that is not every row being known.
  const holdingDetails = useDetailsHold(folder, instantPages, (!projectsList || notes !== null) && derived.known && outside.known);
  // The List draws the listing in the tree's order: with the redesign on, it is told the priorities to put first.
  const ranks = useMemo(() => (drawsRedesign ? ranksOf(items) : null), [drawsRedesign, items]);
  const ranksSaid = ranks === null ? null : ranksKey(ranks);
  useEffect(() => {
    onRanks?.(ranks);
    // Told again only when the ranks change, not on every new map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranksSaid, onRanks]);
  // The folder's status list says what its children's statuses mean; its parent's, what its own means.
  const statuses = useMemo(() => folderStatuses(folder, notes ?? []), [folder, notes]);
  const parentFolder = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
  const parentStatuses = useMemo(() => folderStatuses(parentFolder, notes ?? []), [parentFolder, notes]);
  const list = statuses.list;
  // `backlog/` in this folder is its Backlog: drawn as the band, never as a row (`tasks/backlogFolder.ts`).
  const parkedIn = useMemo(() => backlogFolderOf(items, folder), [items, folder]);
  // The Board draws tasks only: a child with no status is a note, not a card; the Backlog folder is its rail.
  const groups = useMemo(
    () =>
      groupFolderItems(
        items.filter(
          (item) =>
            item.status !== "" &&
            item.path !== parkedIn?.path &&
            // The Projects loop (`projects/boardHead.ts`): "Waiting on me" is judged on each card, from its lifecycle.
            (!drawsRedesign || inBoardLoop(boardLoop, item, viewerNames, groupOfStatus(item.status, list) === "done")),
        ),
        "status",
        list,
      ),
    // The redesign sorts ranked projects first (`compareTasks`), so a change of the flag sorts again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, list, parkedIn, drawsRedesign, boardLoop, viewerNames],
  );
  const people = host?.people;
  const choices = useMemo(() => {
    const memo = new Map<string, readonly string[]>();
    return (key: string) => {
      let found = memo.get(key);
      if (found === undefined) {
        found = propertyChoices(items, key, list);
        memo.set(key, found);
      }
      return found;
    };
  }, [items, list]);
  const siblings = useMemo(
    () => (notes ?? []).filter((note) => note.path.startsWith(parentFolder === "" ? "" : `${parentFolder}/`)),
    [notes, parentFolder],
  );
  const siblingChoices = useMemo(() => {
    // A project folder offers what its siblings use: the parent's items.
    if (notes === null || folder === "") return choices;
    return (key: string) => propertyChoices(siblings, key, parentStatuses.list);
  }, [notes, folder, choices, siblings, parentStatuses]);
  // An owner is picked from the workspace's people and agents, searched on the
  // server; with no server (the landing page's demo), from the people it was handed.
  const serverOwners = host?.source.searchOwners;
  const searchOwners = useMemo(() => serverOwners ?? localOwnerSearch(people ?? []), [serverOwners, people]);
  const suggestFor = host?.source.suggestOwner;
  const inUse = useMemo(() => ownersInUse(items), [items]);
  const siblingsInUse = useMemo(() => ownersInUse(siblings), [siblings]);
  // The viewer's own words are asked about only where a List can say "Mine": a projects folder.
  const me = isProjectsFolder(folder) ? host?.me : undefined;
  const ownerWords = useMemo(() => [...inUse, ...siblingsInUse, ...(me ?? [])], [inUse, siblingsInUse, me]);
  const resolved = useOwnerLabels(host?.source.resolveOwners, ownerWords);
  // Agents are the workspace's own short list, and somebody may add to it here (`agents.ts`). The bots folder's page
  // reads and adds to the Areas folder's list, where every area's owner picker finds its bots.
  const agents = useAgents(loaded, botsShelf !== null ? areasFolderNow() : folder, botsShelf !== null ? botsNotes : notes, searchOwners);
  const agentList = agents.list;
  // An agent that claimed work notes its thread in brackets; the column shows the agent, the note is for hovering.
  const label = useCallback(
    (value: string) => resolved(agentShown(value, agentList) ?? value),
    [resolved, agentList],
  );
  const taskOwners = useTaskOwners(me ?? NO_WORDS, label, agents.isAgent, agentList);
  const allTasks = useMemo(() => tasksWithSubtasks(items, notes ?? []), [items, notes]);
  // A writer is always shown somewhere to park; a reader only what is parked.
  const writer = loaded.canEdit && host?.tasks !== undefined;
  const suggestAgents = useMemo(
    () => (suggestFor === undefined ? undefined : (path: string, prefer: readonly string[]) => suggestFor(path, prefer, agentList)),
    [suggestFor, agentList],
  );
  const shared = useMemo(
    () => ({
      search: agents.search,
      label,
      isAgent: agents.isAgent,
      ...(suggestAgents === undefined ? {} : { suggestFor: suggestAgents }),
      ...(agents.addAgent === null ? {} : { addAgent: agents.addAgent }),
    }),
    [agents.search, agents.addAgent, agents.isAgent, label, suggestAgents],
  );
  const owners = useMemo<OwnerChoice>(() => ({ ...shared, prefer: inUse }), [shared, inUse]);
  const siblingOwners = useMemo<OwnerChoice>(() => ({ ...shared, prefer: siblingsInUse }), [shared, siblingsInUse]);
  const menuSections = useMemo(() => statusMenu(list), [list]);
  const parentMenu = useMemo(() => statusMenu(parentStatuses.list), [parentStatuses]);
  const undeclared = useMemo(() => undeclaredStatuses(items, list), [items, list]);
  const edits = useStatusEdits(loaded, folder, statuses, summary === null ? null : { target: summary.target, creates: summary.creates });
  const [editing, setEditing] = useState(false);
  const [tidyProblem, setTidyProblem] = useState<string | null>(null);
  /** The ranked List's drawn width, measured; 0 before its first layout. */
  const [rankedDrawn, setRankedDrawn] = useState(0);
  // The whole about note, in a sheet where the side panel has no room.
  const [sheet, setSheet] = useState<string | null>(null);
  const toneOf = useCallback((status: string) => groupOfStatus(status, list) ?? ("unplaced" as const), [list]);
  const screen = useWindowDimensions();
  // With the redesign on, a narrow page's project List (a phone's, or under 880 wide) opens a row as the panel in
  // place of the list, with a back (the Areas page's phone pattern); the List is the page's own otherwise.
  const phoneList =
    drawsRedesign && isProjectsFolder(folder) && (focusHere ? picked !== "board" : (picked ?? "list") === "list") && (compact || (pageWidth > 0 ? pageWidth : screen.width) < NARROW_BELOW);
  // Any row pressed on a desktop page opens beside the list (`panel/`); on a phone, on its own page.
  const panel = useTaskPanel(folder, compact, pageWidth, phoneList);
  // What the Areas page draws in the side panel: an area's details (`areas/AreaPanel.tsx`), or null.
  const [areaPanel, setAreaPanelState] = useState<((width: number) => ReactNode) | null>(null);
  const setAreaPanel = useCallback((next: ((width: number) => ReactNode) | null) => setAreaPanelState(() => next), []);
  // The area goes in the console's right panel, where Meetings is (`aside/pageSide.tsx`); with no
  // console around the page, beside the list (`beside` below). Only an Areas page sets one.
  // On a phone the area is its own screen in the page instead (Dev approved the phone boards, 2026-11-27).
  const offered = useMemo(() => (areaPanel === null || compact ? null : areaPanel(AREA_SIDE_WIDTH)), [areaPanel, compact]);
  const inAside = useOfferPageSide(offered);
  const openItem = (item: FolderItem) => (panel.fits ? panel.show(item.path) : onSelect(item.path));
  const makeTaskLabel = rowsAreProjects(folder) ? "Make it a project" : "Make it a task";
  const tasks = useFolderTasks({
    host: host?.tasks,
    loaded,
    folder,
    notes: notes ?? NO_NOTES,
    rows: pending.rows,
    items,
    list,
    record: pending.record,
    owners,
    backlogFolder: parkedIn?.path ?? null,
  });

  // The List: the Notes rows, each with its status dot, its "3/9" and its owners' faces (`rowExtras.tsx`).
  const faceOf = taskOwners.faceOf;
  const extras = useMemo(
    // The Backlog folder is where projects are parked, not one of them: it has no status circle.
    () =>
      rowExtras(
        items,
        toneOf,
        (owner) => faceFor({ faceOf, owners }, owner),
        (item) => item.path === parkedIn?.path,
        // In the Projects folder, and in a folder of projects in it (`backlog/`), each project says which area it serves.
        projectRows ? (item, tone) => (item.path === parkedIn?.path ? undefined : projectAreaTag(item.properties, tone)) : undefined,
      ),
    [items, toneOf, faceOf, owners, parkedIn, projectRows],
  );
  // A project's own page offers the areas it can serve.
  // The Projects List's rows show the areas too, so the page reads them as a project's page does. The org chart knows
  // where the Areas folder is before anybody has opened the folder holding it.
  const areaChoices = useAreaChoices(host, (focusHere ? leads.chart?.root : undefined) ?? areasFolderNow(), projectPage || drawsRedesign);
  // The folder's projects with the Backlog folder left out: the Board, Lanes and panel write these.
  const projectItems = useMemo(() => items.filter((item) => item.path !== parkedIn?.path), [items, parkedIn]);
  const isDone = useCallback((status: string) => groupOfStatus(status, list) === "done", [list]);
  const closePanel = panel.close;
  const focus = useProjectFocus({
    view: picked === "areas" ? "areas" : "leads",
    items: projectItems,
    held: derived.held,
    chart: focusHere ? leads.chart : null,
    areaTitled: areaChoices?.titled,
    isDone,
    workspaceId: host?.workspaceId ?? null,
    folder,
    onMove: closePanel,
  });
  // The Projects folder's own `repos:` line: where the team's short "context#371" is read and opened (`reposOf`).
  const folderRepos = useMemo(() => reposOf(summary?.properties), [summary?.properties]);
  const projectWrites = drawsRedesign
    ? { items: projectItems, repos: folderRepos, ...(areaChoices === undefined ? {} : { area: areaChoices }) }
    : null;

  if (host === undefined) {
    return (
      <>
        <FolderHead
          title={fallbackTitle}
          icon={icon}
          switcher={null}
          large={compact}
          untitled={workTab}
          actions={loaded.saved ? null : titleActions}
          plain={!isProjectsFolder(folder) && folder !== areasFolderNow()}
        >
          {rule}
        </FolderHead>
        <View style={styles.contents}>{files}</View>
      </>
    );
  }

  // Only a projects folder and what is under it tracks progress; anywhere else a view once picked is ignored.
  const tracks = isProjectsFolder(folder);
  // The Areas folder and every area in it is drawn as seats: List or Chart (`areas/AreasView.tsx`).
  // Decided by the folder, so the page does not draw the plain listing first and swap to the seats
  // once the notes arrive (the owner saw that flicker in production): until they land it waits,
  // empty, under its switch. A device whose notes have not come by `SETTLE_AFTER` gets the plain
  // listing rather than a blank page.
  // A personal workspace has one owner for every area, so its Areas folder is the plain listing.
  const botsHere = botsShelf !== null;
  const areasHere = !tracks && host.personal !== true && inAreasNow(folder) && !botsHere;
  const seats = (areasHere && notes !== null) || (botsHere && botsNotes !== null);
  const seatsWaiting = ((areasHere && notes === null) || (botsHere && botsNotes === null)) && gaveUp !== folder;
  // A phone draws a pressed area's panel full width in place of the list, the area's own screen; its X goes back.
  const phoneAreas = seats && compact && !botsHere;
  const phonePanel = phoneAreas && areaPanel !== null ? areaPanel(pageWidth > 0 ? pageWidth : screen.width - 32) : null;
  const seatView = botsHere ? "bots" : picked === "chart" ? picked : "list";
  // Lanes is drawn as the Board until its own drawing lands; with the redesign off it is not a view.
  const lanesOff = picked === "lanes" && !drawsRedesign;
  const projectView: FolderPageView = focusHere
    ? picked === "board" || picked === "areas" ? picked : "list"
    : picked === "chart" || picked === "bots" || picked === "areas" || lanesOff ? "list" : (picked ?? "list");
  const view: FolderPageView = tracks ? projectView : seats || seatsWaiting ? seatView : "list";
  // The Board, and Lanes while it draws as the Board.
  const boardLike = view === "board" || view === "lanes";
  // With the redesign on, a Projects List is the ranked, grouped one (`projects/RankedList.tsx`).
  const ranked = drawsRedesign && tracks && view === "list" && !focusHere;
  // Leads and Areas (`projects/FocusPage.tsx`), laid out beside an open panel as the ranked List is.
  const focused = focusHere && !boardLike;
  const tabled = ranked || focused;
  // Until the notes can say which group each item is in (and which rows hold a project id on the ranked Projects List),
  // hold the place rather than drawing an empty "0 active / P0 · 0" list or cards under No status.
  const waiting = ((boardLike || tabled) && (!loaded.settled || holdingDetails)) || (focused && (!leads.known || (view === "areas" && areaChoices === undefined && gaveUp !== folder)));
  // A read that never completed, after every retry: said, with a way to try again, never drawn as an empty list (SUPA-312).
  const couldNotLoad =
    (boardLike || tabled) && loaded.failed && !loaded.settled ? (
      <View style={styles.waiting} testID="folder-load-failed">
        <Text variant="meta" style={styles.aside}>
          {tracks ? "Couldn’t load projects." : "Couldn’t load this list."}
        </Text>
        <TextLink label="Try again" onPress={loaded.retry} testID="folder-load-retry" style={{ minHeight: 44 }} />
      </View>
    ) : null;
  // The Board's header details come from the folder listing, which can still be present after its read fails.
  // Do not show those counts or activity controls beside the error as if they described a successful read.
  const boardReadFailed = boardLike && couldNotLoad !== null;
  // "New project" on a writer's Board or Lanes: the folder's own convention for a project (`planNewTask`, as "+ Add project"
  // writes it), named "Untitled project" in its first To do, and opened so the person can name it.
  const projectControls = tasks.controls;
  const makeProject =
    writer && projectControls !== null && drawsRedesign
      ? () => {
          const planned = planNewTask(
            { title: NEW_PROJECT_NAME, status: projectControls.firstToDo, folder, project: true },
            [...(notes ?? NO_NOTES).map((note) => note.path), ...pending.rows.map((row) => row.path)],
          );
          void projectControls.perform(planned, { after: (path) => (panel.fits ? panel.show(path) : onSelect(path)) });
        }
      : null;
  const addProject = boardLike ? makeProject : null;
  const choose = (view: FolderPageView) => {
    setPicked(view);
    rememberView(host.workspaceId, folder, view);
  };
  const status = summary === null ? "" : textOf(summary.properties, "status");
  const isProject = tracks && status !== "";
  // A folder is offered a status on its own page when it is not a top-level
  // area and is not being shown as the list of what is in it.
  const offersStatus = tracks && summary !== null && (loaded.canEdit || holding) && folder.includes("/") && view === "list";
  const edit = loaded.canEdit ? loaded.choose : null;
  // Every status in the folder's list is a column, empty or not: somewhere to drop a card.
  // Lanes are the same tasks in one column per owner (`projects/laneBands.ts`); the Board is one per status.
  const bands = view === "lanes" ? laneBands(groups.flatMap((group) => group.items), label, (status) => list.done.some((word) => word.toLowerCase() === status.toLowerCase())) : statusBands(groups, list);
  const columnCount = bands.reduce((sum, band) => sum + band.columns.length, 0);
  const onEditStatuses = edits.savesTo === null ? null : () => setEditing(true);
  const actions: ItemActions = {
    onOpen: openItem,
    onPeek: panel.fits ? (item) => panel.show(item.path) : null,
    selected: panel.path,
    choices,
    onChoose: tasks.choose ?? (edit === null ? null : (item, key, value) => void edit(item.target, key, value, item.creates)),
    statusMenu: menuSections,
    toneOf,
    onEditStatuses,
    onPlaceStatus:
      edits.savesTo === null
        ? null
        : (word: string, group: StatusGroup) => {
            setTidyProblem(null);
            void edits.place(word, group).then((problem) => setTidyProblem(problem));
          },
    owners,
    faceOf: taskOwners.faceOf,
    // The first To do of the list that describes the item: a note inside a task folder is read by that folder's.
    onMakeTask:
      tasks.makeTask ??
      (edit === null
        ? null
        : (item) => void edit(item.target, "status", makeItTaskStatus(folderStatuses(governingFolder(item.target), notes ?? []).list), item.creates)),
    makeTaskLabel,
    tasks: tasks.controls,
    sized: allTasks.some((task) => estimateOf(task.properties) !== null),
  };
  // A List row's dot and face, for somebody who may write: the same menus a card's are.
  const rowEdit: RowEdit | null =
    actions.onChoose === null
      ? null
      : { onChoose: actions.onChoose, statusMenu: menuSections, onEditStatuses, owners, noteWord: NOTE_STATUS };
  // The Board's rail, where Backlog is a folder: what is in it, and the moves in and out of it.
  const parked = parkedOnBoard(parkedIn, notes ?? [], tasks.controls, writer);
  // A lane's head draws its owner's face (a bot's own picture, a person's initials), as a card's owner does.
  const laneLead =
    view === "lanes" ? (lane: FolderGroup) => <OwnerFace face={faceFor({ faceOf, owners }, lane.value === "" ? undefined : lane.value)} /> : null;
  // With the redesign on, a drop on a column's header or into an empty column changes the status (the Board) or the
  // owner (Lanes) (`projects/dropPlans.ts`).
  const boardSpotDrop =
    !drawsRedesign || actions.onChoose === null
      ? undefined
      : columnDropFor(view === "lanes" ? "owner" : "status", projectItems, {
          write: tasks.choose,
          say: (message) => host.tasks?.say(message),
        });
  // The about note drawn atop the page: the folder's `about.md` (`aboutNoteName`), as the listing
  // names it, else as the device copy holds it. An `overview.md` is never drawn here: it is the
  // project's main note and stays a row (the owner, 2026-11-17).
  const ownAbout = folder === "" ? null : `${folder}/${ABOUT_NOTE}`;
  const fromCopy = ownAbout !== null && described?.some((note) => note.path === ownAbout) === true ? ownAbout : null;
  const about = aboutPath ?? fromCopy;
  // With none, a writer's first sentence creates one: `about.md`, or at the top of the workspace its front page.
  const setLede = host.source.setLede;
  const createTarget = folder === "" ? "index.md" : summary !== null && about === null ? ownAbout : null;
  const createAbout: LedeEditing | null =
    createTarget === null || setLede === undefined || !loaded.canEdit
      ? null
      : { read: async () => "", save: (text) => setLede(createTarget, text, { create: true }) };
  const problem = loaded.problem ?? tidyProblem ?? tasks.controls?.problem ?? null;
  const peeking = panel.path;
  // The Board's width on a wide page, centred on the column; the panel keeps it when it lies over the Board.
  const wideBoard = compact || pageWidth <= 0 || !boardLike ? null : boardWidth(columnCount, bands.length, pageWidth, drawsRedesign ? LANE_WANT : undefined);
  // The ranked List on a wide page keeps its own width, and an open panel takes the rest.
  const rankedWide = tabled && !compact && pageWidth >= NARROW_BELOW ? RANKED_WIDTH : null;
  // The ranked List's drawn width (it stops at its widest row), so an open panel starts right after it.
  const rankedMain = rankedWide === null ? null : rankedDrawn > 0 ? Math.min(rankedDrawn, rankedWide) : rankedWide;
  // The Areas chart spreads like the Board: one column per area, plus its "Add area".
  const chartColumns = seats && view === "chart" && !compact && pageWidth > 0 ? areaTree(folder, areasFolderNow(), notes ?? NO_NOTES).areas.length + 1 : 0;
  // Each column is 232 wide with 20 between (the owner's board, 2026-11-24).
  const wideChart = chartColumns === 0 ? null : Math.min(pageWidth - 96, Math.max(chartColumns * 252, boardWidth(1, 1, pageWidth)));
  // The Areas list and a projects List keep the page's own column, so their edges line up with the
  // title and the List · Chart switch above them, as in the prototype (the owner, 2026-11-24:
  // "spacing still looks off" beside an 820 list that overhung the title on both sides).
  const wideAreas = wideChart;
  // The Areas panel docks at the page region's right edge, full height, where the region hosts a
  // dock (the pointer layout's `DocumentSurface`); elsewhere it is drawn beside the list as below.
  // The panel drawn for the open row, at the width it is given: beside the list, or in place of it on a narrow page.
  const openRow = panel.path;
  const taskPanel =
    openRow === null
      ? null
      : (width: number) => (
          <TaskPanel
            path={openRow}
            folder={folder}
            notes={notes ?? []}
            projectTitle={(phoneList && focused ? focus.trail.at(-1)?.label : undefined) ?? summary?.title ?? fallbackTitle}
            actions={actions}
            chooseMany={loaded.canEdit ? loaded.chooseMany : null}
            perform={tasks.controls?.perform ?? null}
            choose={tasks.choose}
            projects={projectWrites}
            {...(phoneList ? { onBack: panel.close, ...(workTab ? { backInBar: true } : {}) } : {})}
            paths={pending.rows.map((row) => row.path)}
            now={now}
            source={host.source}
            width={width}
            onShow={panel.show}
            onNavigate={onSelect}
            onClose={panel.close}
            {...(host.editing === undefined ? {} : { editing: host.editing })}
            {...(host.comments === undefined ? {} : { comments: host.comments })}
            {...(host.lifecycle === undefined ? {} : { lifecycle: host.lifecycle })}
          />
        );

  /*
    A plain folder's head is the note's own head (ui-guide 4): the Projects and Areas pages keep theirs. The count line
    is the one muted line under a plain folder's title on a pointer, when the folder has no description of its own (a
    phone's count is `PhoneFolderHead`'s, under the title).
  */
  const plainHead = !tracks && !areasHere && !botsHere;
  const folderCount = rows.length === 0 ? null : countLabel(rows.filter((row) => row.kind !== "folder").length, rows.filter((row) => row.kind === "folder").length);
  // A narrow page's project List, with its row open: the panel in place of the list (the List is kept mounted under it).
  const listPanel = phoneList && taskPanel !== null && !waiting ? taskPanel(pageWidth > 0 ? pageWidth : screen.width - 32) : null;
  // Drawn at the width the peek gives it (`PanelBeside`).
  const beside =
    seats && areaPanel !== null
      ? inAside || phoneAreas
        ? null
        : areaPanel
      : peeking !== null && peeking === about
      ? (width: number) => (
          <AboutPanel
            path={peeking}
            title={summary?.title ?? fallbackTitle}
            source={host.source}
            width={width}
            onNavigate={onSelect}
            onClose={panel.close}
            {...(host.editing === undefined ? {} : { editing: host.editing })}
          />
        )
      : !(boardLike || tabled) || waiting || taskPanel === null || phoneList
      ? null
      : taskPanel;

  // With a row open beside the ranked List, the List moves left to make room (`peekLayout`): the head moves with it, so the title stays over the list.
  const rankedPeek = rankedWide !== null && beside !== null ? peekLayout(pageWidth > 0 ? pageWidth : screen.width, pageColumnWidth, true, rankedMain, RANKED_PANEL_WIDTH, true) : null;
  const headShift = rankedPeek === null ? 0 : rankedPeek.marginLeft;
  // A phone's ranked List with a row open is the row's page alone: the head and the switch give way to it (the mock's "full screen with back").
  const phonePanelOpen = listPanel !== null;
  // A lead's position can be vacant. Never show the whole workspace's checks as that lead's.
  const lead = focused ? focus.trail.at(-1) : undefined;
  const targets = lead && new Set([...lead.items, ...focus.parked.items, ...focus.finished.items].map(item => item.target));
  const checkList = tracks && folder === projectsRoot && view === "list" && (lead === undefined || !!lead.position?.actor?.trim());
  const checkProject = tracks && folder !== projectsRoot && isProjectId(summary?.properties.id);
  // The reading column is 800px. Let the lead title and its eight
  // columns share the wider ranked list measure when the pane permits.
  const focusWidth = lead && !compact && beside === null && pageWidth > pageColumnWidth + 64
    ? Math.min(pageWidth - 64, RANKED_WIDTH) : null;
  const focusStyle = focusWidth === null ? undefined : [styles.wide, { width: focusWidth }];
  const headBoard = wideBoard !== null && beside === null && allTasks.length > 0;

  const areasNode = (
    <AreasView
      key={directory ? JSON.stringify([host.workspaceId, directory.me, folder]) : undefined}
      folder={botsHere ? areasFolderNow() : folder}
      root={areasFolderNow()}
      rootName={workspaceName}
      notes={(botsHere ? botsNotes : notes) ?? NO_NOTES}
      view={view === "chart" || view === "bots" ? view : "list"}
      {...(directory ? { directory } : botsShelf?.bot == null ? {} : { bot: botsShelf.bot })}
      compact={compact}
      canEdit={loaded.canEdit}
      complete={loaded.complete}
      faceOf={(owner) => faceFor({ faceOf, owners }, owner ?? undefined)}
      label={label}
      isAgent={agents.isAgent}
      people={searchOwners}
      agents={agentList}
      {...(agents.addAgent === null ? {} : { addAgent: agents.addAgent })}
      {...(workspaceHandle === undefined ? {} : { workspace: workspaceHandle })}
      chooseMany={loaded.chooseMany}
      onSelect={onSelect}
      {...(host?.source.readBody === undefined ? {} : { readBody: host.source.readBody })}
      {...(host === undefined ? {} : { host })}
      {...(listings === undefined ? {} : { listings })}
      // In the right panel an area shows at any pointer width; drawn beside the list, only where it fits.
      // On a phone, in place of the list.
      {...(phoneAreas || (inAside ? !compact : panel.fits) ? { onPanel: setAreaPanel } : {})}
    />
  );
  // The office's side panel draws a bot's own panel and nothing else (Dev2, Dec 16: "use the same panel as the bots page").
  if (bare) return seats ? areasNode : <Loading place="pane" words="Loading areas" style={styles.waiting} testID="areas-waiting" />;

  return (
    <>
      {workTab ? <PhoneWorkPage back={phonePanelOpen ? panel.close : null} news={makeProject === null ? {} : { project: makeProject }} /> : null}
      {phonePanelOpen ? null : (
      <View style={headShift !== 0 ? { marginLeft: headShift } : headBoard ? [styles.wide, { width: wideBoard }] : focusStyle}>
      {focused && !waiting && couldNotLoad === null && focus.trail.length > 0 ? (
        <FocusHead focus={focus} title={pageTitleText(summary?.title ?? fallbackTitle)} compact={compact} />
      ) : (
      <FolderHead
        large={compact}
        untitled={workTab}
        plain={plainHead || !!directory}
        countLine={plainHead && !compact && (summary?.lede ?? null) === null ? folderCount : null}
        title={directory?.title ?? (botsShelf?.bot === null && host?.botsOnTex?.tex === true ? TEX_AND_BOTS : (summary?.title ?? fallbackTitle))}
        icon={icon}
        onOpenTitle={summary !== null && !summary.creates && summary.title !== null ? () => onSelect(summary.target) : undefined}
        switcher={
          tracks ? (
            <ViewSwitch view={view} onChange={choose} compact={compact} {...(focusHere ? { views: FOCUS_VIEWS } : drawsRedesign ? { views: PROJECT_VIEWS } : {})} />
          ) : (seats || seatsWaiting) && !botsHere ? (
            <ViewSwitch view={view} onChange={choose} compact={compact} views={AREA_VIEWS} />
          ) : null
        }
        actions={
          <>
            {host !== undefined && !loaded.saved && isWebsiteFolder(folder) ? <PublishWebsite workspaceId={host.workspaceId} /> : null}
            {addProject === null || compact ? null : <Button kind="primary" size="md" label="New project" onPress={addProject} testID="projects-new-project" />}
            {loaded.saved ? null : titleActions}
          </>
        }
      >
        {!boardReadFailed && summary !== null && (isProject || offersStatus) ? (
          <PropertyLine
            summary={summary}
            compact={compact}
            now={now}
            choices={siblingChoices}
            statusMenu={parentMenu}
            owners={ownerChoiceFor(siblingOwners, summary.creates ? null : summary.target)}
            {...(areaChoices === undefined ? {} : { area: areaChoices })}
            onChoose={edit === null ? null : (key, value) => void edit(summary.target, key, value, summary.creates)}
            holding={holding}
          />
        ) : null}
        {/* The ranked List leads with its counts (the approved mock): the folder's description and note count give way,
            and on its Board and Lanes too, so the three views share one head (A-P16, UI audit 2026-12-07). */}
        {directory || boardReadFailed || ranked || (drawsRedesign && tracks) ? null : (
          <AboutBlock
          path={about}
          title={summary?.heading ?? fallbackTitle}
          source={host.source}
          compact={compact}
          create={createAbout}
          holding={holding}
          holdsPrompt={holding && createTarget !== null}
          setLede={setLede === undefined || !loaded.canEdit ? null : (path, text) => setLede(path, text)}
          onReadMore={(path) => (panel.fits ? panel.show(path) : setSheet(path))}
          // The device's copy holds the front note's opening paragraph before the bucket answers.
          hint={summary !== null && summary.target === about ? summary.lede : null}
          />
        )}
        {!boardReadFailed && drawsRedesign && boardLike ? (
          // One row that scrolls sideways on a phone instead of wrapping "Done" onto a line of its own (the UI/UX guide, call 4 A).
          <SideScroll style={styles.loopsScroll} contentContainerStyle={styles.loops} room={0} testID="projects-loops">
            {BOARD_LOOPS.map(({ loop: each, label }) => (
              <SwipeChoice
                key={each}
                label={label}
                on={each === boardLoop}
                onPress={() => pickLoop(each)}
                accessibilityLabel={label}
                testID={`projects-loop-${each}`}
              />
            ))}
          </SideScroll>
        ) : null}
        {directory || boardReadFailed || isProject || ranked ? null : rule}
      </FolderHead>
      )}
      {!waiting && couldNotLoad === null && (checkList || checkProject) ? (
        <ControllerPanel
          key={JSON.stringify([host.workspaceId, folder, lead?.id, lead?.position?.actor])}
          source={host.source}
          folder={projectsRoot}
          {...(checkProject && summary ? { project: summary.target } : targets ? { targets } : {})}
        />
      ) : null}
      </View>
      )}
      <Reveal open={cachedCopy}>
        <CachedCopyNotice onRetry={loaded.retry} />
      </Reveal>
      {/* Lines that come and go above the list ease in and out rather than shoving it. */}
      <Reveal open={problem !== null || loaded.saving}>
      {problem !== null ? (
        <Text variant="treeMeta" style={styles.problem} role="alert" testID="folder-problem">
          {problem}
        </Text>
      ) : loaded.saving ? (
        // Said while a choice is on its way, so a value that moved is not mistaken for one that is saved.
        <Text variant="treeMeta" style={styles.saving} role="status" testID="folder-saving">
          Saving…
        </Text>
      ) : null}
      </Reveal>
      {editing && edits.savesTo !== null ? (
        <StatusesDialog
          list={list}
          undeclared={undeclared}
          edits={edits}
          inherited={statuses.from !== null && statuses.from !== folder ? statuses.from : null}
          onClose={() => setEditing(false)}
        />
      ) : null}
      {sheet !== null && sheet === about ? (
        <AboutSheet path={sheet} title={summary?.title ?? fallbackTitle} source={host.source} onOpenNote={onSelect} onClose={() => setSheet(null)} />
      ) : null}
      <PanelBeside panel={beside} pageWidth={pageWidth} wide={boardLike || wideAreas !== null || rankedWide !== null} mainWidth={wideBoard ?? wideAreas ?? rankedMain} panelWidth={seats ? AREA_PANEL_WIDTH : rankedWide !== null ? RANKED_PANEL_WIDTH : null} keepMain={rankedMain !== null} flush={seats || rankedWide !== null || (boardLike && drawsRedesign)} style={styles.contents}>
        {seatsWaiting ? (
          <Loading place="pane" words="Loading areas" style={styles.waiting} testID="areas-waiting" />
        ) : seats ? (
          <>
          {phonePanel === null ? null : <View testID="areas-phone-panel">{phonePanel}</View>}
          {/* Kept mounted under the phone's panel: the list holds which area it shows. */}
          <View style={phonePanel !== null ? styles.hidden : wideAreas === null || beside !== null ? undefined : [styles.wide, { width: wideAreas }]}>
          {directory && !directory.ready ? directory.failed ? (
            <View><Text role="alert">Couldn’t load these bots.</Text><Button kind="quiet" size={compact ? "lg" : "md"} style={{ alignSelf: "flex-start" }} label="Try again" onPress={directory.retry} testID="bots-retry" /></View>
          ) : <Loading place="pane" words="Loading bots" /> : areasNode}
          </View>
          </>
        ) : focused ? (
          couldNotLoad ?? (waiting ? (
            <Loading place="pane" words="Loading projects" style={styles.waiting} testID="projects-waiting" />
          ) : (
            <View style={focusStyle ?? (rankedWide === null ? undefined : [styles.rankedWide, { maxWidth: rankedWide }])} onLayout={(event) => setRankedDrawn(Math.round(event.nativeEvent.layout.width))}>
              {listPanel === null ? null : <View testID="projects-phone-panel">{listPanel}</View>}
              <View style={listPanel === null ? undefined : styles.hidden}>
                <FocusPage readWork={host?.botRun?.work} focus={focus} compact={compact} openPath={panel.path} onOpen={openItem} faceOf={(name) => faceFor({ faceOf, owners }, name)} />
              </View>
            </View>
          ))
        ) : view === "list" ? (
          tracks ? (
            <RowExtrasProvider extras={extras} edit={rowEdit} holding={holding} onArea={onSelect}>
              {ranked ? (
                couldNotLoad ?? (waiting ? (
                  <Loading place="pane" words="Loading projects" style={styles.waiting} testID="projects-waiting" />
                ) : (
                <View style={rankedWide === null ? undefined : [styles.rankedWide, { maxWidth: rankedWide }]} onLayout={(event) => setRankedDrawn(Math.round(event.nativeEvent.layout.width))}>
                  {listPanel === null ? null : <View testID="projects-phone-panel">{listPanel}</View>}
                  <View style={listPanel === null ? undefined : styles.hidden}>
                  <RankedList
                    items={projectItems}
                    rows={rows}
                    by={projectLook.look.by}
                    filter={projectLook.look.filter}
                    onState={projectLook.choose}
                    now={now}
                    owners={owners}
                    faceOf={faceOf}
                    canWrite={tasks.choose !== null}
                    write={tasks.choose}
                    onOpen={openItem}
                    pageWidth={pageWidth}
                    sheet={prSheet}
                    statusWords={GROUPS.flatMap((group) => list[group])}
                    doneWords={list.done.map((word) => word.toLowerCase())}
                    openPath={panel.path}
                    say={(message) => host.tasks?.say(message)}
                    repos={folderRepos}
                    {...(host.lifecycle === undefined || host.source === undefined ? {} : { lifecycleSource: host.source })}
                  />
                  </View>
                </View>
                ))
              ) : (
                files
              )}
            </RowExtrasProvider>
          ) : (
            files
          )
        ) : boardLike && couldNotLoad !== null ? (
          couldNotLoad
        ) : waiting ? (
          <View style={styles.waiting} accessibilityLabel="Loading" testID="folder-waiting">
            <BusyPart id="folder-waiting" />
          </View>
        ) : boardLike && items.length === 0 ? (
          <Text variant="meta" style={styles.aside}>
            Nothing here to track yet. A note or folder added here can be given a status.
          </Text>
        ) : boardLike ? (
          allTasks.length === 0 ? (
            <Text variant="meta" style={styles.aside} testID="folder-no-tasks">
              Nothing here is a task yet. Give something a status and it shows here.
            </Text>
          ) : (
            <View style={wideBoard === null || beside !== null ? undefined : [styles.wide, { width: wideBoard }]}>
              <FolderBoard
                bands={bands}
                compact={compact}
                now={now}
                actions={actions}
                parked={parked}
                onSpotDrop={boardSpotDrop}
                {...(laneLead === null ? {} : { laneLead })}
                {...(host.lifecycle === undefined || host.source === undefined ? {} : { lifecycleSource: host.source })}
                showFace={view !== "lanes"}
                hideUnless={drawsRedesign && boardLoop === "waiting" ? waitingOnMeCard(viewerNames) : undefined}
              />
            </View>
          )
        ) : null}
        <Reveal open={tracks && !waiting && !loaded.complete && notes !== null}>
          <Text variant="treeMeta" style={styles.aside}>
            This device is still fetching some notes, so a status may be missing.
          </Text>
        </Reveal>
        {boardLike && skipped > 0 ? (
          <TextLink label={skipped === 1 ? "1 other file is in the List" : `${skipped} other files are in the List`} onPress={() => choose("list")} testID="folder-skipped" />
        ) : null}
      </PanelBeside>
    </>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    contents: { marginTop: space.x3 },
    // The choices carry 6 of their own room for the highlighter; the first word still starts on the title's line.
    loopsScroll: { flexGrow: 0, marginTop: space.x2, marginLeft: -6 },
    loops: { flexDirection: "row", alignItems: "center", gap: space.x3 },
    addBar: { flexDirection: "row", justifyContent: "flex-end", marginBottom: space.x2 },
    // Wider than the column it sits in, and centred on it, so it overflows both sides alike.
    wide: { alignSelf: "center" },
    // The ranked List starts at the page column's left edge, under the title, and is as wide as its widest row:
    // the name column fits the longest name up to 360, and each row ends at its Updated.
    // The ranked List fills its room up to its widest, its columns at the right edge and the names taking what is left.
    rankedWide: { alignSelf: "stretch" },
    hidden: { display: "none" },
    // About a short column of cards, so the page does not collapse and grow back.
    waiting: { minHeight: 240 },
    aside: { paddingVertical: space.x2, color: colors.muted },
    problem: { marginTop: space.x2, color: colors.critText },
    saving: { marginTop: space.x2, color: colors.muted },
  });
