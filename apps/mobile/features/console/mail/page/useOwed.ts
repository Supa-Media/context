/**
 * The Owed tab's data (`owedInbox.ts`): `project_authority { action: "owed" }` through the app's door
 * (`/@<slug>/files/project-authority`), the same action an agent calls over MCP, and "On it" as its `claim`. A workspace
 * where the door is not offered, or answers with no inbox, leaves the tab out (`served` false), never an error on screen.
 */

import type { Id } from "@context/convex/_generated/dataModel";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import { requestAuthority, type Request } from "../../organization/settings/projectAuthority";
import { owedFrom, type Owed } from "./owedInbox";

/** How often an open Owed tab asks again: a claim lapses and new asks arrive without a push. */
export const OWED_REFRESH_MS = 60_000;

export type OwedState = { readonly status: "loading" } | { readonly status: "unserved" } | { readonly status: "ready"; readonly owed: Owed };

/** Asks the door; the fixture passes its own. */
export type OwedAsk = (request: Request) => Promise<unknown>;

export function useOwedAsk(workspaceId: string | null, slug: string | undefined): OwedAsk | null {
  const mint = useConsoleGrant();
  const latest = useRef(mint);
  latest.current = mint;
  const [ask, setAsk] = useState<OwedAsk | null>(null);
  useEffect(() => {
    if (workspaceId === null || slug === undefined) return setAsk(null);
    const url = `${new URL(MCP_ENDPOINT).origin}/@${encodeURIComponent(slug)}/files/project-authority`;
    setAsk(() => (request: Request) =>
      requestAuthority({ url, workspaceId, request, token: async (refresh) => (await latest.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken }),
    );
  }, [workspaceId, slug]);
  return ask;
}

/** Same read for the Owed list and the formal decision pane opened directly from Agent Mail. */
export function readOwed(ask: OwedAsk) {
  return ask({ action: "owed" });
}

export function useOwed(ask: OwedAsk | null, active: boolean): { state: OwedState; refresh: () => void; claim: (id: string) => Promise<string | null> } {
  const [state, setState] = useState<OwedState>({ status: "loading" });
  const [round, setRound] = useState(0);
  const live = useRef(0);
  useEffect(() => {
    if (ask === null) return setState({ status: "unserved" });
    const mine = ++live.current;
    readOwed(ask)
      .then((body) => {
        if (mine !== live.current) return;
        const owed = owedFrom(body);
        setState(owed === null ? { status: "unserved" } : { status: "ready", owed });
      })
      .catch(() => mine === live.current && setState((now) => (now.status === "ready" ? now : { status: "unserved" })));
  }, [ask, round]);
  // Asked again while the tab is open.
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setRound((n) => n + 1), OWED_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active]);
  const refresh = useCallback(() => setRound((n) => n + 1), []);
  const claim = useCallback(
    async (id: string): Promise<string | null> => {
      if (ask === null) return "This workspace can't take that yet.";
      try {
        await ask({ action: "claim", id });
        setRound((n) => n + 1);
        return null;
      } catch {
        return "That didn't go through. Refresh and try again.";
      }
    },
    [ask],
  );
  return { state, refresh, claim };
}
