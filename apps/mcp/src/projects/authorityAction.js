import { effectivePolicy } from "./decisionDelegation.js";
import { organizationFiles } from "./organizationFiles.js";
import { grantsForFiles } from "./authorityBinding.js";
import { chartView, decisionId, fullChartOwner, reviewCandidates } from "./authorityReviews.js";
import { sandboxGateOf } from "../labSandbox/policy.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { objectReader } from "../store/objectLookup.js";
import { ensure, publishChart, readRecord, saveRecord } from "./authorityChart.js";
import { readDecisionStep, requireDecisionAccess, decisionWriteback } from "./decisionWriteback.js";
import { loadDecisionPolicy } from "./decisionPolicy.js";
import { parsePolicy } from "./approvalPolicy.js";
import { decisionRoute } from "./decisionRoute.js";
import { prepareDecision } from "./prepareDecision.js";
import { deliverResume } from "./deliverResume.js";
import { positionByIdOrAlias } from "./positionIds.js";
import { reviewAction, reviewsFor, touchesReviews } from "./reviewAction.js";
import { positionCards } from "./positionCards.js";
import { orgRouting } from "../workspaceStore/positionMail.js";
import { simulateOrganization } from "./orgSim/action.js";
import { factJobs } from "../tree/facts.js";

function seatOf(files, asked) {
  // A slug alias (`cto`) and the permanent ID (`pos-17`) reach the same seat, read from the position notes.
  return positionByIdOrAlias(files.positions, asked) ?? null;
}

// A seat's manager reads its inbox: the caller holds the seat or any position above it in the chart.
function managesSeat(positions, mine, seat) {
  const byId = new Map(positions.map((p) => [p.id, p]));
  for (let at = byId.get(seat.id)?.parent, hops = 0; at && hops < positions.length; at = byId.get(at)?.parent, hops += 1) {
    if (mine.includes(at)) return true;
  }
  return false;
}

async function identify(session, store, action) {
  const a = store.actor,
    source = store.objectReading;
  const write = !["chart", "read", "simulate", "owed"].includes(action);
  ensure(
    store.env?.CONTEXT_AUTHORITY_PREVIEW === "on" &&
      session.workspaceId &&
      session.actorUserId &&
      session.grantId &&
      session.actorClientId &&
      !session.labSandbox &&
      !sandboxGateOf(store.env) &&
      !session.setupRead &&
      !session.texChatId &&
      // A bot's helper reads its bot's chart, decisions and inbox, never writes: it acts for the bot that started it.
      (!session.helper || (!write && session.helper.workspaceId === session.workspaceId)) &&
      hasScope(session, SCOPE_READ) &&
      (!write || hasScope(session, SCOPE_WRITE)) &&
      source?.workspaceId === session.workspaceId &&
      source.userId === session.actorUserId &&
      a?.workspaceId === session.workspaceId &&
      a.userId === session.actorUserId &&
      a.clientId === session.actorClientId &&
      a.grantId === session.grantId,
  );
  const reading = objectReader(source);
  ensure(reading?.judged.audience === "member" && !reading.judged.setupRead);
  const { client, judged: reader } = reading;
  const auth = await client.mail.bound({ ...reader, grantId: session.grantId });
  ensure(auth?.served === true && !auth.behind && Array.isArray(auth.bots));
  // An ordinary connector acts for the signed-in account. A served
  // binding takes precedence even if that account is a workspace owner.
  const observer =
    !session.helper &&
    action === "chart" && !hasScope(session, SCOPE_WRITE) && !auth.bots.length && session.actorClientId !== "context_console";
  // A helper's own grant is bound as no bot; it reads as the bot that started it (`session.helper.bot`, which the
  // gateway took from the parent connection's own binding when it started the helper).
  const helperBot = session.helper ? session.helper.bot : null;
  const human = !helperBot && !observer && !auth.bots.length;
  const actors = helperBot ? [helperBot] : human ? [session.actorUserId] : auth.bots.map((b) => b.bot);
  ensure(observer || (actors.length && actors.every((x) => typeof x === "string" && x.trim())));
  return { client, reader, principal: { human, actors, observer } };
}
function present(ctx, chart, id, { version, record }, guidance) {
  const { proposal, route, delivery, ballots } = record;
  const { project, step, area, decision } = proposal;
  const { status, reason, nextHuman, eligible, approved } = route;
  // Every decision response, including a read after opening the chart,
  // must use the participants this reader can see in the current notes.
  const admin = fullChartOwner(ctx);
  const seats = new Set(chart.record.positions.map(p => p.id));
  const actors = new Set(chart.record.positions.map(p => p.actor).filter(Boolean));
  return {
    id,
    version,
    owner: proposal.owner,
    subject: proposal.subject,
    evidence: proposal.evidence,
    project,
    step,
    area,
    decision,
    status,
    reason,
    nextHuman: admin || nextHuman == null || seats.has(nextHuman) ? nextHuman : null,
    eligible: (eligible ?? []).filter(actor => admin || actors.has(actor)),
    approved: (approved ?? []).filter(actor => admin || actors.has(actor)),
    delivery,
    deadline: record.deadline,
    ...(guidance && { guidance }),
    feedback: ballots.filter((v) => v.reason && (admin || seats.has(v.position))).map(({ position, outcome, reason }) => ({ position, outcome, reason })),
  };
}
async function openDecision(ctx, chart, stored) {
  const { session, store, client, reader, args, principal, now } = ctx;
  const { project, step, area, decision } = args;
  const rule = chart.record.rules.find(
    (r) => r.project === project && r.step === step && r.area === area && r.decision === decision,
  );
  ensure(rule && principal.actors.length === 1);
  const { revision, owner, subject, evidence } = await readDecisionStep({ session, store, project, step, decision });
  const { policyMarkdown, guidance } = await loadDecisionPolicy({ client, reader, ...rule });
  const proposal = {
    ...rule,
    workspace: session.workspaceId,
    revision,
    owner,
    subject,
    evidence,
    chartRevision: String(chart.version),
    proposer: principal.actors[0],
    openedAt: now,
  };
  const id = await decisionId(proposal);
  const existing = await readRecord(client, id);
  if (existing) return present(ctx, chart, id, existing, guidance);
  const route = decisionRoute({ ...withChart(proposal, chart), policyMarkdown, votes: [], now });
  const deadline = now + parsePolicy(policyMarkdown).escalateAfterMs;
  const record = {
    proposal,
    route,
    deadline,
    ballots: [],
    delivery: "none",
    evidence: "decision-" + crypto.randomUUID(),
    nextAttemptAt: route.status === "pending" ? deadline : null,
  };
  await recheckGrant(ctx, stored, proposal, chart.record.positions);
  return present(ctx, chart, id, await saveRecord(client, id, 0, record, chart.version), guidance);
}
function withChart(proposal, chart) {
  const { positions, links, authorizedHumans } = chart.record;
  return { ...proposal, positions, links, authorizedHumans: authorizedHumans[proposal.area] };
}
/** Who holds which seat, as one comparable string: a change between a call's first read and its write is stale. */
const seatsKey = (positions) => JSON.stringify(positions.map((p) => [p.id, p.kind, p.actor ?? null, p.parent ?? null, [...p.areas].sort()]));

/**
 * Just before a write: the position notes read again must seat the same holders the call decided against (an edit
 * landing mid-call makes it stale, never a vote by a former holder), and the policy must still be readable.
 */
async function recheckGrant(ctx, stored, proposal, positions = null) {
  const fresh = await grantsForFiles(stored, await organizationFiles(ctx));
  ensure(!fresh.authorityStale && (positions === null || seatsKey(fresh.chart.record.positions) === seatsKey(positions)));
  await loadDecisionPolicy({ client: ctx.client, reader: ctx.reader, ...proposal });
}

async function checkDeliveryVersions(ctx, id, current, chart) {
  const { client } = ctx;
  const [latest, latestChart] = await Promise.all([readRecord(client, id), readRecord(client, "chart")]);
  ensure(latest?.version === current.version && latestChart?.version === chart.version);
  await recheckGrant(ctx, latestChart, current.record.proposal, chart.record.positions);
}

async function flush(ctx, id, current, chart, guidance) {
  const { client, session, store, now } = ctx;
  const { proposal, evidence } = current.record;
  if (["pending", "queued"].includes(current.record.delivery)) {
    await checkDeliveryVersions(ctx, id, current, chart);
    const { resume } = await decisionWriteback({ store, session, proposal, evidence, id });
    if (current.record.delivery === "pending" || !resume)
      current = await saveRecord(
        client,
        id,
        current.version,
        { ...current.record, resume, delivery: resume ? "queued" : "held", nextAttemptAt: resume ? now + 60000 : null },
        chart.version,
      );
  }
  if (current.record.delivery === "queued") {
    // A retry can outlive the chart read while it checks the lifecycle receipt.
    await checkDeliveryVersions(ctx, id, current, chart);
    const resume = { ...current.record.resume, project: proposal.project, step: proposal.step };
    const receipt = await deliverResume({ store, session, resume, env: store.env });
    current = await saveRecord(
      client,
      id,
      current.version,
      { ...current.record, receipt, delivery: "acknowledged", nextAttemptAt: null },
      chart.version,
    );
  }
  return present(ctx, chart, id, current, guidance);
}

export async function authorityAction({ store, session, args, markdownReads = false }) {
  const { action, id } = args;
  const ctx = {
    store,
    session,
    args,
    now: Date.now(),
    // The gateway's own read-only chart and review reads (orient's area seats, a check-in's mail routing, a runner's
    // review pass) read notes' stored Markdown, no editing history (`markdownRead.js`). Never an argument's to set,
    // and never for an action that writes or hands a note's etag to a client to write with.
    markdownReads: markdownReads === true && (action === "chart" || action === "runner_reviews"),
    // A call that only shows the chart takes the areas from the object's table; one that votes, opens or publishes reads the notes.
    tables: action === "chart",
    ...(await identify(session, store, action)),
  };
  const { client, principal, reader, now } = ctx;
  // The unified inbox (SUPA-226): what this caller and the positions under theirs owe, and "On it" on one of theirs.
  // The app's Owed tab calls this same action through `/files/project-authority`, so a person and an agent share it.
  if (action === "owed" || action === "claim") {
    ensure(principal.actors.length > 0 && (action === "owed" || typeof id === "string"));
    const answer = await client.owed({ ...reader, actors: principal.actors, ...(action === "claim" ? { claim: id } : args.next === undefined ? {} : { next: args.next }) });
    ensure(answer?.served === true);
    const { served: _served, ...rest } = answer;
    return rest;
  }
  // The rules a runner's review pass reads: only those with an open review for it, where the ledger names them.
  let candidates = null;
  if (action === "runner_reviews") {
    ensure(!principal.human && principal.actors.includes(args.bot));
    candidates = await reviewCandidates(ctx);
    if (candidates !== null && candidates.length === 0) return { reviews: [] };
    if (candidates === null && typeof client.hasDecisionReview === "function") {
      // The ledger can rule out work. Visible organization, lifecycle, and
      // policy files still decide which candidate reviews the runner can see.
      const candidate = await client.hasDecisionReview({ actors: principal.actors, grantId: session.grantId, now })
        .catch(() => undefined);
      if (candidate === false) return { reviews: [] };
    }
  }
  // A decision opened under an earlier chart is refused below whatever the notes say: refused here from the ledger alone,
  // before every position and area note is read for it. The sweep's due list leaves these out (`decisionLedger.js`), so
  // this is for a retry asked for by id, and for a chart published while a sweep runs (SUPA-203).
  if (action === "retry") {
    const [decision, live] = await Promise.all([readRecord(client, id), readRecord(client, "chart")]);
    ensure(decision && live && decision.record.proposal.chartRevision === String(live.version));
  }
  // Independent reads: started together, so a slow workspace pays for the slower one, not both in turn.
  const [files, published] = await Promise.all([organizationFiles(ctx), readRecord(client, "chart")]);
  let stored = published;
  if (action === "configure") {
    // An omitted link is a deletion in a whole-chart replacement. This
    // applies even to an assistant allowed to remove its person's links.
    if (stored && !fullChartOwner(ctx)) {
      ensure(session.role === "owner");
      const previous = await grantsForFiles(stored, files);
      const { chart: visible } = await chartView(ctx, previous.chart, present);
      const grants = stored.record;
      ensure(!previous.authorityStale && visible.rules.length === grants.rules.length &&
        visible.links.length === grants.links.length &&
        Object.entries(grants.authorizedHumans).every(([area, ids]) => visible.authorizedHumans[area]?.length === ids.length));
    }
    stored = await publishChart({ ...ctx, previous: stored, files });
  }
  const { chart, authorityStale } = await grantsForFiles(stored, files);
  // The organization simulator reads the same chart and files and changes nothing (`orgSim/action.js`).
  if (action === "simulate") return simulateOrganization(ctx, { chart, files });
  if (action === "chart" || action === "configure" || action === "runner_reviews") {
    const view = await chartView(ctx, chart, present, candidates);
    if (action === "runner_reviews") return { reviews: view.reviews };
    if (!files.positions.length) view.chart = null;
    if (action === "chart" && args.position) {
      const seat = seatOf(files, args.position);
      ensure(seat && !authorityStale && (view.myPositions.includes(seat.id) || managesSeat(chart.record.positions, view.myPositions, seat) || (principal.human && session.role === "owner")));
      view.inbox = await client.positionInbox({ ...reader, position: seat.id, chartVersion: stored?.version ?? 0, offset: args.offset ?? 0 });
      ensure(view.inbox?.served);
      // The reviews this seat works now (SUPA-236): read against the live chart, so a former holder sees none.
      const reviews = await reviewsFor(ctx, seat.id);
      if (reviews) view.positionReviews = reviews;
    }
    if (action === "chart" && args.forDelivery) view.deliverySeat = seatOf(files, args.forDelivery);
    if (action === "chart" && args.seats === true) {
      // Where the Areas folder is, which each position's `areas` are under, or nothing where this reader can't see it.
      // The app learns a folder's job from its parent's listing, so one kept inside a folder nobody has opened was read
      // as `areas`, and every position was drawn with none.
      const jobs = await factJobs(store).catch(() => null);
      if (typeof jobs?.jobs?.areas === "string") view.areasRoot = jobs.jobs.areas;
    }
    if (action === "chart" && args.seats === true && !principal.observer) {
      // The seat settings panel (Supa HQ): the positions held on today's route, which it shows but never edits, and
      // where each bot position's card is, so it can pause a bot or change how it runs.
      view.held = (orgRouting(store?.env, session.workspaceSlug)?.hold ?? []).filter(id => seatOf(files, id));
      view.cards = await positionCards({ store, session, positions: files.positions });
    }
    return { ...view, canCreate: files.canCreate, issues: files.issues, ...(files.linkIssues ? { linkIssues: files.linkIssues } : {}), authorityStale };
  }
  ensure(stored && !authorityStale);
  if (touchesReviews(args)) return reviewAction(ctx);
  if (action === "open") return openDecision(ctx, chart, stored);
  ensure(["read", "vote", "retry"].includes(action) && typeof id === "string" && /^d-[a-f0-9]{64}$/.test(id));
  let current = await readRecord(client, id);
  ensure(current);
  const { proposal, ballots, route, deadline } = current.record;
  ensure(proposal.workspace === session.workspaceId);
  await requireDecisionAccess({ store, session, project: proposal.project });

  ensure(proposal.chartRevision === String(chart.version));
  const { policyMarkdown, guidance } = await loadDecisionPolicy({ client, reader, ...proposal });
  if (action === "read") return present(ctx, chart, id, current, guidance);
  if (action === "retry" && args.expectedVersion !== undefined) ensure(args.expectedVersion === current.version);
  if (action === "retry" && route.status === "approved") return flush(ctx, id, current, chart, guidance);
  if (action === "retry" && (route.status !== "pending" || now < deadline)) return present(ctx, chart, id, current, guidance);
  ensure(!["approved", "declined"].includes(route.status));
  const step = await readDecisionStep({ session, store, ...proposal });
  ensure(step.revision === proposal.revision);
  const bound = withChart(proposal, chart);
  let next;
  if (action === "vote") {
    ensure(args.expectedVersion === current.version);
    const { position, outcome, reason } = args;
    const { ballot, route: result } = await prepareDecision({
      session,
      store,
      proposal: bound,
      prior: ballots,
      vote: { position, outcome },
      now,
    });
    const seat = bound.positions.find((p) => p.id === position);
    ensure((seat.kind === "human") === principal.human && principal.actors.includes(ballot.actor));
    const policy = effectivePolicy(parsePolicy(policyMarkdown), bound.positions, bound.links, now);
    ensure(
      seat.kind === "human"
        ? bound.authorizedHumans.includes(position)
        : route.status === "pending" &&
            now < deadline &&
            policy.eligiblePositions.includes(position) &&
            (policy.allowProposerVote || ballot.actor !== proposal.proposer),
    );
    ensure(!ballots.some((b) => b.actor === ballot.actor));
    ensure(reason === undefined || (typeof reason === "string" && reason.length <= 4096));
    ballots.push({ ...ballot, reason, at: now });
    next = result;
  } else next = decisionRoute({ ...bound, policyMarkdown, now, votes: ballots });
  await recheckGrant(ctx, stored, proposal, chart.record.positions);
  const approved = next.status === "approved";
  current = await saveRecord(
    client,
    id,
    current.version,
    {
      ...current.record,
      ballots,
      route: next,
      delivery: approved ? "pending" : "none",
      nextAttemptAt: approved ? now + 60000 : next.status === "pending" ? deadline : null,
    },
    chart.version,
  );
  return approved ? flush(ctx, id, current, chart, guidance) : present(ctx, chart, id, current, guidance);
}
