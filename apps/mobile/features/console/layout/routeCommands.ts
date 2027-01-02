import { useEffect } from "react";
import { agentFromQuery } from "../../agentSetup/guides";
import { checkoutOutcomeFrom } from "@context/shared";
import {
  useOptionalGlobalSearchParams,
  useOptionalLocalSearchParams,
} from "../../app/useOptionalLocalSearchParams";
import { resolveContextRoute, settingsFromQuery, settingsPathRedirect, type ConsoleRoute } from "../nav";
import { changeUsernameFromQuery } from "../changeUsernameLink";
import { settingsHomeFromQuery } from "../settings/sections";
import { formerHandleRedirect } from "../formerHandles";
import { trashFromQuery } from "../trash/TrashRouteContext";
import { vaultFromQuery } from "../vault/route";
import { texFromQuery } from "../aside/texAsk";
import { mapFromQuery } from "../map/live/route";
import { mailFromQuery } from "../appDoors/mail/route";
import { orgFromQuery } from "../appDoors/organization/address";
import { inboxFolder } from "../files/jobIcons/folderJobs";
import { meetingFromQuery, meetingsPanelFromQuery } from "../../meetings/route";
import type { ConsoleData } from "../types";
import type { ConsoleRouter } from "./types";

/**
 * The query parameters the console acts on: a quick action, the open settings
 * section, and what Stripe's return said. Both reads are the layout's own,
 * lifted out whole and in order.
 */
export function useConsoleParams() {
  const quickParams = useOptionalLocalSearchParams<{ quickAction?: string | string[] }>();
  /*
    Settings rides in the query beside `?note=`, so Browse stays mounted under
    the scrim and the note keeps its address. Global rather than local params:
    this layout is above the `[slug]` route that owns them, and reading the
    local ones here returns nothing.
  */
  const settingsParams = useOptionalGlobalSearchParams<{
    settings?: string | string[];
    checkout?: string | string[];
    connect?: string | string[];
    map?: string | string[];
    trash?: string | string[];
    meetings?: string | string[];
    meeting?: string | string[];
    vault?: string | string[];
    tex?: string | string[];
    mail?: string | string[];
    org?: string | string[];
    change?: string | string[];
  }>();
  const openSettingsSection = settingsFromQuery(settingsParams.settings);
  // Opened plainly (`?settings=home`): the list, with the default section behind it.
  const openSettingsHome = settingsHomeFromQuery(settingsParams.settings);
  /*
    Where Stripe put them. `?checkout=done` says the payment page handed the
    browser back — which is a different fact from "the plan is active", because
    the webhook that decides that may not have landed yet. Read here with every
    other parameter this console acts on, and carried to the one panel that has
    anything to say about the gap. Anything we did not write is nothing.
  */
  const rawCheckout = settingsParams.checkout;
  const checkoutReturn = checkoutOutcomeFrom(
    Array.isArray(rawCheckout) ? rawCheckout[0] : rawCheckout,
  );
  // The guided agent setup, over whatever is open — see `AgentSetupOverlay`.
  const connectAgent = agentFromQuery(settingsParams.connect);
  const mapOpen = mapFromQuery(settingsParams.map);
  // The Trash page, drawn where a note would be — see `TrashPage`.
  const trashOpen = trashFromQuery(settingsParams.trash);
  // The right panel on Meetings — where `/meetings` sends a pointer layout.
  const meetingsOpen = meetingsPanelFromQuery(settingsParams.meetings);
  // A meeting, or the table of them, drawn where a note would be — see `meetingPage/`.
  const meetingAt = meetingFromQuery(settingsParams.meeting);
  // The vault: the rail's tab, or a phone's page (`vault/route.ts`). An old `?settings=vault` lands here too.
  const vaultOpen = vaultFromQuery(settingsParams.vault, settingsParams.settings);
  // The Mail page, drawn where a note would be — see `packages/mail/screens/page/MailPage.tsx`.
  const mailOpen = mailFromQuery(settingsParams.mail);
  // The Org chart page, drawn where a note would be — see `packages/organization/screens/page/OrgPage.tsx`.
  const orgOpen = orgFromQuery(settingsParams.org);
  // Tex: the rail's tab, or a phone's Tex page (`aside/texAsk.ts`).
  const texOpen = texFromQuery(settingsParams.tex);
  // `?change=username`: Profile opens on the new-username box (`changeUsernameLink.ts`).
  const changeUsername = changeUsernameFromQuery(settingsParams.change);
  return { quickParams, openSettingsSection, openSettingsHome, changeUsername, checkoutReturn, connectAgent, mapOpen, trashOpen, meetingsOpen, meetingAt, vaultOpen, mailOpen, orgOpen, texOpen };
}

/**
 * Which context the URL says you are in, applied — and the address a quick
 * note cleans itself back to. Lifted out of the console layout whole, so the
 * effect runs where it always ran.
 */
export function useContextRouteResolution({
  route,
  data,
  router,
  pathname,
  cleanUrls = false,
}: {
  route: ConsoleRoute;
  data: ConsoleData;
  router: ConsoleRouter;
  pathname: string;
  /** Clean URLs (SUPA-233): the settings address is written without the `@`. */
  cleanUrls?: boolean;
}): string {
  const query = useOptionalGlobalSearchParams<Record<string, string | string[]>>();
  const resolution = formerHandleRedirect({ route, contexts: data.contexts, query }) ?? settingsPathRedirect(route, cleanUrls) ?? resolveContextRoute({
    route,
    contexts: data.contexts,
    selectedContextId: data.selectedContextId,
    loading: data.loading,
    // `undefined` while the query is in flight, which reads as "nobody told
    // me" rather than "there are none" — so a slow list never sends an invited
    // person to the map before their invitation has arrived.
    invitations: data.invitations,
  });
  const cleanQuickNoteHref =
    resolution.action === "redirect" ? resolution.href : pathname;

  const { selectContext } = data;
  useEffect(() => {
    if (resolution.action === "select") selectContext(resolution.contextId);
    if (resolution.action === "redirect") router.replace(resolution.href);
    // `resolution` is derived and stable enough to compare by its parts; the
    // action and its payload are the only things that should retrigger this.
  }, [
    resolution.action,
    resolution.action === "select" ? resolution.contextId : null,
    resolution.action === "redirect" ? resolution.href : null,
    router,
    selectContext,
  ]);
  return cleanQuickNoteHref;
}

/**
 * `?quickAction=note`, acted on once. The ref is the layout's own, created
 * where it always was, so this hook adds nothing to the order the layout's
 * hooks run in.
 */
export function useQuickNoteAction({
  quickParams,
  handledQuickNote,
  data,
  cleanQuickNoteHref,
  router,
}: {
  quickParams: { quickAction?: string | string[] };
  handledQuickNote: { current: boolean };
  data: ConsoleData;
  cleanQuickNoteHref: string;
  router: ConsoleRouter;
}): void {
  useEffect(() => {
    if (
      quickParams.quickAction !== "note" ||
      handledQuickNote.current ||
      data.loading ||
      !data.files.canEdit
    ) return;
    handledQuickNote.current = true;
    // Remove the command from this history entry before acting on it, so a
    // remount or a trip back through history cannot replay it.
    router.replace(cleanQuickNoteHref);
    /*
      Makes the note rather than raising a prompt for its name. The whole point
      of a quick-note link is that it is one press from wherever somebody was,
      and a modal asking what to call a note nobody has written yet is the
      opposite of that. `untitled.ts` has the name it gets and how it loses it.
    */
    data.files.createUntitled(inboxFolder(data.files.listings), "note");
    // The list is the layout's, unchanged: `handledQuickNote` is its `useRef`,
    // stable by construction, which the rule cannot see through a parameter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    data.files,
    data.loading,
    cleanQuickNoteHref,
    quickParams.quickAction,
    router,
  ]);
}
