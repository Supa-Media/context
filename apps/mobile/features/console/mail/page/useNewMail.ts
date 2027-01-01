/** How much new mail the rail's Mail button marks, from whichever mail page this person has. */

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { useFlagOnceKnown } from "../../../flags/useFlag";
import { AGENT_MAIL_APP_FLAG } from "../app/AgentMailPage";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { MailRoute } from "./MailRouteContext";
import { askUnread, unreadOf, UNREAD_ASK, UNREAD_FIRST_MS, UNREAD_TICK_MS } from "./unreadMail";
import { useConversations } from "./useConversations";
import { askMailGatewayFor, mailNotesUrl } from "./useMailNotes";

const hidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/**
 * The new page's count, asked for while the page is closed and the tab is in front. Open, the page reads the same list
 * itself and the button has no dot, so nothing is asked.
 */
function useUnreadMail(route: MailRoute | undefined): number {
  const workspaceId = route?.workspaceId ?? null;
  const closed = route !== undefined && !route.open;
  const mint = useConsoleGrant();
  const grant = useRef(mint);
  grant.current = mint;
  const subscribe = useCallback(
    (listener: () => void) => {
      if (workspaceId === null) return () => {};
      const { listeners } = unreadOf(workspaceId);
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    [workspaceId],
  );
  const read = useCallback(() => (workspaceId === null ? 0 : unreadOf(workspaceId).count), [workspaceId]);
  const count = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    const url = mailNotesUrl(MCP_ENDPOINT);
    if (workspaceId === null || !closed || url === null) return;
    const token = async (refresh: false | { rejected: string }) => (await grant.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken;
    const ask = () => {
      if (!hidden()) void askUnread(workspaceId, () => askMailGatewayFor({ url, token, body: UNREAD_ASK }));
    };
    const first = setTimeout(ask, UNREAD_FIRST_MS);
    const timer = setInterval(ask, UNREAD_TICK_MS);
    const page = typeof document === "undefined" ? null : document;
    page?.addEventListener("visibilitychange", ask);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      page?.removeEventListener("visibilitychange", ask);
    };
  }, [workspaceId, closed]);
  return count;
}

export function useNewMail(route: MailRoute): number {
  const flagged = useFlagOnceKnown(AGENT_MAIL_APP_FLAG);
  // A fixture draws the older page. Until the flag is known neither is asked: the older page's read is a slow one.
  const older = route.fixture !== undefined || flagged === false;
  const { fresh } = useConversations(older ? route : undefined);
  const unread = useUnreadMail(!older && flagged === true ? route : undefined);
  return older ? fresh : unread;
}
