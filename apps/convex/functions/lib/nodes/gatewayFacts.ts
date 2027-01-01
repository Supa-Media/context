/**
 * `POST /gateway/tree/facts`: the three things about a workspace's tree the gateway still asks the control plane for.
 * Its listing, and every note's links, front matter, neighbors and folder jobs, are the workspace object's
 * answer alone (`apps/mcp/src/workspaceStore/facts.js`).
 *
 * The gateway secret gets the request in, the person's access token chooses the workspace and the clearance
 * (`gatewayClearance.ts`), and every refusal is `{ served: false }`; a reader whose workspace is not served yet is told
 * `{ served: false }`. Every path that comes back has passed `canSee` at that clearance, over the tree's own rules; the
 * gateway filters again with its own engine.
 *
 * - `ask: "chaos"`: the long notes and contact reviews the score needs beyond
 *   the keys, and the score a week ago for this reader's audience. With
 *   `today` from an owner reading privately (the only reader whose keys
 *   count both audiences), today's score is kept too. The extras are read from the workspace object
 *   (`objectFacts.ts`), unfiltered, and judged here; the history is the control plane's.
 * - `ask: "names"`: the note cap's count and, for a gateway from before 2027-01-01, which names are taken,
 *   unfiltered and so for a writer only (`gatewayNames.ts`).
 * - `ask: "forwarding"`: the forwarding ledger (`smallData.ledger`), oldest
 *   first, for this reader: an entry whose old path the reader may not see is
 *   left out, and one whose new path they may not see comes back with
 *   `to: null`, "moved out of sight", so a stale path they hold is never
 *   followed somewhere they cannot go and never named to them. A folder
 *   entry is judged by the folder rule a listing uses, a note's by `canSee`.
 *   Asked only where the object has not been handed the ledger.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { loadPrivacyState } from "../fileOps";
import { json } from "../gatewayAuth";
import { canSee } from "../privacy";
import { clearanceOf } from "../clearance";
import { folderVisibleAtScope } from "../fileOps/listing";
import { dayOf } from "./facts";
import { NO_BUCKET, servedNodesStore } from "./manifestStore";
import { namesFor } from "./gatewayNames";
import { objectChaosSource, objectFactRows } from "./objectFacts";
import { everyAccountNames } from "../workspaceObjects/rowNames";

const NOT_SERVED = { served: false } as const;

/** What a request may ask for. */
const ASKS = new Set(["chaos", "forwarding"]);

function totals(value: unknown): { all: number; team: number } | null {
  if (value === null || typeof value !== "object") return null;
  const { all, team } = value as Record<string, unknown>;
  if (typeof all !== "number" || typeof team !== "number" || !Number.isFinite(all) || !Number.isFinite(team)) return null;
  if (all < 0 || all > 100 || team < 0 || team > 100) return null;
  return { all, team };
}

export async function gatewayTreeFactsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  // A write's names and the cap's count, which only a writer may ask (`gatewayNames.ts`).
  if (body.ask === "names") return json(await namesFor(ctx, body));
  return json(await factsFor(ctx, body));
}

async function factsFor(ctx: ActionCtx, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const accessToken = typeof body.accessToken === "string" && body.accessToken !== "" ? body.accessToken : null;
  const expected = typeof body.expectedWorkspaceId === "string" ? body.expectedWorkspaceId : null;
  if (expected === null || !ASKS.has(body.ask as string)) return NOT_SERVED;
  if (accessToken === null) return NOT_SERVED;
  try {
    const reader = await ctx.runQuery(internal.functions.nodesGateway.readClearance, {
      hashedAccessToken: await hashToken(accessToken),
      expectedWorkspaceId: expected,
    });
    if (reader === null) return NOT_SERVED;
    const served = await servedNodesStore(ctx, reader.workspaceId, NO_BUCKET, reader.audience, "tree:facts");
    if (served === null) return NOT_SERVED;
    const state = await loadPrivacyState(served);
    if (state.invalid) return NOT_SERVED;
    // A pin reader (`lib/pinnedReaders.ts`) also holds what every account may open, which only the object says.
    const open = reader.audience === "guest" ? ((await everyAccountNames(ctx, reader.workspaceId)) ?? []) : [];
    const clearance = clearanceOf(reader.scope, [...reader.names, ...open]);
    const visible = (path: string) => canSee(path, reader.scope, state.rules, state.overrides, clearance.names);

    if (body.ask === "forwarding") {
      // A workspace whose ledger has not been imported yet starts that; it answers from what Convex holds. A
      // workspace object that did not answer this ask is sent the ledger (`lib/smallData/objectLedger.ts`).
      await ctx.runMutation(internal.functions.smallData.request, { workspaceId: reader.workspaceId, objectLedger: true }).catch(() => {});
      const ledger = await ctx.runQuery(internal.functions.smallData.ledger, { workspaceId: reader.workspaceId });
      const sees = (path: string, kind: "note" | "folder") =>
        kind === "folder" ? folderVisibleAtScope(path, clearance, state.rules, state.overrides) : visible(path);
      const forwarding = [];
      for (const entry of ledger) {
        if (!sees(entry.from, entry.kind)) continue;
        forwarding.push({ ...entry, to: sees(entry.to, entry.kind) ? entry.to : null });
      }
      return { served: true, forwarding };
    }

    const found = await objectChaosSource(ctx, reader.workspaceId, await objectFactRows(ctx, reader.workspaceId)).extras();
    if (found === null) return { served: true, chaos: null };
    const extras = [...found].map(([path, extra]) => ({ path, ...extra }));
    const now = Date.now();
    const history = await ctx.runQuery(internal.functions.nodeChaos.history, { workspaceId: reader.workspaceId, daysAgo: 7, now });
    const today = reader.scope === "private" ? totals(body.today) : null;
    if (today !== null) {
      await ctx
        .runMutation(internal.functions.nodeChaos.recordDay, { workspaceId: reader.workspaceId, today: { day: dayOf(now), ...today } })
        .catch(() => {});
    }
    return {
      served: true,
      chaos: {
        extras: extras.filter((extra) => visible(extra.path)),
        weekAgo: history.then === null ? null : history.then[reader.scope === "private" ? "all" : "team"],
      },
    };
  } catch {
    return NOT_SERVED;
  }
}
