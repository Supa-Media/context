import type { Id } from "@context/convex/_generated/dataModel";
import { useRef } from "react";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import type { ConsoleGrant } from "../../../../agent/consoleGrantCache";

export type MapGateway = {
  /** The pass the whole console shares for this workspace; minted only when none is held. */
  mint(workspaceId: string): Promise<ConsoleGrant>;
  /** The JSON body of a successful answer, or `null` for any failure. */
  fetchJson(url: string, token: string): Promise<unknown | null>;
};

type Mint = ReturnType<typeof useConsoleGrant>;

/**
 * How the map asks a workspace's gateway: with the console's own pass.
 *
 * The map used to mint for itself, without saying which console instance it
 * was. That spent one of the person's hourly passes (`CONSOLE_MINT_LIMIT`) for
 * every workspace each time a range was picked, and each of those mints
 * revoked the last one made that way, so the live map's own pass stopped
 * working and its faces stood still until that pass ran out.
 *
 * A pass the gateway refuses is replaced once and the ask made again. Every
 * other failure is `null`, as before: a quieter map until the next ask.
 */
export function createMapGateway(mint: () => Mint, ask: typeof fetch = (...args) => fetch(...args)): MapGateway {
  /** Which workspace a pass was for: the ask carries only the pass. */
  const workspaceOf = new Map<string, string>();
  const take = async (workspaceId: string, rejected?: string): Promise<ConsoleGrant> => {
    const grant = await mint()({ workspaceId: workspaceId as Id<"workspaces"> }, rejected === undefined ? false : { rejected });
    if (rejected !== undefined) workspaceOf.delete(rejected);
    workspaceOf.set(grant.accessToken, workspaceId);
    return grant;
  };
  const get = (url: string, token: string) => ask(url, { headers: { authorization: `Bearer ${token}` } });
  return {
    mint: (workspaceId) => take(workspaceId),
    async fetchJson(url, token) {
      let response = await get(url, token);
      const workspaceId = workspaceOf.get(token);
      if (response.status === 401 && workspaceId !== undefined) {
        response = await get(url, (await take(workspaceId, token)).accessToken);
      }
      return response.ok ? ((await response.json()) as unknown) : null;
    },
  };
}

export function useMapGateway(): MapGateway {
  const mint = useConsoleGrant();
  const latest = useRef(mint);
  latest.current = mint;
  const gateway = useRef<MapGateway | null>(null);
  gateway.current ??= createMapGateway(() => latest.current);
  return gateway.current;
}
