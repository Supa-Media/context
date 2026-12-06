/**
 * Agent proposals in a whole-workspace Download as folders: every held change to a project's rank, owner, status
 * or area the person can see, waiting or answered, as one JSON file (non-negotiable #1: the workspace's own data
 * leaves with it; `docs/decisions/gateway-protocol/agent-proposals.md`).
 *
 * The gateway keeps them under `.context/proposals/fields/` in the workspace's bucket, which the notes list never
 * names (plumbing), so they are read from the app's door (`POST /files/proposals` with `{ export: true }`) instead.
 */

import type { ZipEntry } from "./zip";

/** Where the archive keeps them: beside the other data Context keeps, never in one of the person's folders. */
export const PROPOSALS_PATH = ".context/proposals/fields.json";

export interface ProposalsOutcome {
  entries: ZipEntry[];
  /** True when they could not be read, so none is in the archive and the download says so. */
  short: boolean;
}

/** `read` answers the door's body (`{ proposals: [...] }`), or `null` when the door could not be reached. */
export async function collectProposals(read: () => Promise<unknown>): Promise<ProposalsOutcome> {
  let answer: unknown;
  try {
    answer = await read();
  } catch {
    return { entries: [], short: true };
  }
  const proposals = answer !== null && typeof answer === "object" ? (answer as { proposals?: unknown }).proposals : undefined;
  if (!Array.isArray(proposals)) return { entries: [], short: true };
  if (proposals.length === 0) return { entries: [], short: false };
  const text = `${JSON.stringify({ proposals }, null, 2)}\n`;
  return { entries: [{ path: PROPOSALS_PATH, bytes: new TextEncoder().encode(text) }], short: false };
}
