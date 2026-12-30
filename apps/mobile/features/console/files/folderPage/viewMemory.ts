/** Device-local choices, scoped to the viewer's workspace and folder. */
import { definePreference } from "@context/sdk/preferences";
import type { FolderPageView } from "./model";

// Legacy "files" meant Notes, which has since become the default List.
const views: readonly FolderPageView[] = ["list", "board", "chart", "lanes", "areas"];
const view = definePreference<FolderPageView | null>({
  key: "context.folderView", version: 1, storage: () => globalThis.localStorage, fallback: null,
  decode: value => views.find(candidate => candidate === value) ?? null,
});

export const rememberedView = view.read;
export const rememberView = view.write;

export function forgetViews(): void {
  view.clearMemory();
}
