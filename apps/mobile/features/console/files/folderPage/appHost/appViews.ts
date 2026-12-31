/** The app's part of the folder page. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
import type { FolderAppViews } from "@context/sdk/folder";
import { folderScreens } from "../../../plugins/bundledScreens";
import { eitherPage } from "./eitherPage";

const { rebuilt: folderRebuilt, views: folderViews } = folderScreens;
const { List, Places, PlacesHead } = folderViews;
const { Health, Steps, Links } = folderViews.panel;

export const folderApp: FolderAppViews = {
  ...folderViews,
  List: eitherPage(List, folderRebuilt.List),
  Places: eitherPage(Places, folderRebuilt.Places),
  PlacesHead: eitherPage(PlacesHead, folderRebuilt.PlacesHead),
  board: { ...folderViews.board, CardSteps: eitherPage(folderViews.board.CardSteps, folderRebuilt.board.CardSteps) },
  panel: {
    Health: eitherPage(Health, folderRebuilt.panel.Health),
    Steps: eitherPage(Steps, folderRebuilt.panel.Steps),
    Links: eitherPage(Links, folderRebuilt.panel.Links),
  },
};
