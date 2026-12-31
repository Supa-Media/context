/** What the org chart, a bot's panel and a row's side panel say of a project (`FolderAppItems`). */
import type { FolderAppItems } from "@context/sdk/folder";
import { openWork } from "./logic/openWork";
import { projectName } from "./logic/projectFilters";
import { isProjectId } from "./logic/projectIds";

export const projectsItems: Omit<FolderAppItems, "Checks"> = {
  isItem: (properties) => isProjectId(properties.id),
  nameOf: projectName,
  openWork,
};
