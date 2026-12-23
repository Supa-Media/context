/** Whether the Agent Mail page is open and drawn by this app, which then fills the window (`AppFrame`'s `wholePage`). */

import { useFlagWhereConnected } from "../../flags/useFlag";
import type { MailRoute } from "../mailPage/MailRouteContext";
import { AGENT_MAIL_APP_FLAG } from "./AgentMailPage";

/** On Agent Mail, how long the approvals of other workspaces wait, so a reload mints one grant and not one for each. */
export const MAIL_OTHER_APPROVALS_MS = 20_000;

export function useMailFillsWindow(route: MailRoute | undefined): boolean {
  const on = useFlagWhereConnected(AGENT_MAIL_APP_FLAG);
  return on && route?.open === true && route.fixture === undefined;
}
