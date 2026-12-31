/** The app's part of the folder page. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
import type { FolderAppViews } from "@context/sdk/folder";
import { projectsRebuilt, projectsViews } from "../../../plugins/bundledScreens";
import { eitherPage } from "./eitherPage";

const { List, Places, PlacesHead } = projectsViews;
const { Health, Steps, Links } = projectsViews.panel;

export const folderApp: FolderAppViews = {
  ...projectsViews,
  List: eitherPage(List, projectsRebuilt.List),
  Places: eitherPage(Places, projectsRebuilt.Places),
  PlacesHead: eitherPage(PlacesHead, projectsRebuilt.PlacesHead),
  board: { ...projectsViews.board, CardSteps: eitherPage(projectsViews.board.CardSteps, projectsRebuilt.board.CardSteps) },
  panel: {
    Health: eitherPage(Health, projectsRebuilt.panel.Health),
    Steps: eitherPage(Steps, projectsRebuilt.panel.Steps),
    Links: eitherPage(Links, projectsRebuilt.panel.Links),
  },
};
