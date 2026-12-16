import { authorityBinding, entrustedIds } from "./authorityBinding.js";
import { positionGraph } from "./positionGraph.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";
import { assistantLinkProblems, carriesPowers } from "./assistantPowers.js";
import { orgCoreOn } from "./orgCore.js";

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
export async function publishChart({ client, reader, session, store, args, principal, previous, files }) {
  ensure(session.role === "owner" && principal.human && args.expectedVersion === (previous?.version ?? 0));
  const { links, authorizedHumans, rules } = args.chart;
  const { positions, issues } = files;
  ensure(!issues.length && Array.isArray(args.chart.positions));
  ensure(await authorityBinding(args.chart.positions) === await authorityBinding(positions));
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
  const eligible = new Set();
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
    for (const id of parsePolicy(policyMarkdown).eligiblePositions) {
      ensure(positions.some((p) => p.id === id));
      eligible.add(id);
    }
    pinned.push({ project, step, area, decision, policyRevision });
  }
  const ids = entrustedIds(positions, links, authorizedHumans, eligible);
  const binding = await authorityBinding(positions.filter((p) => ids.includes(p.id)));
  // A position is a stable address even if its title, holder or areas change.
  const now = Date.now();
  // A numbered seat keeps its slug as an alias, so mail indexed under the slug before numbering stays its own.
  const mailSeats = positions.map(({ id, kind, actor, path, aliases }) => {
    const prior = previous?.record.mailSeats?.find(seat =>
      (seat.id === id || aliases?.includes(seat.id)) && seat.kind === kind && seat.actor === actor);
    return { id, kind, actor, path, since: prior?.since ?? now, ...(aliases?.length ? { aliases } : {}) };
  });
  return saveRecord(client, "chart", args.expectedVersion, { binding, ids, links, authorizedHumans, rules: pinned, mailSeats });
}
