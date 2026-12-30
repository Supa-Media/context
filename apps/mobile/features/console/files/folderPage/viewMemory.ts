/** Device-local choices, scoped to the viewer's workspace and folder. */
import { definePreference } from "@context/sdk/preferences";
import { projectPreferences } from "@context/projects/preferences";
import type { FolderPageView } from "./model";

export { DEFAULT_PROJECTS_LOOK, type ProjectsLook } from "@context/projects/preferences";

const storage = () => globalThis.localStorage;
// Legacy "files" meant Notes, which has since become the default List.
const views: readonly FolderPageView[] = ["list", "board", "chart", "lanes", "areas"];
const view = definePreference<FolderPageView | null>({
  key: "context.folderView", version: 1, storage, fallback: null,
  decode: value => views.find(candidate => candidate === value) ?? null,
});
const { look, focus } = projectPreferences(storage);

export const rememberedView = view.read;
export const rememberView = view.write;
export const rememberedProjectsLook = look.read;
export const rememberProjectsLook = look.write;
export const rememberedFocus = focus.read;
export const rememberFocus = focus.write;

export function forgetViews(): void {
  view.clearMemory();
  look.clearMemory();
  focus.clearMemory();
}
