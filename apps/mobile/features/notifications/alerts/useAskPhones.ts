import { useMemo } from "react";
import { api } from "@context/convex/_generated/api";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { askMailGatewayFor } from "../../console/mail/page/useMailNotes";
import { MCP_ENDPOINT } from "../../console/placeholderData";
import { gatewayOriginFrom } from "../../meetings/gateway";
import { ownPersonalWorkspace } from "../../onboarding/resume";
import type { AskPhones } from "./phoneAlerts";
import { useQueryWhileSignedIn } from "../../console/useQueryWhileSignedIn";

const WAIT_MS = 10_000;

/**
 * `POST /files/phones` as the person signed in, or null until their workspaces are here. Whose phone it is comes from
 * the token's sign-in, so which of their workspaces the token was made for changes nothing.
 */
export function useAskPhones(waitMs = WAIT_MS): AskPhones | null {
  const rows = useQueryWhileSignedIn(api.functions.workspaces.listMyWorkspaces, {});
  const grant = useConsoleGrant();
  const workspaceId = (ownPersonalWorkspace(rows) ?? rows?.[0])?.workspaceId;
  const origin = gatewayOriginFrom(MCP_ENDPOINT);
  return useMemo(() => {
    if (workspaceId === undefined || origin === null) return null;
    return (body) =>
      askMailGatewayFor({
        url: `${origin}/files/phones`,
        token: async (refresh) => (await grant({ workspaceId: workspaceId as Parameters<typeof grant>[0]["workspaceId"] }, refresh)).accessToken,
        body,
        timeoutMs: waitMs,
      });
  }, [grant, origin, waitMs, workspaceId]);
}
