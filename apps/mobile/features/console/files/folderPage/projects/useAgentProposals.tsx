/**
 * The Projects List's pending agent proposals (`agentProposals.ts`), read from the gateway's `POST /files/proposals`
 * with the console grant. On for everyone (`projects.agent-proposals` launched 2026-12-07).
 *
 * The list is read when the page opens, every minute while it is open, and after each answer. Answering goes to the
 * same route; the write an Approve makes is the caller's, through the page's own planning and undo, and comes first:
 * it is checked still pending, written, then marked approved (Bug Basher, 2026-12-06), so a write that fails never
 * leaves a proposal marked approved on a note that did not change.
 *
 * The grant can only be minted under a Convex client, which a fixture has none of, so the network side is a small
 * component (`ProposalsLink`) the page mounts only under a Convex client, as the flag read did before the launch; it
 * hands its client up. The e2e fixture hands
 * one of its own instead (`proposalsLook.fixture`), on invented proposals.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useConvex, type ConvexReactClient } from "convex/react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../../../meetings/gateway";
import { MCP_ENDPOINT } from "../../../placeholderData";
import { sendGatewayOp } from "../../objectFileOps";
import { proposalsOf, settleAnswerOf, type AgentProposal, type SettleAnswer } from "./agentProposals";

const PROPOSALS_ROUTE = "/files/proposals";
const READ_EVERY_MS = 60_000;

/** What reads and answers proposals: the gateway's route, or the fixture's own. */
export interface ProposalsClient {
  /** The pending proposals under a folder; null when they could not be read. */
  readonly list: (folder: string) => Promise<AgentProposal[] | null>;
  readonly settle: (id: string, action: "approve" | "decline", reason: string | null) => Promise<SettleAnswer>;
}

/** Turns proposals on where no flag can be read: the e2e fixture's client. Null everywhere else. */
export const proposalsLook: { fixture: ProposalsClient | null } = { fixture: null };

export interface ProposalsView {
  readonly proposals: readonly AgentProposal[];
  /**
   * The proposal as it is now, read fresh: false when it no longer waits (answered, withdrawn or past its expiry),
   * null when that could not be read. A newer proposal for the field keeps the id, so its value may have changed.
   */
  readonly stillPending: (proposal: AgentProposal) => Promise<AgentProposal | false | null>;
  readonly settle: (proposal: AgentProposal, action: "approve" | "decline", reason: string | null) => Promise<SettleAnswer>;
}

/**
 * The page's proposals: `view` is null with `enabled` false (a page that is not the Projects List:
 * nothing is drawn or read), and `link` is the element the page mounts to reach the gateway (null where nothing
 * needs mounting).
 */
export function useAgentProposals(
  workspaceId: string | null,
  folder: string,
  enabled: boolean,
  slug: string | null = null,
): { view: ProposalsView | null; link: ReactNode } {
  // Only under a Convex client can the grant be minted; a render test's tree, or one with a stand-in, has none.
  const convex = useConvex() as ConvexReactClient | undefined;
  const connected = typeof convex?.watchQuery === "function";
  const fixture = enabled ? proposalsLook.fixture : null;
  const [linked, setLinked] = useState<ProposalsClient | null>(null);
  const client = enabled ? (fixture ?? (connected ? linked : null)) : null;
  const [proposals, setProposals] = useState<readonly AgentProposal[]>([]);
  const [held, setHeld] = useState<{ folder: string } | null>(null);

  const read = useCallback(async () => {
    if (client === null) return;
    const found = await client.list(folder);
    // A read that failed keeps what was shown, rather than wiping every row's ask on one bad answer.
    if (found !== null) {
      setProposals(found);
      setHeld({ folder });
    }
  }, [client, folder]);

  useEffect(() => {
    if (client === null) return;
    void read();
    const every = setInterval(() => void read(), READ_EVERY_MS);
    return () => clearInterval(every);
  }, [client, read]);

  const settle = useCallback(
    async (proposal: AgentProposal, action: "approve" | "decline", reason: string | null): Promise<SettleAnswer> => {
      if (client === null) return { ok: false, why: "failed" };
      const answer = await client.settle(proposal.id, action, reason);
      // Answered here or already answered elsewhere: either way it is no longer waiting on this row.
      if (answer.ok || answer.why === "answered" || answer.why === "gone") setProposals((current) => current.filter((each) => each.id !== proposal.id));
      void read();
      return answer;
    },
    [client, read],
  );

  const stillPending = useCallback(
    async (proposal: AgentProposal): Promise<AgentProposal | false | null> => {
      if (client === null) return null;
      const found = await client.list(folder);
      if (found === null) return null;
      setProposals(found);
      setHeld({ folder });
      const now = Date.now();
      return found.find((each) => each.id === proposal.id && (each.expiresAt === null || each.expiresAt > now)) ?? false;
    },
    [client, folder],
  );

  const view = useMemo<ProposalsView | null>(
    () => (client === null ? null : { proposals: held?.folder === folder ? proposals : [], stillPending, settle }),
    [client, held, folder, proposals, stillPending, settle],
  );
  const link = enabled && fixture === null && connected && workspaceId !== null ? <ProposalsLink workspaceId={workspaceId} slug={slug} onClient={setLinked} /> : null;
  return { view, link };
}

/** Mints the console grant for the workspace and hands up a client on the gateway's route. Draws nothing. */
function ProposalsLink({ workspaceId, slug, onClient }: { workspaceId: string; slug: string | null; onClient: (client: ProposalsClient | null) => void }) {
  const mintGrant = useConsoleGrant();
  useEffect(() => {
    const target = {
      workspaceId,
      origin: gatewayOriginFrom(MCP_ENDPOINT),
      slug,
      mint: (rejected?: string) =>
        mintGrant({ workspaceId: workspaceId as Id<"workspaces"> }, rejected === undefined ? false : { rejected }).then((grant) => grant.accessToken),
    };
    onClient({
      list: async (folder) => {
        const answer = await sendGatewayOp(target, PROPOSALS_ROUTE, { folder });
        return answer?.status === 200 ? proposalsOf(answer.body) : null;
      },
      settle: async (id, action, reason) => {
        const answer = await sendGatewayOp(target, PROPOSALS_ROUTE, { id, action, ...(reason === null || reason === "" ? {} : { reason }) });
        return settleAnswerOf(answer?.status ?? null, answer?.body ?? null);
      },
    });
    return () => onClient(null);
  }, [workspaceId, slug, mintGrant, onClient]);
  return null;
}
