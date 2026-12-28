import { organizationChart } from "@context/sdk";
import { postDataSync } from "../../files/data/dataSync";

export type Position = {
  id: string;
  title?: string;
  parent?: string | null;
  actor: string | null;
  kind: string;
  areas: string[];
  metrics?: string[];
};
export type AuthorityLink = {
  from: string;
  to: string;
  areas: string[];
  actions: string[];
  exclusions?: string[];
  source?: string;
  grantor?: string;
  expiresAt?: number | string | null;
};
export type Rule = { project: string; step: string; area: string; decision: string };
export type Chart = {
  positions: Position[];
  links: AuthorityLink[];
  rules: Rule[];
  authorizedHumans: Record<string, string[]>;
};
export type Organization = {
  chart: Chart | null;
  version: number;
  myPositions: string[];
  reviews?: Review[];
};
export type Review = {
  id: string;
  version: number;
  project: string;
  step: string;
  area: string;
  decision: string;
  status: string;
  reason?: string;
  nextHuman?: string;
  eligible: string[];
  approved: string[];
  delivery?: string;
  deadline?: number;
  subject?: string;
  owner?: string;
  evidence?: string;
  guidance?: { path: string; text: string };
  feedback?: { position: string; outcome: string; reason: string }[];
};
export type Confirmation = { version: number; position: string; outcome: "approve" | "decline" };
export type Vote = {
  id: string;
  expectedVersion: number;
  position: string;
  outcome: Confirmation["outcome"];
  reason: string;
};
export type Request =
  | ReturnType<typeof organizationChart.request>
  // The unified inbox (Agent Mail's Owed tab): what you and your team owe, and "On it" on one of yours.
  | { action: "owed" }
  | { action: "claim"; id: string }
  | { action: "read"; id: string }
  | { action: "retry"; id: string; expectedVersion: number }
  | ({ action: "vote" } & Vote)
  // A position review (SUPA-236): a vote on the revision read, with a key so a retry never votes twice.
  | { action: "vote"; id: string; position: string; revision: number; outcome: "approve" | "changes" | "decline"; key: string }
  | ({ action: "open" } & Rule)
  | { action: "configure"; chart: Chart; expectedVersion: number };

export const positionName = (position: Position) => position.title || position.id;

export function orderedPositions(positions: Position[]) {
  const visited = new Set<string>();
  const rows: { position: Position; depth: number }[] = [];
  const byParent = new Map<string | null | undefined, Position[]>();
  for (const position of positions) {
    const siblings = byParent.get(position.parent) ?? [];
    siblings.push(position);
    byParent.set(position.parent, siblings);
  }
  function visit(position: Position, depth: number) {
    if (visited.has(position.id)) return;
    visited.add(position.id);
    rows.push({ position, depth });
    for (const child of byParent.get(position.id) ?? []) visit(child, depth + 1);
  }
  const ids = new Set(positions.map((position) => position.id));
  for (const position of positions) if (!position.parent || !ids.has(position.parent)) visit(position, 0);
  for (const position of positions) visit(position, 0);
  return rows;
}

export function areaOwners(positions: Position[], area: string) {
  return positions.filter((position) => position.areas.includes(area));
}

export function approvalVote(
  review: Pick<Review, "id" | "version" | "eligible" | "approved">,
  confirmation: Confirmation,
  reason: string,
): Vote | null {
  if (
    confirmation.version !== review.version ||
    !review.eligible.includes(confirmation.position) ||
    review.approved.includes(confirmation.position)
  )
    return null;
  return {
    id: review.id,
    expectedVersion: review.version,
    position: confirmation.position,
    outcome: confirmation.outcome,
    reason: reason.trim(),
  };
}

/** How long one project-authority call may take before the console gives up on it. */
export const AUTHORITY_TIMEOUT_MS = 90_000;

function chartInput({ action: _, ...input }: ReturnType<typeof organizationChart.request>) {
  return input;
}

export async function requestAuthority(
  options: Omit<Parameters<typeof postDataSync>[0], "payload"> & { workspaceId: string; request: Request },
) {
  const { workspaceId, request: input, ...transport } = options;
  const request = input.action === organizationChart.action ? organizationChart.request(chartInput(input)) : input;
  // The chart read walks every position and area note: on a busy workspace it has taken over 20 s, and the 30 s
  // default cut it off as "Couldn't reach the workspace" while the gateway was still answering.
  const answer = await postDataSync({ timeoutMs: AUTHORITY_TIMEOUT_MS, ...transport, payload: { workspaceId, ...request } });
  const body = answer?.body;
  if (answer === null) throw new Error("Couldn’t reach the workspace. Check your connection and try again.");
  if (answer.status === 403) throw new Error("Ask a workspace owner or eligible reviewer for access.");
  if (answer.status === 404) throw new Error("Project authority is unavailable in this workspace.");
  if (answer.status === 409)
    throw new Error("The workspace or review changed. Reload the current state before trying again.");
  if (answer.status !== 200 || !body)
    throw new Error("The workspace couldn’t complete this request. Check the current state and try again.");
  if (body.ok === false || typeof body.error === "string")
    throw new Error(
      "The workspace refused this change. Check the current state and your authority before trying again.",
    );
  return body;
}
