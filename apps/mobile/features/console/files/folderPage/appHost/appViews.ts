/** The app's part of the folder page. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
import type { FolderAppViews } from "@context/sdk/folder";
import { projectsRebuilt, projectsViews } from "../../../plugins/bundledScreens";
import { eitherPage } from "./eitherPage";

const { List, Places, PlacesHead } = projectsViews;
const { Health, Links } = projectsViews.panel;

export const folderApp: FolderAppViews = {
  ...projectsViews,
  List: eitherPage(List, projectsRebuilt.List),
  Places: eitherPage(Places, projectsRebuilt.Places),
  PlacesHead: eitherPage(PlacesHead, projectsRebuilt.PlacesHead),
  panel: {
    ...projectsViews.panel,
    Health: eitherPage(Health, projectsRebuilt.panel.Health),
    Links: eitherPage(Links, projectsRebuilt.panel.Links),
  },
};
