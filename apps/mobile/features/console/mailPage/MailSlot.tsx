/** The Mail page in the document slot (`?mail=1`), or null when it is closed, for `BrowseDocument`. */

import type { ReactNode } from "react";
import { View } from "react-native";
import { LoadingGroup } from "../../design/components/LoadingGroup";
import { useFlagOnceKnown } from "../../flags/useFlag";
import { AGENT_MAIL_APP_FLAG, AgentMailPage, type AgentMailPageProps } from "../agentMail/AgentMailPage";
import { MailPage } from "./MailPageEntry";
import { useMailRoute } from "./MailRouteContext";

/**
 * Drawn where a note would be, filling the slot as the map does: the tree stays beside it, and opening a
 * conversation's note leaves it, as choosing one in the tree does.
 */
export function useMailSlot(
  compact: boolean,
  select: (path: string) => void,
  page: Pick<AgentMailPageProps, "presence" | "folderLists"> = {},
): ReactNode | null {
  const route = useMailRoute();
  // The new Agent Mail page for a person with its flag (`agentMail/AgentMailPage.tsx`); a fixture draws the older one.
  const agentMail = useFlagOnceKnown(AGENT_MAIL_APP_FLAG);
  if (!route?.open) return null;
  // Not known yet: an empty slot for a moment, never the older page and its slow read on the way to the new one.
  if (agentMail === undefined && route.fixture === undefined) return <View testID="mail-slot-waiting" />;
  const leave = (path: string) => {
    route.closeMail();
    select(path);
  };
  if (agentMail && route.fixture === undefined) {
    return (
      <LoadingGroup>
        <AgentMailPage route={route} compact={compact} onOpen={leave} onClose={route.closeMail} {...page} />
      </LoadingGroup>
    );
  }
  return (
    <MailPage
      route={route}
      compact={compact}
      onOpen={leave}
      onClose={route.closeMail}
      {...(route.fixture === undefined ? {} : { fixture: route.fixture })}
    />
  );
}
