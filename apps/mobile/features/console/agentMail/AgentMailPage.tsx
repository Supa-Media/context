/**
 * Agent Mail as a full-page app (SUPA-290, on the rows of SUPA-292): where the new page lands.
 *
 * `mailPage/MailSlot.tsx` draws this in the document slot for a person with the `mail.agent-mail-app` flag. Until
 * the new page is here it draws the older one unchanged, so the flag changes nothing yet.
 */

import { MailPage } from "../mailPage/MailPage";
import type { MailRoute } from "../mailPage/MailRouteContext";

/** The flag that opens this page in place of the older mail page (`flags.cjs`). */
export const AGENT_MAIL_APP_FLAG = "mail.agent-mail-app";

export type AgentMailPageProps = {
  route: MailRoute;
  compact: boolean;
  /** Open a note in the document slot, leaving the page. */
  onOpen: (path: string) => void;
  onClose: () => void;
};

export function AgentMailPage(props: AgentMailPageProps) {
  return <MailPage {...props} />;
}
