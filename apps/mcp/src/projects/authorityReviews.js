import { effectivePolicy } from "./decisionDelegation.js";
import { readDecisionStep, requireDecisionAccess } from "./decisionWriteback.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";
import { readRecord } from "./authorityChart.js";

// The visibility helpers deliberately use the same errors for absent and hidden data.
const quietReviewSkips = new Set([
  "Lifecycle decision access refused",
  "Lifecycle decision sheet unavailable",
  "Missing explicit active lifecycle gate",
  "Failed verification requires repair",
  "Policy unavailable",
]);

/** Who holds which seat, as one comparable string: a change between a call's first read and its write is stale. */
export const seatsKey = (positions) => JSON.stringify(positions.map((p) => [p.id, p.kind, p.actor ?? null, p.parent ?? null, [...p.areas].sort()]));

/**
 * Who holds the seats a decision turns on (the area's authorized people and the policy's eligible positions), as a
 * digest kept in its proposal. Only those seats, so every reader allowed to act on it computes the same one.
 */
export async function seatsDigest(chart, area, policyMarkdown) {
  const ids = new Set([...(chart.record.authorizedHumans[area] ?? []), ...parsePolicy(policyMarkdown).eligiblePositions]);
  const seats = chart.record.positions.filter((p) => ids.has(p.id)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seatsKey(seats)));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function decisionId(proposal) {
  const { workspace, project, step, revision, decision, chartRevision, seats } = proposal;
  // `seats`: who held the decision's seats when it opened, so a handover opens a new one (`authorityAction.js`).
  const named = [workspace, project, step, revision, decision, chartRevision, ...(seats ? [seats] : [])];
  const bytes = new TextEncoder().encode(JSON.stringify(named));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return "d-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Review discovery uses the same lifecycle and policy visibility as opening
// a gate. Never expose a hidden project's name to another team member.
export async function chartView(ctx, chart, present) {
  const { store, session, reader, client, principal } = ctx;
  const data = chart?.record;
  const mine = (data?.positions ?? []).filter(
    (p) => p.kind === (principal.human ? "human" : "bot") && principal.actors.includes(p.actor),
  );
  const myPositions = mine.map((p) => p.id);
  const admin = session.role === "owner" && principal.human;
  // Each rule's reads are its own: run them together (in the chart's order when shown), not one rule after another.
  const shown = await Promise.all((data?.rules ?? []).map(async (rule) => {
    const rules = [],
      reviews = [];
    try {
      const { project, step, area, decision } = rule;
      await requireDecisionAccess({ store, session, project });
      const { policyMarkdown, guidance } = await loadDecisionPolicy({ client, reader, ...rule });
      if (principal.observer) {
        rules.push({ project, step, area, decision });
        return { rules, reviews };
      }
      rules.push(rule);
      const { revision } = await readDecisionStep({ store, session, project, step, decision });
      const id = await decisionId({
        ...rule,
        revision,
        workspace: session.workspaceId,
        chartRevision: String(chart.version),
        seats: await seatsDigest(chart, area, policyMarkdown),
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
  const reviews = shown.flatMap((each) => each.reviews);
  return {
    chart: data ? (admin ? data : { ...data, rules }) : null,
    version: chart?.version ?? 0,
    myPositions,
    reviews,
  };
}
