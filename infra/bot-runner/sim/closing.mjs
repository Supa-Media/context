/**
 * When a project really closes. The policy simulator runs its steps one after another and ends at the deploy; 44
 * finished projects of a real organization, timed Dec 17 to 23, 2026, show two differences (`PRACTICE` in `org.mjs`):
 *
 * - most briefs are approved after the first code is merged, so building does not wait for them ("as practised");
 * - two thirds of a project's life comes after its last merge, nearly all of it waiting for the last check and closing.
 *
 * A merged change also goes live by itself in minutes, where the policy simulator asks the area's owner first; that ask
 * is still sent, and holds nothing. Only a release a person must make waits for them.
 *
 * So each project of a run is laid out again here, from the times the run itself gave it, with those waits added. What
 * is written in the policies, every brief approved before anything is built, is `briefsLate: 0`.
 */
import { HOUR, sampleLatency } from "../../../apps/mcp/src/organization/orgSim/engine.js";
import { luckOf } from "./clock.mjs";

const NAMED = /\bp\d+\b/;
const APPROVAL = /^(Brief for|Fields for|Vote on|Escalated)/;
const LIVE = /^(Deploy|Release) /;
/** Live in 9 minutes, then watched for an hour. */
const DEPLOY = 1.15 * HOUR;
const isApproval = (event) => event.type.startsWith("vote") || event.type === "escalate" || (event.type === "mail" && APPROVAL.test(event.text));
const wait = (random, { medianHours, p90Hours }) => sampleLatency(random, { medianMs: medianHours * HOUR, p90Ms: p90Hours * HOUR });

/**
 * One project's own waits, in milliseconds. Drawn from the seed and its name, each kind from a stream of its own, so
 * the same project meets the same luck before and after a change.
 */
function waitsOf(name, { briefsLate, asksLate, betweenPulls, closing }, pulls) {
  const drawn = (kind) => luckOf(`${name} ${kind}`).next;
  return {
    late: drawn("brief")() < briefsLate,
    ask: wait(drawn("ask"), asksLate),
    pulls: (pulls - 1) * wait(drawn("pulls"), betweenPulls),
    closing: wait(drawn("closing"), closing),
  };
}

/** `run` with every project and event at the time it would really have. `practice` holds the rates; see `PRACTICE`. */
export function asPractised(run, practice) {
  const [marks, approvals] = [new Map(), new Map()];
  for (const event of run.events) {
    const project = event.project ?? NAMED.exec(event.text ?? "")?.[0];
    if (!project) continue;
    const mark = marks.get(project) ?? marks.set(project, {}).get(project);
    if (event.type === "build") mark.build = event.at;
    if (event.type === "text-human" || (event.type === "mail" && LIVE.test(event.text))) mark.live = Math.min(mark.live ?? Infinity, event.at);
    if (isApproval(event)) approvals.set(event, project);
  }
  // Nothing past the end of the run has happened yet, exactly as in the run itself.
  const end = run.start + run.hours * HOUR;
  const plans = new Map();
  const projects = run.projects.map((project) => {
    const { build, live } = marks.get(project.id) ?? {};
    if (project.shippedAt === null || build === undefined || live === undefined) return { ...project, shippedAt: null };
    const waits = waitsOf(`${run.seed} ${project.id}`, practice, project.pulls);
    const approving = build - project.arriveAt;
    const started = waits.late ? project.arriveAt : build;
    const mergedAt = started + (live - build) + waits.pulls;
    const askedAt = waits.late ? mergedAt + waits.ask : project.arriveAt;
    const approvedAt = waits.late ? askedAt + approving : mergedAt;
    // What must pass after the last merge: the deploy, or a person's release when the project needs one.
    const released = project.customerFacing ? Math.max(DEPLOY, project.shippedAt - live) : DEPLOY;
    let shippedAt = approvedAt + released + waits.closing;
    // The rule closes a project without its paperwork, but never before its deploy was watched or a person released it.
    if (practice.closeWithinHours) shippedAt = Math.min(shippedAt, mergedAt + Math.max(practice.closeWithinHours * HOUR, released));
    const liveAt = Math.min(approvedAt, shippedAt - released);
    plans.set(project.id, { late: waits.late, approvals: askedAt - project.arriveAt, build: started - build, live: liveAt - live, ship: shippedAt - project.shippedAt, closed: shippedAt });
    if (shippedAt > end) return { ...project, shippedAt: null };
    return { ...project, shippedAt, mergedAt, hours: { building: (mergedAt - project.arriveAt) / HOUR, approving: (liveAt - mergedAt) / HOUR, deploying: DEPLOY / HOUR, closing: (shippedAt - liveAt - DEPLOY) / HOUR } };
  });
  const events = run.events.flatMap((event) => {
    const approval = approvals.get(event);
    const plan = plans.get(approval ?? event.project ?? NAMED.exec(event.text ?? "")?.[0]);
    if (!plan) return event;
    if (approval) {
      const at = event.at + plan.approvals;
      // Late paperwork is skipped once the project is closed: nobody asks for it or answers it any more.
      return plan.late && at > plan.closed ? [] : { ...event, at, ...(plan.late && { late: true }) };
    }
    return { ...event, at: event.at + (event.type === "ship" ? plan.ship : event.type === "build" || event.type === "killed" ? plan.build : plan.live) };
  });
  return { ...run, projects, events: events.filter((event) => event.at <= end) };
}
