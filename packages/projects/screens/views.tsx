/**
 * The Projects folder's page, as the console calls it (`FolderAppViews`): how its rows are read and grouped, its views
 * and its part of a row's side panel. The files beside this one hold the work; this is only the wiring.
 */

import { archiveFolderNow, type AppPage, type AppPlaces, type FolderAppViews, type ListNote } from "@context/sdk/folder";
import { useMemo } from "react";
import { CardSteps } from "./old/CardSteps";
import { useCardLifecycle, type CardLifecycle } from "./logic/cardLifecycle";
import { BOARD_LOOPS, inBoardLoop, NEW_PROJECT_NAME, waitingOnMeCard, type BoardLoop } from "./logic/boardHead";
import { columnDropFor } from "./logic/dropPlans";
import { FocusHead } from "./old/FocusHead";
import { FocusPage } from "./old/FocusPage";
import { laneBands } from "./logic/laneBands";
import { ProjectLifecycle } from "./old/LifecycleStatus";
import { projectListItems, withAlternateFronts } from "./logic/projectIds";
import { ProjectHealthLine, ProjectLinks } from "./old/ProjectLinks";
import { reposOf } from "./logic/prState";
import { NARROW_BELOW, RANKED_PANEL_WIDTH, RANKED_WIDTH } from "./logic/projectList";
import { RankedList, type RankedListProps } from "./old/RankedList";
import { useSheetIndex } from "./logic/sheetPrs";
import { useDerivedProjectItemsState } from "./logic/useDerivedProjectItems";
import { useLeadChart } from "./logic/useLeadChart";
import { useOutsideProjectsState } from "./logic/useOutsideProjects";
import { useProjectFocus, type ProjectFocus } from "./logic/useProjectFocus";
import { useProjectsPage } from "./logic/useProjectsPage";

interface ProjectsPage extends AppPage {
  readonly leads: ReturnType<typeof useLeadChart>;
  readonly sheet: RankedListProps["sheet"];
}
interface ProjectPlaces extends AppPlaces {
  readonly focus: ProjectFocus;
}

function usePage({ on, source, workspaceId, dataFolder, chart: read }: Parameters<FolderAppViews["page"]["usePage"]>[0]): ProjectsPage {
  const outside = useOutsideProjectsState(source, on);
  // The pull requests sheet, so a row's "N PRs" counts what its panel lists.
  const sheet = useSheetIndex(source?.readBody, dataFolder, on);
  const leads = useLeadChart(read, workspaceId, on);
  // Leads, Areas and Board, in place of List, Board and Lanes, where the workspace has an org chart; while it is still asked for, too.
  const byPlace = on && (!leads.known || (leads.chart !== null && leads.chart.positions.length > 0));
  const areasRoot = byPlace ? leads.chart?.root : undefined;
  return { listed: outside.notes, listedKnown: outside.known, byPlace, placesKnown: leads.known, ...(areasRoot === undefined ? {} : { areasRoot }), leads, sheet };
}

function usePlaces({ page, view, ...input }: Parameters<FolderAppViews<ProjectsPage, ProjectPlaces>["page"]["usePlaces"]>[0]): ProjectPlaces {
  const focus = useProjectFocus({ ...input, view: view === "areas" ? "areas" : "leads", chart: page.byPlace ? page.leads.chart : null });
  return useMemo(() => {
    const at = focus.trail.at(-1);
    if (at === undefined) return { focus };
    return {
      focus,
      here: { id: at.id, label: at.label, held: at.position?.actor ?? null },
      targets: new Set([...at.items, ...focus.parked.items, ...focus.finished.items].map((item) => item.target)),
    };
  }, [focus]);
}

const views: FolderAppViews<ProjectsPage, ProjectPlaces> = {
  page: {
    usePage,
    notes: (folder, notes, page): readonly ListNote[] => withAlternateFronts(folder, notes, page.listed),
    rows: ({ folder, items, backlog, page }) => projectListItems(folder, items, backlog, page.listed, archiveFolderNow()),
    useRows: useDerivedProjectItemsState,
    usePlaces,
  },
  board: {
    loops: BOARD_LOOPS,
    inLoop: (loop, item, me, done) => inBoardLoop(loop as BoardLoop, item, me, done),
    keeps: (loop, me) => {
      if (loop !== "waiting") return undefined;
      const waits = waitingOnMeCard(me);
      return (card) => waits(card as CardLifecycle | null);
    },
    lanes: laneBands,
    dropFor: columnDropFor,
    newName: NEW_PROJECT_NAME,
    useCard: useCardLifecycle,
    CardSteps: ({ card }) => <CardSteps lifecycle={card as CardLifecycle | null} />,
  },
  widths: { list: RANKED_WIDTH, panel: RANKED_PANEL_WIDTH, narrow: NARROW_BELOW },
  List: function ProjectsList({ page, workspaceId, folder, settings, source, write, ...props }) {
    const { look, choose } = useProjectsPage(workspaceId, folder);
    const repos = useMemo(() => reposOf(settings), [settings]);
    return (
      <RankedList
        {...props}
        by={look.by}
        filter={look.filter}
        onState={choose}
        canWrite={write !== null}
        write={write}
        repos={repos}
        {...(page.sheet === undefined ? {} : { sheet: page.sheet })}
        {...(source === undefined ? {} : { lifecycleSource: source })}
      />
    );
  },
  Places: ({ places, work, ...props }) => <FocusPage {...props} focus={places.focus} {...(work === undefined ? {} : { readWork: work })} />,
  PlacesHead: ({ places, ...props }) => <FocusHead {...props} focus={places.focus} />,
  panel: {
    Health: ProjectHealthLine,
    Steps: ({ item, ...props }) => <ProjectLifecycle {...props} project={item.path} kind={item.kind} status={item.status} />,
    Links: function Links({ settings, source, ...props }) {
      const repos = useMemo(() => reposOf(settings), [settings]);
      return <ProjectLinks {...props} repos={repos} {...(source?.readBody === undefined ? {} : { readSheet: source.readBody })} />;
    },
  },
};

// The page and place types are this app's own: the host only hands them back.
export const projectsViews: FolderAppViews = views;
