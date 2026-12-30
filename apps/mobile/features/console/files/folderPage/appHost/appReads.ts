/** What the console's reads call of the app whose folder this is; loaded with them, so it holds no screen. Everything outside the app's own files calls it here, by the SDK's contract (`packages/sdk/folder/app.d.ts`). */
import type { FolderAppReads } from "@context/sdk/folder";
import { projectsReads } from "../projects/reads";

export const appReads: FolderAppReads = projectsReads;
