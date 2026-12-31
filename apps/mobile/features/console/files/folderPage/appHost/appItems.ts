/** What a page outside the folder says of the app's items. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
import type { FolderAppItems } from "@context/sdk/folder";
import { ProjectChecks, projectsItems } from "../../../plugins/bundledScreens";

export const appItems: FolderAppItems = { ...projectsItems, Checks: ProjectChecks };
