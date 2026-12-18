/**
 * An Executive assistant's `admin` power (`assistantPowers.js`; Dev2, 2026-12-16: "anything should be able to be done
 * through the MCP", "anything I can do you can do"): the person's owner steps, taken over MCP by a connection bound as
 * the assistant bot, for that person only and never for itself.
 *
 * Who: a connection of the person's own account (it is a workspace owner), bound as a bot that holds a position with a
 * live Acts-for link carrying `admin` to a position the person holds, on the published chart (not the files: a file
 * edit grants nothing until an owner publishes it).
 *
 * What a publish by an assistant may change (`assistantChartProblems`), so nobody grants powers to their own position:
 * - links only to the person's own positions: added or taken off, never another person's or a bot's;
 * - an added link carries no power the assistant's own link lacks, for no position its own link does not cover, and
 *   never from a position held by a bot this connection is;
 * - the rules and their pinned policy revisions, and who approves each area, stay exactly as published (a policy
 *   edited to name the assistant eligible is not re-pinned by it);
 * - positions change only where the person's own files changed them (a seat filled, moved or reassigned, someone
 *   put under the person; Seyi, 2026-12-17: the assistant publishes org chart updates "including seat changes"), and
 *   never where it touches the assistant itself: no position its bots hold (before or after) changes, no bot of its
 *   is seated anywhere new, nobody is put under a position its bots hold, and the person is never taken out of a
 *   position they hold. Those stay the person's own publish.
 * The chart record says who published it and for whom (`publishedBy`), beside the call's own audit record.
 */

import { assistantsWithPower } from "./assistantPowers.js";
import { grantsForFiles } from "./authorityBinding.js";
import { organizationFiles } from "./organizationFiles.js";
import { objectReader } from "../store/objectLookup.js";
import { hasScope, SCOPE_READ, SCOPE_WRITE } from "../session.js";
import { orgCoreOn } from "./orgCore.js";

const named = (value) => typeof value === "string" && value.trim() !== "";

/** A link as one comparable string, its keys sorted. */
export function linkKey(link) {
  const sorted = (value) =>
    Array.isArray(value)
      ? value.map(sorted)
      : value !== null && typeof value === "object"
        ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]))
        : value;
  return JSON.stringify(sorted(link));
}

/**
 * The assistant position this connection acts through for `userId` under `admin`: `{ assistant, person, link }`, or
 * null. `bots` are the mail names the connection is bound as; `links` are the published chart's.
 */
export function adminAssistantFor({ positions, links, userId, bots, now }) {
  if (!named(userId) || !Array.isArray(bots) || !bots.length || !Array.isArray(positions) || !Array.isArray(links)) return null;
  const persons = positions.filter((p) => p.kind === "human" && p.actor === userId);
  for (const person of persons) {
    const assistant = assistantsWithPower(positions, links, person.id, "admin", now).find((a) => bots.includes(a.actor));
    if (!assistant) continue;
    const link = links.find(
      (l) => l.from === assistant.id && Array.isArray(l.powers) && l.powers.includes("admin") && persons.some((p) => p.id === l.to),
    );
    if (link) return { assistant, person, link };
  }
  return null;
}

/** The person's positions a link covers: its `positions`, or every one the person holds. */
function scopeOf(link, positions, userId) {
  return Array.isArray(link.positions) ? link.positions : positions.filter((p) => p.kind === "human" && p.actor === userId).map((p) => p.id);
}

/** Why an assistant may not publish this chart, as plain sentences; empty when it may. */
export function assistantChartProblems({ previous, next, positions, acting, userId, bots }) {
  const problems = [];
  const byId = new Map(positions.map((p) => [p.id, p]));
  const own = (id) => byId.get(id)?.kind === "human" && byId.get(id).actor === userId;
  const mine = (id) => bots.includes(byId.get(id)?.actor);
  const before = new Map((previous.links ?? []).map((l) => [linkKey(l), l]));
  const after = new Map((next.links ?? []).map((l) => [linkKey(l), l]));
  const ownScope = scopeOf(acting.link, positions, userId);
  for (const [key, link] of after) {
    if (before.has(key)) continue;
    if (!own(link.to)) problems.push(`An assistant may add links only to its person's own positions, not ${link.to}.`);
    else if (mine(link.from) || link.from === acting.assistant.id) problems.push(`An assistant may not grant to a position its own bots hold (${link.from}).`);
    else if (Object.hasOwn(link, "powers")) {
      const powers = Array.isArray(link.powers) ? link.powers : [];
      const extra = powers.filter((p) => !acting.link.powers.includes(p));
      if (extra.length) problems.push(`An assistant may grant only powers it holds; ${link.from} would get ${extra.join(", ")}.`);
      const scope = scopeOf(link, positions, userId);
      if (scope.some((id) => !ownScope.includes(id))) problems.push(`An assistant may grant only for positions its own link covers.`);
    }
  }
  for (const [key, link] of before) {
    if (after.has(key)) continue;
    if (!own(link.to)) problems.push(`An assistant may take off links only to its person's own positions, not ${link.to}.`);
  }
  if (linkKey(next.rules ?? []) !== linkKey(previous.rules ?? []))
    problems.push("An assistant may not change the chart's rules or re-pin their policies; the person publishes those.");
  if (linkKey(next.authorizedHumans ?? {}) !== linkKey(previous.authorizedHumans ?? {}))
    problems.push("An assistant may not change who approves each area; the person publishes that.");
  problems.push(...assistantSeatProblems({ before: previous.mailSeats ?? [], after: positions, acting, userId, bots }));
  return [...new Set(problems)];
}

/**
 * Why an assistant may not publish these seat changes, as plain sentences; empty when it may. `before` is the
 * published chart's seats (`mailSeats`), `after` today's positions. A seat its own bots hold, before or after, never
 * changes by its publish (no self-promotion, no new seat, no wider areas), nobody moves under one (their role mail
 * would reach it), and the person keeps every position they hold. Every other seat change is the person's file edit,
 * which the assistant may publish for them.
 */
export function assistantSeatProblems({ before, after, acting, userId, bots }) {
  const problems = [];
  const seat = (p) => linkKey({ id: p.id, kind: p.kind, actor: p.actor ?? null, parent: p.parent ?? null, areas: [...(p.areas ?? [])].sort() });
  const prior = new Map(before.map((p) => [p.id, p]));
  const next = new Map(after.map((p) => [p.id, p]));
  const itself = (p) => !!p && (p.id === acting.assistant.id || (p.kind === "bot" && bots.includes(p.actor)));
  for (const id of new Set([...prior.keys(), ...next.keys()])) {
    const was = prior.get(id);
    const now = next.get(id);
    if (was && now && seat(was) === seat(now)) continue;
    if (itself(was) || itself(now)) {
      problems.push(`An assistant may not publish changes to positions its own bots hold (${id}); the person publishes those.`);
      continue;
    }
    if (now?.parent && (itself(next.get(now.parent)) || itself(prior.get(now.parent))))
      problems.push(`An assistant may not put a position under one its own bots hold (${id}); the person publishes that.`);
    if (was?.kind === "human" && was.actor === userId && (now?.kind !== "human" || now.actor !== userId))
      problems.push(`An assistant may not take its person out of their own position (${id}); the person publishes that.`);
  }
  return problems;
}

/**
 * For a bot-bound connection of the session's own account, the published chart's `admin` assistant it acts through,
 * read fresh: `{ assistant, person, link, bots }`, or null. Used by steps outside the chart (a bot's harness switch).
 */
export async function adminAssistantOf(store, session, { now = Date.now() } = {}) {
  try {
    if (!session || session.role !== "owner" || session.helper || session.texChatId || session.labSandbox) return null;
    if (!hasScope(session, SCOPE_READ) || !hasScope(session, SCOPE_WRITE)) return null;
    if (!orgCoreOn(store?.env, session.workspaceSlug)) return null;
    const actor = store?.actor;
    const { actorClientId, actorUserId, workspaceId, grantId } = session;
    if (![actorClientId, actorUserId, workspaceId, grantId].every(named)) return null;
    if (actor?.clientId !== actorClientId || actor.userId !== actorUserId || actor.grantId !== grantId || actor.workspaceId !== workspaceId) return null;
    if (actorClientId.startsWith("context_bot_runner_") || actorClientId.startsWith("context_tex")) return null;
    const reader = objectReader(store.objectReading ?? {});
    if (reader?.workspaceId !== workspaceId || reader.judged.audience !== "member") return null;
    const auth = await reader.client.mail.bound({ ...reader.judged, grantId });
    if (auth?.served !== true || !Array.isArray(auth.bots) || !auth.bots.length) return null;
    const bots = auth.bots.map((b) => b.bot).filter(named);
    const read = await reader.client.readDecision({ decisionId: "chart" });
    if (read?.ok !== true || !read.decision) return null;
    const stored = read.decision;
    const files = await organizationFiles({ store, session });
    const { chart, authorityStale } = await grantsForFiles(stored, files);
    if (authorityStale) return null;
    const found = adminAssistantFor({ positions: chart.record.positions, links: chart.record.links, userId: actorUserId, bots, now });
    return found ? { ...found, bots } : null;
  } catch {
    return null;
  }
}

/** The chart record's note of who published it, and for whom. */
export function publishedBy({ session, acting, now }) {
  return acting
    ? { account: session.actorUserId, assistant: acting.assistant.actor, position: acting.assistant.id, for: acting.person.id, power: "admin", at: now }
    : { account: session.actorUserId, at: now };
}
