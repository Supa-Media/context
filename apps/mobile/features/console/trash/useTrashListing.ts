import { useEffect, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../meetings/gateway";
import { MCP_ENDPOINT } from "../placeholderData";
import { trashListThroughGateway, type TrashListAnswer, type TrashListing } from "./gatewayTrashList";

/** How often the gateway is asked again while the Trash page is open. */
export const TRASH_LIST_POLL_MS = 60_000;

/**
 * The Trash page's listing: the workspace object's list, through the gateway. It is the only list. With none on screen
 * yet, an ask that reaches nobody reads as refused, and the next ask can still bring it; one already on screen stays.
 *
 * The gateway is asked once per workspace and again every minute while mounted. An answer that arrives after the
 * page unmounts or moves to another workspace is dropped.
 */
export function useTrashListing(workspaceId: string): { listing: TrashListing | undefined; refused: boolean } {
  // Held in a ref so the asks follow the workspace and the gateway, not the identity of the grant function handed back.
  const mintGrant = useConsoleGrant();
  const mint = useRef(mintGrant);
  mint.current = mintGrant;
  const origin = gatewayOriginFrom(MCP_ENDPOINT);
  const [answers, setAnswers] = useState<Record<string, TrashListAnswer>>({});

  useEffect(() => {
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
      void trashListThroughGateway(target).then((answer) => {
        if (!current) return;
        setAnswers((prev) => (answer.kind === "unreached" && prev[workspaceId]?.kind === "listed" ? prev : { ...prev, [workspaceId]: answer }));
      });
    };
    ask();
    const timer = setInterval(ask, TRASH_LIST_POLL_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [workspaceId, origin]);

  const answer = answers[workspaceId];
  if (answer?.kind === "listed") return { listing: answer.listing, refused: false };
  return { listing: undefined, refused: answer !== undefined };
}
