import { useOptionalConsoleData } from "../ConsoleDataContext";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";

/**
 * Whether the open workspace has Bots on. Off, no page of it is drawn, its folder is ordinary files and every bot is
 * paused (`docs/decisions/app-and-console/bots-switch.md`). It is on until the switches are read, and where they can't
 * be: a workspace that uses it never sees its page come late.
 */
export const botsOnIn = (view: ContextPluginsView | undefined): boolean => view?.state === "loading" || appInstalled(view, "bots");

export const useBotsOn = (): boolean => {
  const data = useOptionalConsoleData();
  return data === null || botsOnIn(data.contextPlugins);
};
