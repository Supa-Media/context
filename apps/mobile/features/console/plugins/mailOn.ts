import { useEffect } from "react";
import { appInstalled, type ContextPluginsView } from "./contextPlugins";
import { type ConsoleRoute, slugFromSegment } from "../nav";
import { organizationOnIn } from "./organizationOn";

/**
 * Whether the open workspace has Mail on. Off, no button, page or dot of it is drawn and its notes are ordinary files;
 * messages still arrive (`docs/decisions/app-and-console/mail-switch.md`). It is on until the switches are read, and
 * where they can't be: a workspace that uses it never sees its button come late.
 */
export const mailOnIn = (view: ContextPluginsView | undefined): boolean => view?.state !== "ready" || appInstalled(view, "mail");

type Asked = { mailAt?: unknown; mailOpen?: boolean; orgAt?: unknown; orgOpen?: boolean; openSettingsSection?: unknown; openSettingsHome?: boolean };

/**
 * Which app's page the address asks for, of the workspace that is open (`here`). An alert opens another workspace's page
 * before that workspace is the one open, and its switches are not these. Under Settings nothing is left, or turning the
 * app off there would close the page it was done on.
 */
export function pagesAsked(route: ConsoleRoute, here: string | undefined, asked: Asked): { mail: boolean; organization: boolean } {
  const plain = (slug: string) => slugFromSegment(slug).toLowerCase();
  const ours = here !== undefined && route.kind === "context" && plain(route.slug) === plain(here) && asked.openSettingsSection == null && asked.openSettingsHome !== true;
  return { mail: ours && (asked.mailAt != null || asked.mailOpen === true), organization: ours && (asked.orgAt != null || asked.orgOpen === true) };
}

/** An old link to the page of an app that is off (`asked`) becomes the workspace's own address, so notes opened from there have one. */
export function useLeaveOffPage(asked: { mail: boolean; organization: boolean }, view: ContextPluginsView | undefined, leave: () => void): void {
  const gone = (asked.mail && !mailOnIn(view)) || (asked.organization && !organizationOnIn(view));
  useEffect(() => {
    if (gone) leave();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each such link
  }, [gone]);
}
