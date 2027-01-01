import { createContext, useMemo, useContext } from "react";
import { useAction, useConvex } from "convex/react";
import { useAuthToken } from "@convex-dev/auth/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { sessionOfToken } from "../auth/sessionOfToken";
import { ConsoleGrantCache, type ConsoleGrant, type GrantRefresh } from "./consoleGrantCache";
import { noteReaderHandoff } from "../console/files/noteReaderHandoff";
import { mailAhead } from "../console/appDoors/mail/ahead";

const sessions = new WeakMap<object, { session: string | null; cache: ConsoleGrantCache; socketScope: object }>();

/** Cache identity for hosts using another Convex auth transport, including the
 * local browser fixture. This cannot authorize minting: the client/server do. */
export const ConsoleGrantSessionContext = createContext<string | null | undefined>(undefined);

type Mint = ((args: { workspaceId: Id<"workspaces"> }, refresh?: GrantRefresh) => Promise<ConsoleGrant>) & {
  /** Opaque identity shared across hooks in this sign-in. Never a credential. */
  socketScope?: object | null;
};

/**
 * Signing in as somebody else, or again, discards the cache; credentials never enter persistent storage. The cache is
 * kept by the sign-in session's id rather than by the auth token itself: that token is renewed when it is near its end,
 * as a page opens or later, and keeping by it minted a second grant for every workspace each time.
 */
export function useConsoleGrant(): Mint {
  const client = useConvex();
  const authToken = useAuthToken();
  const hostSession = useContext(ConsoleGrantSessionContext);
  const session = hostSession === undefined ? (sessionOfToken(authToken) ?? authToken) : hostSession;
  const mint = useAction(api.functions.agentGrant.mintConsoleGrant);
  let entry = sessions.get(client);
  if (!entry || entry.session !== session) {
    // This distinguishes app instances, not authority; only the server's opaque
    // bearer authorizes access. The fallback also works in native runtimes.
    // The note reader's instance when it minted for one, so this console's first mint replaces that token.
    const instanceId = noteReaderHandoff().instanceId() ?? mailAhead().instanceId() ?? globalThis.crypto?.randomUUID?.() ??
      `console-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    entry?.cache.forget();
    entry = { session, socketScope: {}, cache: new ConsoleGrantCache(instanceId) };
    // A clientless console (no Convex client yet) keeps nothing, and its minter refuses below.
    if (client) sessions.set(client, entry);
  }
  const { cache, socketScope } = entry;
  return useMemo(() => Object.assign(({ workspaceId }: { workspaceId: Id<"workspaces"> }, refresh: GrantRefresh = false) => {
    if (!session || sessions.get(client)?.cache !== cache) return Promise.reject(new Error("Not authenticated"));
    // The grant the note reader minted before the app booted, held instead of minting again (memory only).
    const handed = noteReaderHandoff().takeGrant(workspaceId);
    if (handed !== null) cache.seed(workspaceId, handed.grant);
    // The one Agent Mail's early start asked for, arrived or still on its way: a second would cancel it.
    return cache.get(workspaceId, async () => (await mailAhead().grant(workspaceId, session)) ?? mint({ workspaceId, consoleInstanceId: cache.instanceId }), refresh);
  }, { socketScope: session && client ? socketScope : null }), [cache, client, mint, session, socketScope]);
}
