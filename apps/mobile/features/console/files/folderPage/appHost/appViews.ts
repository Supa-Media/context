/** The app's part of the folder page. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
import type { FolderAppViews } from "@context/sdk/folder";
import { folderScreens } from "../../../plugins/bundledScreens";

export const folderApp: FolderAppViews = folderScreens.views;
