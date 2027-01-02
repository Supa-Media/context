/** Whether the Agent Mail page is open and drawn by this app, which then fills the window (`AppFrame`'s `wholePage`). */

import { useFlagWhereConnected } from "@context/mail/host/start";
import type { MailRoute } from "../page/MailRouteContext";
import { AGENT_MAIL_APP_FLAG } from "./AgentMailPage";

export function useMailFillsWindow(route: MailRoute | undefined): boolean {
  const on = useFlagWhereConnected(AGENT_MAIL_APP_FLAG);
  return on && route?.open === true && route.fixture === undefined;
}
