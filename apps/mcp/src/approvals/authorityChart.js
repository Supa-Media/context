import { positionGraph } from "../organization/positionGraph.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";
import { assistantLinkProblems, carriesPowers } from "../organization/assistantPowers.js";
import { orgCoreOn } from "../organization/orgCore.js";
import { adminAssistantFor, assistantChartProblems, publishedBy } from "../organization/assistantAdmin.js";

/**
 * Under CONTEXT_ORG_CORE (SUPA-228 Step 0), a policy that can never reach its quorum is refused at publish: fewer
 * filled bot positions among its eligible ones than the bot approvals it asks for. Without this, every decision under
 * it escalates as impossible and lands on the area's person (found by the org simulation on main 4abefa8).
 * Seats are counted by the bot that fills them, as `evaluateQuorum` counts votes: one bot in two eligible seats is one
 * vote, so it fills one (SUPA-236, one principal is one vote).
 */
export function quorumReachable(policy, positions) {
  const filled = new Set(
    policy.eligiblePositions.flatMap((id) => positions.filter((p) => p.id === id && p.kind === "bot" && p.actor).map((p) => p.actor)),
  ).size;
  return filled >= policy.botApprovals;
}

export function ensure(value) {
  if (!value) throw new Error("Decision unavailable or stale");
}
export async function readRecord(client, decisionId) {
  const result = await client.readDecision({ decisionId });
  if (result?.reason === "missing") return null;
  ensure(result?.ok);
  return result.decision;
}
export async function saveRecord(client, decisionId, expectedVersion, record, expectedChartVersion) {
  const input = { decisionId, record, expectedChartVersion };
  const result =
    expectedVersion === 0
      ? await client.createDecision(input)
      : await client.replaceDecision({ ...input, expectedVersion });
  ensure(result?.ok);
  return result.decision;
}
// Only a workspace owner may publish which exact policy revision governs a lifecycle gate, and who approves each area.
// The owner's own connection publishes anything; one bound as their Executive assistant holding `admin` publishes the
// owner's own assistant links, never anything about its own bots' positions (`assistantAdmin.js`; Dev2, 2026-12-16:
// "anything should be able to be done through the MCP").
//
// What is published is the decision grants alone (links, rules, authorizedHumans). The seats are the position notes,
// read live by every reader (`workspaceStore/orgChart.js`), never stored here (Dev, 2026-12-20).
export async function publishChart({ client, reader, session, store, args, principal, previous, files }) {
  ensure(session.role === "owner" && !principal.observer && args.expectedVersion === (previous?.version ?? 0));
  const { links, authorizedHumans, rules } = args.chart;
  const { positions, issues } = files;
  let acting = null;
  if (!principal.human) {
    ensure(previous && orgCoreOn(store?.env, session.workspaceSlug));
    // Who the assistant acts for is read off today's positions and the links the person last published.
    // `assistantChartProblems` below still refuses any change to its own bots' positions.
    const published = previous.record?.links;
    ensure(Array.isArray(published));
    acting = adminAssistantFor({ positions, links: published, userId: session.actorUserId, bots: principal.actors, now: Date.now() });
    ensure(acting);
  }
  ensure(!issues.length);
  ensure(
    Array.isArray(rules) &&
      authorizedHumans &&
      typeof authorizedHumans === "object" &&
      !Array.isArray(authorizedHumans),
  );
  const graph = positionGraph(positions, links);
  // Executive assistant powers ride on Acts-for links only where CONTEXT_ORG_CORE is on, and only under the
  // grant-down rule (`assistantPowers.js`). Off, a chart carrying them is refused rather than stored half-read.
  if (carriesPowers(links)) {
    ensure(orgCoreOn(store?.env, session.workspaceSlug));
    const problems = assistantLinkProblems(positions, links);
    if (problems.length) throw new Error(`Assistant powers refused: ${problems.join(" ")}`);
  }
  for (const p of positions) {
    ensure(!p.metrics || (Array.isArray(p.metrics) && p.metrics.every((s) => typeof s === "string")));
    ensure(p.title === undefined || typeof p.title === "string");
  }
  for (const [area, ids] of Object.entries(authorizedHumans)) {
    ensure(
      graph.ownerOf(area) &&
        Array.isArray(ids) &&
        ids.every((id) => positions.some((p) => p.id === id && p.kind === "human")),
    );
  }
  const gates = new Set();
  const pinned = [];
  for (const { project, step, area, decision } of rules) {
    const gate = JSON.stringify([project, step, decision]);
    ensure(
      typeof project === "string" &&
        /^[a-z0-9][a-z0-9-]*$/.test(project) &&
        typeof step === "string" &&
        step.trim() &&
        !gates.has(gate),
    );
    gates.add(gate);
    ensure(Object.hasOwn(authorizedHumans, area) && graph.humanFor(area, (p) => authorizedHumans[area].includes(p.id)));
    const { policyMarkdown, policyRevision } = await loadDecisionPolicy({ client, reader, area, decision });
    const policy = parsePolicy(policyMarkdown);
    ensure(!orgCoreOn(store?.env, session.workspaceSlug) || quorumReachable(policy, positions));
    for (const id of policy.eligiblePositions) ensure(positions.some((p) => p.id === id));
    pinned.push({ project, step, area, decision, policyRevision });
  }
  const now = Date.now();
  if (acting) {
    const problems = assistantChartProblems({
      previous: previous.record,
      next: { links, rules: pinned, authorizedHumans },
      positions,
      acting,
      userId: session.actorUserId,
      bots: principal.actors,
    });
    if (problems.length) throw new Error(`Assistant publish refused: ${problems.join(" ")}`);
  }
  const by = publishedBy({ session, acting, now });
  log({ workspaceId: session.workspaceId, grantId: session.grantId, ...by });
  return saveRecord(client, "chart", args.expectedVersion, { links, authorizedHumans, rules: pinned, publishedBy: by });
}

/** Ids only: who published the chart, and for whom. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "chart_published", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}
