/** The rebuilt pages. The host draws each in place of its old one in `projectsViews` for whoever has the switch on. */
import { useMemo } from "react";
import type { AppPage, AppPlaces, FolderAppViews } from "@context/sdk/folder";
import type { CardLifecycle } from "./logic/cardLifecycle";
import { reposOf } from "./logic/prState";
import { useProjectsPage } from "./logic/useProjectsPage";
import type { ProjectFocus } from "./logic/useProjectFocus";
import { PanelHealth } from "./PanelHealth";
import { PanelLinks } from "./PanelLinks";
import { PanelSteps } from "./PanelSteps";
import { PlaceHead } from "./PlaceHead";
import { PlacesPage } from "./PlacesPage";
import { ProjectList, type ProjectListProps } from "./ProjectList";
import { CardSteps } from "./StepTrack";

interface ProjectsPage extends AppPage {
  readonly sheet: ProjectListProps["sheet"];
}
interface ProjectPlaces extends AppPlaces {
  readonly focus: ProjectFocus;
}

type Page = "List" | "Places" | "PlacesHead";

const pages: Pick<FolderAppViews<ProjectsPage, ProjectPlaces>, Page> = {
  List: ({ page, source, ...props }) => <List {...props} {...(page.sheet === undefined ? {} : { sheet: page.sheet })} {...(source === undefined ? {} : { lifecycleSource: source })} />,
  Places: ({ places, ...props }) => <PlacesPage {...props} focus={places.focus} />,
  PlacesHead: ({ places, ...props }) => <PlaceHead {...props} focus={places.focus} />,
};

type ListProps = Omit<ProjectListProps, "by" | "filter" | "onState" | "repos"> & Pick<Parameters<FolderAppViews["List"]>[0], "workspaceId" | "folder" | "settings">;

/** The List as this viewer last left it: its grouping and filter are remembered for the folder. */
function List({ workspaceId, folder, settings, ...props }: ListProps) {
  const { look, choose } = useProjectsPage(workspaceId, folder);
  const repos = useMemo(() => reposOf(settings), [settings]);
  return <ProjectList {...props} by={look.by} filter={look.filter} onState={choose} repos={repos} />;
}

// The page, place and card types are this app's own: the host only hands them back.
export const projectsRebuilt: Pick<FolderAppViews, Page | "panel"> & { board: Pick<FolderAppViews["board"], "CardSteps"> } = {
  ...pages,
  board: { CardSteps: ({ card }) => <CardSteps lifecycle={card as CardLifecycle | null} /> },
  panel: { Health: PanelHealth, Steps: PanelSteps, Links: PanelLinks },
};
