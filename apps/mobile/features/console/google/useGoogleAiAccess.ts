import { useQuery } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { listWords, SERVICE_TITLES } from "./googleStatus";

/**
 * Accounts the person can allow AI access for, by connection
 * (functions/googleClientsAccess.ts): `available` once the agent client is
 * set up and before AI is switched onto it (an optional, per-account move),
 * `needed` after the switch, when AI lacks part or all of the account
 * without it.
 */
export type GoogleAiAsk = "available" | "needed";

/** A product AI's consent leaves out, and whether AI can still read it (Calendar without its write scope). */
export type GoogleAiMissing = { product: "gmail" | "calendar" | "chat"; reads: boolean };

export type GoogleAiRow = { ask: GoogleAiAsk; missing: readonly GoogleAiMissing[] };

export function useGoogleAiAccess(workspaceId: string): ReadonlyMap<string, GoogleAiRow> {
  const rows = useQuery(api.functions.googleClientsAccess.myGoogleAiAccess, {
    workspaceId: workspaceId as Id<"workspaces">,
  });
  const asks = new Map<string, GoogleAiRow>();
  if (!Array.isArray(rows)) return asks;
  for (const row of rows) {
    if (row.aiAccess === "available" || row.aiAccess === "needed") {
      asks.set(row.connectionId as string, { ask: row.aiAccess, missing: Array.isArray(row.missing) ? row.missing : [] });
    }
  }
  return asks;
}

/**
 * What the row says AI cannot do until the person allows it, product by
 * product: a partial consent names only what it leaves out, since AI already
 * reads the rest (Dev, 2026-12-01: an account AI was reading said
 * it could not).
 */
export function aiMissingSentence(missing: readonly GoogleAiMissing[]): string {
  if (missing.length === 0) return "Your AI can't read it until you allow it.";
  const unread = missing.filter((one) => !one.reads).map((one) => SERVICE_TITLES[one.product]);
  const unchanged = missing.filter((one) => one.reads).map((one) => SERVICE_TITLES[one.product]);
  const parts = [
    ...(unread.length > 0 ? [`read ${listWords(unread)}`] : []),
    ...(unchanged.length > 0 ? [`make changes in ${listWords(unchanged)}`] : []),
  ];
  return `Your AI can't ${parts.join(" or ")} until you allow it.`;
}
