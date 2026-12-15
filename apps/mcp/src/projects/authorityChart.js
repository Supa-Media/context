import { positionGraph } from "./positionGraph.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";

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
// Only a workspace owner may publish which exact policy revision governs a
// lifecycle gate. Editing Markdown alone cannot expand a bot's authority.
export async function publishChart({ client, reader, session, args, principal, previous }) {
  ensure(session.role === "owner" && principal.human && args.expectedVersion === (previous?.version ?? 0));
  const { positions, links, authorizedHumans, rules } = args.chart;
  ensure(
    Array.isArray(rules) &&
      authorizedHumans &&
      typeof authorizedHumans === "object" &&
      !Array.isArray(authorizedHumans),
  );
  const graph = positionGraph(positions, links);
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
    ensure(parsePolicy(policyMarkdown).eligiblePositions.every((id) => positions.some((p) => p.id === id)));
    pinned.push({ project, step, area, decision, policyRevision });
  }
  return saveRecord(client, "chart", args.expectedVersion, { positions, links, authorizedHumans, rules: pinned });
}
