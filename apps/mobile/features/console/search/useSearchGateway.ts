import { useCallback } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import { appSearchUrl, searchEverywhereThroughGateway, type GatewayContext } from "./gatewaySearch";

/** The page and palette use the same app grant. Only the gateway receives
 * the query. The list of workspace names narrows what the grant can reach. */
export function useSearchGateway(currentSlug?: string | null) {
  const mintGrant = useConsoleGrant();
  return useCallback(
    async (query: string, contexts: readonly GatewayContext[], cursor?: string) => {
      const url = appSearchUrl(MCP_ENDPOINT);
      const grantFor = contexts.find((context) => context.slug === currentSlug) ?? contexts[0];
      if (url === null || grantFor === undefined) return null;
      return await searchEverywhereThroughGateway({
        url,
        token: async (refresh) =>
          (await mintGrant({ workspaceId: grantFor.workspaceId as Id<"workspaces"> }, refresh)).accessToken,
        query,
        contexts,
        ...(cursor === undefined ? {} : { cursor }),
        timeoutMs: 14_000,
      });
    },
    [mintGrant, currentSlug],
  );
}
