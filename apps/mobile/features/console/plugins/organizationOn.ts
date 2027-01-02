import { useEffect } from "react";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";

/**
 * Whether the open workspace has Organization on. Off, no button or page of it is drawn and its folder is ordinary files
 * (`docs/decisions/app-and-console/organization-apart.md`). It starts on, so it is on until the switches are read, and
 * where they can't be: a workspace that uses it never sees its button come late.
 */
export const organizationOnIn = (view: ContextPluginsView | undefined): boolean => view?.state === "loading" || appInstalled(view, "organization");

/** With it off, an old link to its page (`asked`) becomes the workspace's own address, so notes opened from there have one. */
export function useLeaveOrganization(asked: boolean, view: ContextPluginsView | undefined, leave: () => void): void {
  const gone = asked && !organizationOnIn(view);
  useEffect(() => {
    if (gone) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each such link
  }, [gone]);
}
