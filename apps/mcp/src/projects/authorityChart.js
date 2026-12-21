import { authorityBinding, entrustedIds } from "./authorityBinding.js";
import { positionGraph } from "./positionGraph.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";
import { assistantLinkProblems, carriesPowers } from "./assistantPowers.js";
import { orgCoreOn } from "./orgCore.js";
import { grantsForFiles } from "./authorityBinding.js";
import { adminAssistantFor, assistantChartProblems, publishedBy } from "./assistantAdmin.js";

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
// Only a workspace owner may publish which exact policy revision governs a
// lifecycle gate. Editing Markdown alone cannot expand a bot's authority.
// The owner's own connection publishes anything; one bound as their Executive assistant holding `admin` on the
// published chart publishes the owner's own assistant links and seat changes, never anything about its own bots'
// positions (`assistantAdmin.js`; Dev2, 2026-12-16: "anything should be able to be done through the MCP").
//
// `mirror` (Dev, 2026-12-20: "everything should be editable like a regular note", "allow bots to do whatever they
// want"): a save of an organization note by anyone who could write it, bot, helper or editor included, brings the
// chart's seats in line with the position notes. It keeps what the chart last published for links, rules and
// authorizedHumans, so only the notes change the chart and no publish step is needed.
export async function publishChart({ client, reader, session, store, args, principal, previous, files, mirror = false }) {
  ensure((mirror ? Boolean(previous) : session.role === "owner") && !principal.observer && args.expectedVersion === (previous?.version ?? 0));
  const { links, authorizedHumans, rules } = mirror ? previous.record : args.chart;
  const { positions, issues } = files;
  let acting = null;
  if (!mirror && !principal.human) {
    ensure(previous && orgCoreOn(store?.env, session.workspaceSlug));
    // Who the assistant acts for is read off what the person last published. While the files match it, those are
    // today's positions; once an organization file changed (a seat moved, so the chart reads `authorityStale`), the
    // published seats, so the assistant can publish the person's seat change instead of being locked out by it.
    // `assistantChartProblems` below still refuses any change to its own bots' positions.
    const { authorityStale } = await grantsForFiles(previous, files);
    const seats = authorityStale ? previous.record?.mailSeats : positions;
    const published = previous.record?.links;
    ensure(Array.isArray(seats) && Array.isArray(published));
    acting = adminAssistantFor({ positions: seats, links: published, userId: session.actorUserId, bots: principal.actors, now: Date.now() });
    ensure(acting);
  }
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
    const policy = parsePolicy(policyMarkdown);
    ensure(!orgCoreOn(store?.env, session.workspaceSlug) || quorumReachable(policy, positions));
    for (const id of policy.eligiblePositions) {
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
  // `parent` and `areas` let role mail find a vacant position's manager and a person's assistant (SUPA-228 Step 0).
  // `title` is the office's label for a position (`workspaceStore/orgLive.js`).
  const mailSeats = positions.map(({ id, kind, actor, path, aliases, parent, areas, title }) => {
    const prior = previous?.record.mailSeats?.find(seat =>
      (seat.id === id || aliases?.includes(seat.id)) && seat.kind === kind && seat.actor === actor);
    return { id, kind, actor, path, parent: parent ?? null, areas: [...areas], since: prior?.since ?? now, ...(aliases?.length ? { aliases } : {}), ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}) };
  });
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
  return saveRecord(client, "chart", args.expectedVersion, { binding, ids, links, authorizedHumans, rules: pinned, mailSeats, publishedBy: by });
}

/** Ids only: who published the chart, and for whom. */
function log(fields) {
  try {
    console.log(JSON.stringify({ event: "chart_published", ...fields }));
  } catch {
    // Logging never breaks the answer.
  }
}
