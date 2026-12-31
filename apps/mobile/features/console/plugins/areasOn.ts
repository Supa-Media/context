import { useOptionalConsoleData } from "../ConsoleDataContext";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";

/** `"pending"` until this workspace's switches are read, so a page waits rather than draw areas and take them away. */
export type AreasOn = boolean | "pending";

export const areasOnIn = (view: ContextPluginsView | undefined): AreasOn => (view?.state === "loading" ? "pending" : appInstalled(view, "areas"));

/** Whether the open workspace has Areas on. Off, its folder is ordinary files, a bot holds no area and the org chart is positions alone. */
export const useAreasOn = (): AreasOn => areasOnIn(useOptionalConsoleData()?.contextPlugins);
