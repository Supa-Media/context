import { useCallback } from "react";
import { useMailRoute } from "../mail/page/MailRouteContext";
import { stopWaitingForMail } from "../mail/page/openWhenHere";
import { useMeetingRoute } from "../meetingPage/MeetingRouteContext";
import { useMapRoute } from "../map/live/MapRouteContext";
import { useOrgRoute } from "../organization/page/OrgRouteContext";
import { useTrashRoute } from "../trash/TrashRouteContext";

/** The full pages drawn where a note would be, each closable on its own. */
export interface FullPages {
  mail?: { open: boolean; closeMail(): void };
  map?: { open: boolean; closeMap(): void };
  meeting?: { at: string | null; closeMeeting(): void };
  org?: { open: boolean; closeOrg(): void };
  trash?: { open: boolean; closeTrash(): void };
}

/**
 * Close whichever full page is open (Agent Mail, the map, the org chart, the trash, a meeting), so what was chosen in the tree shows.
 *
 * Choosing a *different* row already left them (`useLeaveMapOnOpen`, `useConsoleMailRoute`), because the selection
 * moved. Choosing the row already selected did nothing: the selection stayed put, so the page stayed over it (Dev,
 * 2026-11-26, with "bots" selected under Agent Mail: "when people click on the left it clears the full page"). A
 * click on the tree is the signal, not a change of selection.
 */
export function leaveFullPages(pages: FullPages): void {
  // Mail pressed and still waited for is left as well: the row pressed after it is the later choice.
  stopWaitingForMail();
  if (pages.mail?.open) pages.mail.closeMail();
  if (pages.map?.open) pages.map.closeMap();
  if (pages.meeting != null && pages.meeting.at !== null) pages.meeting.closeMeeting();
  if (pages.org?.open) pages.org.closeOrg();
  if (pages.trash?.open) pages.trash.closeTrash();
}

/** `leaveFullPages` over the routes the console provides; a no-op outside it. */
export function useLeaveFullPages(): () => void {
  const mail = useMailRoute();
  const map = useMapRoute();
  const trash = useTrashRoute();
  const org = useOrgRoute();
  const meeting = useMeetingRoute();
  return useCallback(() => leaveFullPages({ mail, map, trash, org, meeting }), [mail, map, trash, org, meeting]);
}
