/**
 * Invented agent proposals for `/e2e-fixture?screen=projects&redesign=1&proposals=1`: the Projects List's
 * "Lint Bot proposes rank 1 · Approve · Decline" on the redesign's own folder (`projectsStore.ts`), answered in
 * memory. Fake names and paths only (Urkel, 2026-12-06).
 */

import type { AgentProposal } from "../../console/files/folderPage/projects/agentProposals";
import type { ProposalsClient } from "../../console/files/folderPage/projects/useAgentProposals";
import { PROJECTS } from "./projectsStore";

const DAY = 24 * 60 * 60 * 1000;

export function fixtureProposals(): AgentProposal[] {
  const expiresAt = Date.now() + 13 * DAY;
  return [
    { id: "p_fixture00001", path: `${PROJECTS}/lint-pass.md`, field: "priority", value: "1", from: "3", by: "Lint Bot", expiresAt },
    { id: "p_fixture00002", path: `${PROJECTS}/newsletter/overview.md`, field: "status", value: "done", from: "in progress", by: "Mail Bot", expiresAt },
    { id: "p_fixture00003", path: `${PROJECTS}/newsletter/overview.md`, field: "owner", value: "@bo", from: "Mail Bot", by: "Mail Bot", expiresAt },
  ];
}

/** An in-memory client: lists what is left, and settles each once (a second answer is "already answered"). */
export function fixtureProposalsClient(): ProposalsClient {
  let pending = fixtureProposals();
  return {
    list: async () => pending,
    settle: async (id, action) => {
      if (!pending.some((each) => each.id === id)) return { ok: false, why: "answered" };
      pending = pending.filter((each) => each.id !== id);
      return { ok: true, mailed: action === "decline" };
    },
  };
}
