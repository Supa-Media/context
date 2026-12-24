/** Agent Mail over the live workspace, loaded the first time the page opens (`../AgentMailPage.tsx`). */

import { useEffect } from "react";
import { forgetUnread } from "../../mailPage/unreadMail";
import type { AgentMailPageProps } from "../AgentMailPage";
import { MailApp } from "../MailApp";
import { useLivePorts } from "./useLivePorts";

export function LiveAgentMail({ route, onOpen, onClose, presence, folderLists }: AgentMailPageProps) {
  const ports = useLivePorts({ route, presence, folderLists, onOpen });
  // What the rail's dot knew is old once the page has been open: it asks again when the page closes.
  const { workspaceId } = route;
  useEffect(() => {
    forgetUnread(workspaceId);
    return () => forgetUnread(workspaceId);
  }, [workspaceId]);
  // Another workspace is another mailbox: nothing open or half written carries over.
  return <MailApp key={workspaceId} ports={ports} onBack={onClose} />;
}
