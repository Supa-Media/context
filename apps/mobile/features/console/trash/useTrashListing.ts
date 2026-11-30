import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { useFlag } from "../../flags/useFlag";
import { gatewayOriginFrom } from "../../meetings/gateway";
import { MCP_ENDPOINT } from "../placeholderData";
import { TRASH_LIST_FLAG, trashListThroughGateway, type TrashListAnswer, type TrashListing } from "./gatewayTrashList";

/** How often the gateway is asked again while the Trash page is open. */
export const TRASH_LIST_POLL_MS = 60_000;

/**
 * The Trash page's listing. Flag off, it is `trash.listTrash` with `{ workspaceId }`, exactly as before, and the
 * gateway is never asked. Flag on, the gateway's list is the listing and Convex is skipped; a fallback answer (see
 * `gatewayTrashList.ts`) switches that workspace to `trash.listTrash` for the rest of this mount; a refusal shows no
 * list (`refused`) and does not reach Convex.
 *
 * The gateway is asked once per workspace and again every minute while mounted. An answer that arrives after the
 * page unmounts or moves to another workspace is dropped.
 */
export function useTrashListing(workspaceId: string): { listing: TrashListing | undefined; refused: boolean } {
  const on = useFlag(TRASH_LIST_FLAG);
  // Held in a ref so the asks follow the workspace and the gateway, not the identity of the grant function handed back.
  const mintGrant = useConsoleGrant();
  const mint = useRef(mintGrant);
  mint.current = mintGrant;
  const origin = gatewayOriginFrom(MCP_ENDPOINT);
  const [answers, setAnswers] = useState<Record<string, TrashListAnswer>>({});
  // Workspaces the gateway has said are not its to answer: asked no more while this page is mounted.
  const fellBack = useRef(new Set<string>());

  useEffect(() => {
    if (!on) return;
    let current = true;
    const target = {
      origin,
      slug: null,
      mint: (rejected?: string) =>
        mint
          .current({ workspaceId: workspaceId as Id<"workspaces"> }, rejected === undefined ? false : { rejected })
          .then((grant) => grant.accessToken),
    };
    const ask = () => {
      if (fellBack.current.has(workspaceId)) return;
      void trashListThroughGateway(target).then((answer) => {
        if (!current) return;
        if (answer.kind === "fallback") fellBack.current.add(workspaceId);
        setAnswers((prev) => ({ ...prev, [workspaceId]: answer }));
      });
    };
    ask();
    const timer = setInterval(ask, TRASH_LIST_POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [on, workspaceId, origin]);

  const answer = answers[workspaceId];
  const convexLive = !on || answer?.kind === "fallback";
  const convex = useQuery(api.functions.trash.listTrash, convexLive ? { workspaceId: workspaceId as Id<"workspaces"> } : "skip");

  if (!on) return { listing: convex, refused: false };
  if (answer?.kind === "listed") return { listing: answer.listing, refused: false };
  if (answer?.kind === "refused") return { listing: undefined, refused: true };
  if (answer?.kind === "fallback") return { listing: convex, refused: false };
  return { listing: undefined, refused: false };
}
