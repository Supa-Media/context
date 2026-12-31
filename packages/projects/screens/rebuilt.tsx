/** The rebuilt pages. The host draws each in place of its old one in `projectsViews` for whoever has the switch on. */
import type { AppPage, AppPlaces, FolderAppViews } from "@context/sdk/folder";
import type { ProjectFocus } from "./logic/useProjectFocus";
import { PanelHealth } from "./PanelHealth";
import { PanelLinks } from "./PanelLinks";
import { PlaceHead } from "./PlaceHead";
import { PlacesPage } from "./PlacesPage";

interface ProjectPlaces extends AppPlaces {
  readonly focus: ProjectFocus;
}

const pages: Pick<FolderAppViews<AppPage, ProjectPlaces>, "Places" | "PlacesHead"> = {
  Places: ({ places, ...props }) => <PlacesPage {...props} focus={places.focus} />,
  PlacesHead: ({ places, ...props }) => <PlaceHead {...props} focus={places.focus} />,
};

// The place type is this app's own: the host only hands it back.
export const projectsRebuilt: Pick<FolderAppViews, "Places" | "PlacesHead"> & { panel: Pick<FolderAppViews["panel"], "Health" | "Links"> } = {
  ...pages,
  panel: { Health: PanelHealth, Links: PanelLinks },
};
