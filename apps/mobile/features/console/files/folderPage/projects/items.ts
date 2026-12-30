/** What the org chart, a bot's panel and a row's side panel say of a project (`FolderAppItems`). */
import type { FolderAppItems } from "@context/sdk/folder";
import { ControllerPanel } from "./ControllerPanel";
import { openWork } from "./openWork";
import { projectName } from "./projectFilters";
import { isProjectId } from "./projectIds";

export const projectsItems: FolderAppItems = {
  isItem: (properties) => isProjectId(properties.id),
  nameOf: projectName,
  openWork,
  Checks: ControllerPanel,
};
