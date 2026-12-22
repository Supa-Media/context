/** Agent Mail over the live workspace, loaded the first time the page opens (`../AgentMailPage.tsx`). */

import type { AgentMailPageProps } from "../AgentMailPage";
import { MailApp } from "../MailApp";
import { useLivePorts } from "./useLivePorts";

export function LiveAgentMail({ route, onOpen, onClose, presence, folderLists }: AgentMailPageProps) {
  const ports = useLivePorts({ route, presence, folderLists, onOpen });
  // Another workspace is another mailbox: nothing open or half written carries over.
  return <MailApp key={route.workspaceId} ports={ports} onBack={onClose} />;
}
