import { useEffect, useState } from "react";
import { useOptionalConsoleData } from "../ConsoleDataContext";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";

/** `"pending"` until this workspace's switches are read, so a page waits rather than draw areas and take them away. */
export type AreasOn = boolean | "pending";

export const areasOnIn = (view: ContextPluginsView | undefined): AreasOn => (view?.state === "loading" ? "pending" : appInstalled(view, "areas"));

/** Offline the switches never arrive, and a page kept on the device must still open: they mean on, as unread ones do everywhere. */
export const WAIT_MS = 5_000;

/** Whether the open workspace has Areas on. Off, its folder is ordinary files, a bot holds no area and the org chart is positions alone. */
export function useAreasOn(): AreasOn {
  const on = areasOnIn(useOptionalConsoleData()?.contextPlugins);
  const [waited, setWaited] = useState(false);
  const pending = on === "pending";
  useEffect(() => {
    setWaited(false);
    if (!pending) return;
    const timer = setTimeout(() => setWaited(true), WAIT_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  return pending && waited ? true : on;
}
