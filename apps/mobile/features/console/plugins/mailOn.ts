import { useEffect } from "react";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";
import { organizationOnIn } from "./organizationOn";

/**
 * Whether the open workspace has Mail on. Off, no button, page or dot of it is drawn and its notes are ordinary files;
 * messages still arrive (`docs/decisions/app-and-console/mail-switch.md`). It is on until the switches are read, and
 * where they can't be: a workspace that uses it never sees its button come late.
 */
export const mailOnIn = (view: ContextPluginsView | undefined): boolean => view?.state !== "ready" || appInstalled(view, "mail");

/** An old link to the page of an app that is off (`asked`) becomes the workspace's own address, so notes opened from there have one. */
export function useLeaveOffPage(asked: { mail: boolean; organization: boolean }, view: ContextPluginsView | undefined, leave: () => void): void {
  const gone = (asked.mail && !mailOnIn(view)) || (asked.organization && !organizationOnIn(view));
  useEffect(() => {
    if (gone) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each such link
  }, [gone]);
}
