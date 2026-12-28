import { effectivePolicy } from "./decisionDelegation.js";
import { readDecisionStep, requireDecisionAccess } from "./decisionWriteback.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";
import { readRecord } from "./authorityChart.js";
import { flagOn } from "../flags.js";

/** One review pass reads each lifecycle sheet once (`readDecisionSheet`); `off` is the rollback. */
export const REVIEW_SHEET_ONCE_FLAG = "mcp.review-sheet-once";

/**
 * A runner's review pass reads only the rules the ledger has an open review for (`reviewCandidates`); `off` is the
 * rollback. MCP step trace, production, 2026-12-22 (run 51142242940): with one review pending, every check-in of an
 * eligible bot read the lifecycle sheet and front note of every rule's project, each a `ws.collab.read` replaying the
 * note's history: `obj:ws.collab.read` in 22% of orients, p50 6.4 s.
 */
export const REVIEW_CANDIDATES_FLAG = "mcp.review-candidates-only";

/** The same rule: a review's proposal carries its rule's four fields (`authorityAction.js` `openDecision`); a field the stored JSON left out reads as null. */
const sameRule = (a, b) => ["project", "step", "area", "decision"].every((key) => (a[key] ?? null) === (b[key] ?? null));

/**
 * The rules with an open review for this runner, from the ledger, or null where it cannot say (flag off, an object
 * that does not serve the call yet, a failed or cut-short answer): the caller then reads every rule, as before.
 */
export async function reviewCandidates(ctx) {
  const { client, principal, session, now } = ctx;
  if (!flagOn(session, REVIEW_CANDIDATES_FLAG) || typeof client?.decisionReviewCandidates !== "function") return null;
  const answer = await client.decisionReviewCandidates({ actors: principal.actors, grantId: session.grantId, now }).catch(() => null);
  if (!Array.isArray(answer?.rules) || answer.more !== false) return null;
  return answer.rules.filter((rule) => rule && typeof rule === "object");
}

// The visibility helpers deliberately use the same errors for absent and hidden data.
const quietReviewSkips = new Set([
  "Lifecycle decision access refused",
  "Lifecycle decision sheet unavailable",
  "Missing explicit active lifecycle gate",
  "Failed verification requires repair",
  "Policy unavailable",
]);

export async function decisionId(proposal) {
  const { workspace, project, step, revision, decision, chartRevision } = proposal;
  const bytes = new TextEncoder().encode(JSON.stringify([workspace, project, step, revision, decision, chartRevision]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return "d-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// An owner can connect a client with team scope only. Such a client
// must pass the same live policy and lifecycle checks as any team reader.
export function fullChartOwner({ session, reader, principal }) {
  return session.role === "owner" && principal.human && session.scope === "private" && reader.scope === "private";
}

// Review discovery uses the same lifecycle and policy visibility as opening
// a gate. Never expose a hidden project's name to another team member.
export async function chartView(ctx, chart, present, candidates = null) {
  const { store, session, reader, client, principal } = ctx;
  const data = chart?.record;
  // A runner's pass (`candidates` from `reviewCandidates`) reads only the rules with an open review for it: any other
  // rule ends at `readRecord` with no pending review, after its lifecycle sheet and policy were read for nothing.
  const asked = Array.isArray(candidates) ? (data?.rules ?? []).filter((rule) => candidates.some((one) => sameRule(one, rule))) : (data?.rules ?? []);
  const mine = (data?.positions ?? []).filter(
    (p) => p.kind === (principal.human ? "human" : "bot") && principal.actors.includes(p.actor),
  );
  const myPositions = mine.map((p) => p.id);
  const admin = fullChartOwner(ctx);
  // The position notes already carry only areas visible to this reader.
  // Even a grant's key can otherwise name an area the reader cannot see.
  const areas = new Set((data?.positions ?? []).flatMap(p => p.areas ?? []));
  const seats = new Set((data?.positions ?? []).map(p => p.id));
  const actors = new Set((data?.positions ?? []).map(p => p.actor).filter(Boolean));
  const visiblePolicies = new Set();
  const authorizedHumans = Object.fromEntries(Object.entries(data?.authorizedHumans ?? {}).filter(([area]) => areas.has(area)));
  // Each rule's reads are its own: run them together (in the chart's order when shown), not one rule after another.
  // A project's lifecycle sheet is read once for the whole pass, however many rules and checks ask (`readDecisionSheet`).
  const sheets = flagOn(session, REVIEW_SHEET_ONCE_FLAG) ? new Map() : null;
  const shown = await Promise.all(asked.map(async (rule) => {
    const rules = [],
      reviews = [];
    try {
      const { project, step, area, decision } = rule;
      if (!admin && !areas.has(area)) return { rules, reviews };
      await requireDecisionAccess({ store, session, project, sheets, markdownReads: ctx.markdownReads === true });
      const { policyMarkdown, guidance, path } = await loadDecisionPolicy({ client, reader, ...rule });
      visiblePolicies.add(path);
      if (principal.observer) {
        rules.push({ project, step, area, decision });
        return { rules, reviews };
      }
      rules.push(rule);
      const { revision } = await readDecisionStep({ store, session, project, step, decision, sheets, markdownReads: ctx.markdownReads === true });
      const id = await decisionId({
        ...rule,
        revision,
        workspace: session.workspaceId,
        chartRevision: String(chart.version),
      });
      const state = await readRecord(client, id);
      if (!state) return { rules, reviews };
      const { route, ballots } = state.record;
      if (!["pending", "escalate"].includes(route.status)) return { rules, reviews };
      const policy = effectivePolicy(parsePolicy(policyMarkdown), data.positions, data.links, ctx.now);
      const positions = mine
        .filter((p) =>
          principal.human
            ? data.authorizedHumans[area].includes(p.id) && (!route.nextHuman || route.nextHuman === p.id)
            : route.status === "pending" &&
              ctx.now < state.record.deadline &&
              policy.eligiblePositions.includes(p.id) &&
              route.eligible.includes(p.actor) &&
              !ballots.some((b) => b.actor === p.actor || b.grantId === session.grantId),
        )
        .map((p) => p.id);
      if (positions.length) reviews.push({ ...present(id, state, guidance), positions });
    } catch (error) {
      if (!quietReviewSkips.has(error?.message)) {
        console.warn(JSON.stringify({ event: "authority_review_rule_failed" }));
      }
    }
    return { rules, reviews };
  }));
  const rules = shown.flatMap((each) => each.rules);
  const reviews = shown.flatMap(each => each.reviews).map(review => admin ? review : {
    ...review,
    nextHuman: seats.has(review.nextHuman) ? review.nextHuman : null,
    eligible: review.eligible.filter(actor => actors.has(actor)),
    approved: review.approved.filter(actor => actors.has(actor)),
    feedback: review.feedback.filter(ballot => seats.has(ballot.position)),
  });
  // A delegation can name other seats, areas and a source policy, even
  // when its two endpoints are visible. Keep a partial grant out entirely.
  const links = (data?.links ?? []).filter(link =>
    Array.isArray(link.areas) && link.areas.every(area => areas.has(area)) &&
    (!link.positions || (Array.isArray(link.positions) && link.positions.every(id => seats.has(id)))) &&
    (!link.grantedBy || seats.has(link.grantedBy)) &&
    (!link.grantor || actors.has(link.grantor)) &&
    (!link.source || link.source === "chart" || visiblePolicies.has(link.source)));
  return {
    chart: data ? (admin ? data : { ...data, rules, authorizedHumans, links }) : null,
    version: chart?.version ?? 0,
    myPositions,
    reviews,
  };
}
